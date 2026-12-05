// Market Emotion MCP 个股工具：名称转代码、个股分析（任意股票）、关注列表、每日预测（关注股）
//   计费规则（2026-12-05 确认）：读取已发布的结果免费；深度分析与主动触发数据更新收费。
//   个股分析：当日已有有效报告时沿用（深度分析，2 积分）；否则重新分析（触发更新，10 积分，并占用每人每天 10 次额度，与网站共用）。
//   扣分通过注册表的 charge()；工具返回错误时由注册表统一退回积分。
//   关注列表、预测只读写 Key 所属用户自己的数据（数据库按 Key 判断身份，参数里没有用户 ID）。
import { z } from "zod";
import { authConfig } from "../session.js";
import { resolveStock, analyzeStock, InputError, StockNotFoundError } from "../technical-analysis/engine.js";
import { isAnalysisCurrent, isOffHoursReusable, analysisConfigured } from "../../technical-analysis.js";
import { scheduledDashboard } from "../watchlist/service.js";
import { mcpRpc } from "./keys.js";
import { obj, list, num, int, str, bool, any, common } from "./schema.js";

export const ANALYSIS_COST = { fresh: 10, reuse: 2 };
const ANALYSIS_TIMEOUT_MS = 40_000;
const ANALYSIS_DAILY_LIMIT = 10;
const timezone = "Asia/Shanghai";
const query = z.string().trim().min(2).max(30).describe("股票代码（例如 600519 或 600519.SH）或完整名称（例如 贵州茅台）");
const notFound = "没有找到这只 A 股，请输入六位代码或完整名称。";

export function defaultStockServices(config = authConfig()) {
  const call = (name, args) => mcpRpc(config, name, args);
  return {
    resolve: (q) => resolveStock(q),
    analyze: (stock) => analyzeStock(stock, { signal: AbortSignal.timeout(ANALYSIS_TIMEOUT_MS), timeoutMs: ANALYSIS_TIMEOUT_MS - 1000 }),
    configured: () => analysisConfigured(),
    quota: (key) => call("mcp_analysis_quota", { p_key: key }),
    shared: (key, code) => call("mcp_analysis_shared", { p_key: key, p_code: code }),
    chargeQuota: (key, note) => call("mcp_analysis_charge", { p_key: key, p_note: note }),
    publish: (key, data, ledgerId) => call("mcp_analysis_publish", { p_key: key, p_code: data.code, p_name: data.name || data.code, p_result: data, p_ledger_id: ledgerId }),
    refundQuota: (key, ledgerId) => call("mcp_analysis_refund", { p_key: key, p_ledger_id: ledgerId }),
    watchlist: (key) => call("mcp_watchlist_read", { p_key: key }),
    add: (key, code, name) => call("mcp_watchlist_add", { p_key: key, p_code: code, p_name: name }),
    remove: (key, code) => call("mcp_watchlist_remove", { p_key: key, p_code: code })
  };
}

/** 个股分析报告：与网站页面一致，去掉原始日 K、分时与对比序列。 */
export function publicReport(data) {
  if (!data) return null;
  const { daily, intraday, market, ...report } = data;
  return report;
}

async function findStock(services, q) {
  try {
    const found = await services.resolve(q);
    return { code: String(found.code).toUpperCase(), name: found.name };
  } catch (error) {
    if (error instanceof InputError || error instanceof StockNotFoundError) return null;
    throw error;
  }
}

/** 预测页（关注 › 每日预测）的内容：最近交易日的看涨 / 看跌挑选与命中结果。 */
function forecastView(dashboard) {
  const pick = (entry) => {
    if (!entry?.pick) return { status: entry?.status || "none" };
    const { code, name, probability, level, reason } = entry.pick;
    const { status, returnPct, benchmarkPct, excessPct, beatMarket } = entry;
    return { code, name, probability: probability ?? null, level: level ?? null, reason: reason ?? null, status: status || "pending",
      ...(returnPct != null ? { returnPct } : {}), ...(benchmarkPct != null ? { benchmarkPct } : {}), ...(excessPct != null ? { excessPct } : {}), ...(beatMarket != null ? { beatMarket } : {}) };
  };
  return dashboard.days.filter((day) => day.up || day.down).reverse().map((day) => ({
    day: day.day, provisional: Boolean(day.daily?.provisional), benchmark: day.daily?.benchmark || day.backtest?.benchmark || null,
    up: pick(day.up), down: pick(day.down)
  }));
}

const pickShape = { code: str("代码"), name: str("名称"), probability: num("概率"), level: str("等级"), reason: str("理由"), status: str("pending=待验证；hit=命中；miss=未命中；none=当日未挑选"), returnPct: num("之后的涨跌幅（%）"), benchmarkPct: num("同期大盘（%）"), excessPct: num("超额收益（%）"), beatMarket: bool("是否跑赢大盘") };

export const STOCK_TOOLS = {
  resolve_stock: {
    title: "股票名称转代码",
    category: "个股",
    description: "把 A 股名称或代码转成标准代码（例如 贵州茅台 → 600519.SH）。",
    input: { query },
    output: obj({ code: str("标准代码"), name: str("名称") }),
    handler: ({ services, toolOutput, unavailable }) => async ({ query: q }) => {
      const stock = await findStock(services, q);
      return stock ? toolOutput(stock) : unavailable(notFound, "not_found");
    }
  },

  analyze_stock: {
    title: "个股分析",
    category: "个股",
    description: "分析任意一只 A 股：趋势结构、胜率与赔率、关键价位、短线与波段判断、历史同类量价结构与事件驱动，与网站个股分析一致。重新分析约需 20–40 秒。",
    priceNote: `今天已有有效报告时直接沿用，扣 ${ANALYSIS_COST.reuse} 积分；否则重新分析，扣 ${ANALYSIS_COST.fresh} 积分，并占用每人每天 ${ANALYSIS_DAILY_LIMIT} 次的分析额度（与网站共用）。失败自动退回。`,
    input: { query },
    output: obj({
      code: str("代码"), name: str("名称"), price: num("现价"), pct: num("涨跌幅（%）"), score: int("胜率评分"), opportunityScore: int("机会评分"),
      phase: str("所处阶段"), headline: str("一句话结论"), summary: str("量价解读"), shortText: str("短线判断"), shortGrade: str("短线评级"),
      swingText: str("波段判断（2–8 周）"), swingGrade: str("波段评级"), finalDecision: any("综合决策：动作、胜率与赔率"), buyValue: any("赔率与买入价值"),
      levels: any("关键价位（压力、支撑）"), scenarios: any("偏强、震荡、偏弱情景"), dims: any("各维度得分"), history: any("历史同类量价结构的后续表现"),
      surge: any("近期涨停与事件驱动"), indicators: any("均线、MACD、布林等指标值"), limits: any("分析的局限说明"),
      analyzedAt: str("报告生成时间"), reused: bool("是否沿用当日已有报告"), ...common
    }),
    handler: ({ key, site, services, charge, toolOutput, unavailable, insufficient }) => async ({ query: q }) => {
      if (!key) return unavailable("需要 MCP Key。", "key_required");
      if (!services.configured()) return unavailable("个股分析暂未开通。", "not_configured");
      const stock = await findStock(services, q);
      if (!stock) return unavailable(notFound, "not_found");

      const shared = await services.shared(key, stock.code).catch(() => null);
      const reuse = shared?.result && (isAnalysisCurrent(shared) || isOffHoursReusable(shared));
      if (!reuse) {
        const quota = await services.quota(key);
        if (!quota.unlimited && Number(quota.used) >= ANALYSIS_DAILY_LIMIT) {
          return unavailable(`今天的 ${ANALYSIS_DAILY_LIMIT} 次个股分析额度已用完（与网站共用），明天再来。`, "quota_exhausted");
        }
      }
      const paid = await charge(reuse ? ANALYSIS_COST.reuse : ANALYSIS_COST.fresh);
      if (!paid.ok) return insufficient(paid);
      const done = (data, analyzedAt, reused) => toolOutput({ ...publicReport(data), analyzedAt, reused, timezone,
        sourceUrl: `${site}/technicalanalysis?q=${encodeURIComponent(stock.code)}` });
      if (reuse) return done(shared.result, shared.updatedAt || null, true);

      let data;
      try {
        data = await services.analyze(stock);
      } catch (error) {
        const timeout = error?.code === "timeout" || error?.name === "TimeoutError";
        return unavailable(timeout ? "分析超时，已退回积分，请稍后再试。" : "分析失败，已退回积分，请稍后再试。", timeout ? "timeout" : "analysis_failed");
      }
      if (!(Number(data?.price) > 0) && !data?.daily?.length && !data?.intraday?.length) {
        return unavailable("行情数据暂不可用，已退回积分，请稍后再试。", "data_unavailable");
      }
      const quotaCharge = await services.chargeQuota(key, `${stock.name} ${stock.code}`);
      if (!quotaCharge?.ok) return unavailable(`今天的 ${ANALYSIS_DAILY_LIMIT} 次个股分析额度已用完（与网站共用），已退回积分。`, "quota_exhausted");
      try {
        await services.publish(key, data, quotaCharge.ledgerId);
      } catch (error) {
        await services.refundQuota(key, quotaCharge.ledgerId).catch(() => null);
        throw error;
      }
      console.log(`technical-analysis ${stock.code} via mcp`);
      return done(data, new Date().toISOString(), false);
    }
  },

  get_watchlist: {
    title: "我的关注",
    category: "关注",
    description: "查看关注列表（最多 10 只）与每只股票最近一日的收盘价、涨跌幅。",
    input: {},
    output: obj({ limit: int("最多关注数"), stocks: list({ code: str("代码"), name: str("名称"), day: str("行情日期"), close: num("收盘价"), changePct: num("涨跌幅（%）") }), sourceUrl: common.sourceUrl }),
    handler: ({ key, site, services, toolOutput, unavailable }) => async () => {
      if (!key) return unavailable("需要 MCP Key。", "key_required");
      const dashboard = scheduledDashboard(await services.watchlist(key));
      return toolOutput({ limit: 10, stocks: dashboard.stocks.map(({ code, name, day, close, change }) => ({ code, name, day: day || null, close: close ?? null, changePct: change ?? null })), sourceUrl: `${site}/watchlist` });
    }
  },

  add_to_watchlist: {
    title: "加入关注",
    category: "关注",
    description: "把一只 A 股加入关注列表（最多 10 只，已在列表中视为成功）。加入后会出现在每日预测里。",
    input: { query },
    output: obj({ code: str("代码"), name: str("名称"), added: bool("是否新加入"), alreadyWatched: bool("是否原本就在列表中") }),
    handler: ({ key, services, toolOutput, unavailable }) => async ({ query: q }) => {
      if (!key) return unavailable("需要 MCP Key。", "key_required");
      const stock = await findStock(services, q);
      if (!stock) return unavailable(notFound, "not_found");
      const result = await services.add(key, stock.code, stock.name);
      if (result?.reason === "full") return unavailable("关注列表已满（最多 10 只），请先移除一只。", "watchlist_full");
      if (!result?.ok) return unavailable("目前仅支持 A 股。", "invalid_code");
      return toolOutput({ ...stock, added: Boolean(result.added), alreadyWatched: !result.added });
    }
  },

  remove_from_watchlist: {
    title: "移除关注",
    category: "关注",
    description: "把一只股票从关注列表移除。",
    input: { code: z.string().trim().regex(/^\d{6}\.(SH|SZ|BJ)$/i).describe("标准代码，例如 600519.SH（可先用 get_watchlist 查看）") },
    output: obj({ code: str("代码"), removed: bool("是否已移除") }),
    handler: ({ key, services, toolOutput, unavailable }) => async ({ code }) => {
      if (!key) return unavailable("需要 MCP Key。", "key_required");
      const result = await services.remove(key, code.toUpperCase());
      return toolOutput({ code: code.toUpperCase(), removed: Boolean(result?.removed) });
    }
  },

  get_watchlist_forecast: {
    title: "关注股每日预测",
    category: "关注",
    description: "读取关注列表的每日预测：最近交易日各挑一只看涨、看跌，附命中结果、涨跌幅与是否跑赢大盘。",
    input: {},
    output: obj({
      tradingDay: str("最近的预测日"), stocks: list({ code: str("代码"), name: str("名称") }, "关注列表"),
      days: list({ day: str("交易日"), provisional: bool("结果是否暂定"), benchmark: str("对比大盘"), up: obj(pickShape, "看涨"), down: obj(pickShape, "看跌") }, "最近交易日的预测，新到旧"),
      timezone: common.timezone, sourceUrl: common.sourceUrl
    }),
    handler: ({ key, site, services, toolOutput, unavailable }) => async () => {
      if (!key) return unavailable("需要 MCP Key。", "key_required");
      const dashboard = scheduledDashboard(await services.watchlist(key));
      if (!dashboard.stocks.length) return unavailable("关注列表是空的，先用 add_to_watchlist 加入股票。", "no_snapshot");
      const days = forecastView(dashboard);
      if (!days.length) return unavailable("关注股票的每日预测尚未生成，收盘后再试。", "no_snapshot");
      return toolOutput({ tradingDay: dashboard.tradingDay || null, stocks: dashboard.stocks.map(({ code, name }) => ({ code, name })), days, timezone, sourceUrl: `${site}/watchlist` });
    }
  }
};
