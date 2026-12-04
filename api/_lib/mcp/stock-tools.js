// Market Emotion MCP 个股工具（2026-12-04）：名称转代码、个股分析（任意股票）、关注列表、每日预测（关注股）
//   个股分析与网站共用规则：共用报告仍有效时直接沿用（2 积分）；否则占用每日 10 次额度并新跑（10 积分），失败全部退回。
//   报告与网站个股分析页一致，去掉页面没有展示成文字的原始日 K / 分时序列。
//   关注列表与网站同一份数据（最多 10 只）；名称转代码与关注免费，预测 1 积分。
import { z } from "zod";
import { authConfig } from "../session.js";
import { resolveStock, analyzeStock, InputError, StockNotFoundError } from "../technical-analysis/engine.js";
import { isAnalysisCurrent, isOffHoursReusable, analysisConfigured } from "../../technical-analysis.js";
import { scheduledDashboard } from "../watchlist/service.js";
import { mcpRpc } from "./keys.js";

export const ANALYSIS_COST = { fresh: 10, reuse: 2 };
export const STOCK_TOOLS = ["resolve_stock", "analyze_stock", "get_watchlist", "add_to_watchlist", "remove_from_watchlist", "get_watchlist_forecast"];
const ANALYSIS_TIMEOUT_MS = 40_000;
const ANALYSIS_DAILY_LIMIT = 10;
const timezone = "Asia/Shanghai";
const query = z.string().trim().min(2).max(30).describe("股票代码（例如 600519 或 600519.SH）或完整名称（例如 贵州茅台）");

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

export function registerStockTools(server, { site, key, points, services, toolOutput, unavailable, readOnly }) {
  const need = () => key ? null : unavailable("需要 MCP Key。", "key_required");
  const safe = (name, fn) => async (input) => {
    try { return await fn(input); }
    catch (error) {
      console.error("Market Emotion MCP stock tool failed", name, error?.code || error?.name);
      if (error?.code === "invalid_key") return unavailable("MCP Key 无效或已撤销。", "invalid_key");
      return unavailable("暂时无法完成，请稍后再试。");
    }
  };
  const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

  server.registerTool("resolve_stock", {
    title: "股票名称转代码",
    description: "把 A 股名称或代码转成标准代码（例如 贵州茅台 → 600519.SH）。免费。",
    inputSchema: z.strictObject({ query }), annotations: readOnly
  }, safe("resolve_stock", async ({ query: q }) => {
    const stock = await findStock(services, q);
    return stock ? toolOutput(stock) : unavailable("没有找到这只 A 股，请输入六位代码或完整名称。", "not_found");
  }));

  server.registerTool("analyze_stock", {
    title: "个股分析",
    description: `分析任意一只 A 股：趋势结构、胜率与赔率、关键价位、短线与波段判断、历史同类量价结构与事件驱动，与网站个股分析一致。今天已有有效报告时直接沿用（扣 ${ANALYSIS_COST.reuse} 积分）；否则重新分析（扣 ${ANALYSIS_COST.fresh} 积分，并占用每人每天 ${ANALYSIS_DAILY_LIMIT} 次的分析额度，与网站共用），约需 20–40 秒。失败自动退回。`,
    inputSchema: z.strictObject({ query }), annotations: { ...readOnly, idempotentHint: false, openWorldHint: true }
  }, safe("analyze_stock", async ({ query: q }) => {
    const missing = need();
    if (missing) return missing;
    if (!services.configured()) return unavailable("个股分析暂未开通。", "not_configured");
    const stock = await findStock(services, q);
    if (!stock) return unavailable("没有找到这只 A 股，请输入六位代码或完整名称。", "not_found");

    const shared = await services.shared(key, stock.code).catch(() => null);
    const reuse = shared?.result && (isAnalysisCurrent(shared) || isOffHoursReusable(shared));
    const cost = reuse ? ANALYSIS_COST.reuse : ANALYSIS_COST.fresh;

    if (!reuse) {
      const quota = await services.quota(key);
      if (!quota.unlimited && Number(quota.used) >= ANALYSIS_DAILY_LIMIT) {
        return unavailable(`今天的 ${ANALYSIS_DAILY_LIMIT} 次个股分析额度已用完（与网站共用），明天再来。`, "quota_exhausted");
      }
    }
    const charge = await points.charge(key, "analyze_stock", cost);
    if (charge?.reason === "insufficient") return unavailable(`积分不足：本次需要 ${charge.cost} 积分，剩余 ${charge.balance}。可到 ${site}/account 签到或兑换积分。`, "insufficient_points");
    if (!charge?.ok) return unavailable("MCP Key 无效或已撤销。", "invalid_key");
    const refundPoints = () => charge.ledgerId && charge.charged > 0 ? points.refund(key, charge.ledgerId).catch(() => null) : null;
    const done = (data, analyzedAt, reused) => toolOutput({ ...publicReport(data), analyzedAt, reused, timezone,
      sourceUrl: `${site}/technicalanalysis?q=${encodeURIComponent(stock.code)}`, points: { charged: charge.charged, balance: charge.balance } });

    if (reuse) return done(shared.result, shared.updatedAt || null, true);

    let data;
    try {
      data = await services.analyze(stock);
    } catch (error) {
      await refundPoints();
      return unavailable(error?.code === "timeout" ? "分析超时，已退回积分，请稍后再试。" : "分析失败，已退回积分，请稍后再试。", error?.code === "timeout" ? "timeout" : "analysis_failed");
    }
    if (!(Number(data?.price) > 0) && !data?.daily?.length && !data?.intraday?.length) {
      await refundPoints();
      return unavailable("行情数据暂不可用，已退回积分，请稍后再试。", "data_unavailable");
    }
    let quotaCharge;
    try {
      quotaCharge = await services.chargeQuota(key, `${stock.name} ${stock.code}`);
      if (!quotaCharge?.ok) {
        await refundPoints();
        return unavailable(`今天的 ${ANALYSIS_DAILY_LIMIT} 次个股分析额度已用完（与网站共用），已退回积分。`, "quota_exhausted");
      }
      await services.publish(key, data, quotaCharge.ledgerId);
    } catch (error) {
      if (quotaCharge?.ledgerId) await services.refundQuota(key, quotaCharge.ledgerId).catch(() => null);
      await refundPoints();
      throw error;
    }
    console.log(`technical-analysis ${stock.code} via mcp`);
    return done(data, new Date().toISOString(), false);
  }));

  server.registerTool("get_watchlist", {
    title: "我的关注",
    description: "查看关注列表（最多 10 只）与每只股票最近一日的收盘价、涨跌幅。免费。",
    inputSchema: z.strictObject({}), annotations: readOnly
  }, safe("get_watchlist", async () => {
    const missing = need();
    if (missing) return missing;
    const dashboard = scheduledDashboard(await services.watchlist(key));
    return toolOutput({ limit: 10, stocks: dashboard.stocks.map(({ code, name, day, close, change }) => ({ code, name, day: day || null, close: close ?? null, changePct: change ?? null })), sourceUrl: `${site}/watchlist` });
  }));

  server.registerTool("add_to_watchlist", {
    title: "加入关注",
    description: "把一只 A 股加入关注列表（最多 10 只，已在列表中视为成功）。加入后会出现在每日预测里。免费。",
    inputSchema: z.strictObject({ query }), annotations: write
  }, safe("add_to_watchlist", async ({ query: q }) => {
    const missing = need();
    if (missing) return missing;
    const stock = await findStock(services, q);
    if (!stock) return unavailable("没有找到这只 A 股，请输入六位代码或完整名称。", "not_found");
    const result = await services.add(key, stock.code, stock.name);
    if (result?.reason === "full") return unavailable("关注列表已满（最多 10 只），请先移除一只。", "watchlist_full");
    if (!result?.ok) return unavailable("目前仅支持 A 股。", "invalid_code");
    return toolOutput({ ...stock, added: Boolean(result.added), alreadyWatched: !result.added });
  }));

  server.registerTool("remove_from_watchlist", {
    title: "移除关注",
    description: "把一只股票从关注列表移除。免费。",
    inputSchema: z.strictObject({ code: z.string().trim().regex(/^\d{6}\.(SH|SZ|BJ)$/i).describe("标准代码，例如 600519.SH（可先用 get_watchlist 查看）") }),
    annotations: { ...write, destructiveHint: true }
  }, safe("remove_from_watchlist", async ({ code }) => {
    const missing = need();
    if (missing) return missing;
    const result = await services.remove(key, code.toUpperCase());
    return toolOutput({ code: code.toUpperCase(), removed: Boolean(result?.removed) });
  }));
}

/** 每日预测（收费工具，由 public-tools 的 register 扣分）。 */
export function forecastHandler({ key, site, services, toolOutput, unavailable }) {
  return async () => {
    if (!key) return unavailable("需要 MCP Key。", "key_required");
    const dashboard = scheduledDashboard(await services.watchlist(key));
    if (!dashboard.stocks.length) return unavailable("关注列表是空的，先用 add_to_watchlist 加入股票。", "no_snapshot");
    const days = forecastView(dashboard);
    if (!days.length) return unavailable("关注股票的每日预测尚未生成，收盘后再试。", "no_snapshot");
    return toolOutput({ tradingDay: dashboard.tradingDay || null, stocks: dashboard.stocks.map(({ code, name }) => ({ code, name })), days, timezone, sourceUrl: `${site}/watchlist` });
  };
}
