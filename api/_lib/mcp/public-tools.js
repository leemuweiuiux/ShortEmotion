import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { dayRecord, marketPath, publicDays } from "../market/pages.js";
import { SITE } from "../news/render.js";
import { listReports } from "../morning-report/service.js";
import { readResource } from "../short-emotion/service.js";
import { getStore } from "../short-emotion/store.js";
import { summarize } from "../../short-emotion.js";
import { authConfig } from "../session.js";
import { accountKey, chargeKey, refundKey } from "./keys.js";
import { BOARD_TOOLS, defaultReaders, registerBoardTools } from "./board-tools.js";
import { ANALYSIS_COST, defaultStockServices, forecastHandler, registerStockTools } from "./stock-tools.js";

const dateInput = z.iso.date().optional().describe("交易日，格式 YYYY-MM-DD。省略时使用最近一次发布的结果。");
const rowLimit = z.number().int().min(1).max(10).optional();
const timezone = "Asia/Shanghai";
const asNumber = (value) => value != null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
const iso = (day) => `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`;
const sourceUrl = (site, day) => `${site}${marketPath(day)}`;
const unavailable = (message, code = "data_unavailable") => ({
  isError: true,
  content: [{ type: "text", text: message }],
  structuredContent: { code, message }
});
const toolOutput = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

// 每次调用扣的积分（2026-12-04 确认）：情绪分、历史、账户免费；看板类（每日看点与各看板）1 分
export const TOOL_COST = { get_market_sentiment: 0, get_market_sentiment_history: 0, get_account: 0, get_daily_brief: 1,
  ...Object.fromEntries(BOARD_TOOLS.map((name) => [name, 1])), get_watchlist_forecast: 1 };
// get_account 显示的价格表（个股分析按是否新跑计价，在 stock-tools.js 内自行扣分）
export const PRICES = { ...TOOL_COST, resolve_stock: 0, get_watchlist: 0, add_to_watchlist: 0, remove_from_watchlist: 0,
  analyze_stock: { fresh: ANALYSIS_COST.fresh, reuse: ANALYSIS_COST.reuse } };
const defaultPoints = () => {
  const config = authConfig();
  return {
    charge: (key, tool, cost) => chargeKey(config, key, tool, cost),
    refund: (key, ledgerId) => refundKey(config, key, ledgerId),
    account: (key) => accountKey(config, key)
  };
};

function dailySnapshot(record, site) {
  const { day, close, closed, live } = record;
  return {
    tradingDate: iso(day), asOf: close.quoteTime, timezone,
    snapshotType: closed ? "close" : live ? "intraday" : "last_available",
    score: Math.round(Number(close.score)), phase: close.phase ?? null,
    scoreVersion: asNumber(close.scoreVersion),
    sourceUrl: sourceUrl(site, day)
  };
}

async function snapshots(store, site, { tradingDate, limit = 1 } = {}) {
  const days = await publicDays(store);
  const requestedDay = tradingDate?.replaceAll("-", "");
  const selected = requestedDay ? days.filter((day) => day === requestedDay) : days.slice(0, limit);
  const records = await Promise.all(selected.map((day) => dayRecord(store, day)));
  return records.filter(Boolean).map((record) => dailySnapshot(record, site));
}

function publicReport(article, site) {
  return {
    title: article.title, summary: article.summary ?? null, edition: article.edition,
    sector: article.sector ?? null, publishedAt: article.publishedAt,
    sourceUrl: `${site}/news/${encodeURIComponent(article.id)}`
  };
}

export function createPublicMcp({ site = SITE, store = () => getStore("cn"), readEmotion = () => readResource("emotion", "cn"), points = defaultPoints(), boardReaders = defaultReaders, stockServices = null } = {}) {
  const services = stockServices || defaultStockServices();
  return createMcpHandler((ctx) => {
    const key = ctx?.authInfo?.token || null;
    const server = new McpServer({ name: "market-emotion", title: "Market Emotion", version: "1.0.0", websiteUrl: `${site}/ai` }, {
      instructions: "Market Emotion 提供 A 股短线情绪分、个股分析、关注与每日预测、各看板（涨停情绪、题材异动、资金流向、宽基 ETF、全球联动、QDII 温度计、金价、题材二波、事件）与每日看点的结果，内容与网站看板一致，不提供看板以外的原始行情数据。回答时注明 asOf 与 sourceUrl；只有 snapshotType 为 close 时才可称为收盘结果。部分工具每次调用会扣积分（工具说明里有写），余额不足会返回 insufficient_points；可用 get_account 查询余额与价格表。工具会随网站看板增加，以 tools/list 为准；加入或移除关注前先向用户确认。接入说明：https://www.lfjmwl.com/ai/market-emotion/SKILL.md"
    });

    // 收费工具：先扣分（余额不足直接返回），执行失败或无结果时退回；结果附上本次扣分与剩余积分。
    // 没有 Key（只在单元测试里直接调用 handler）时不扣分。
    function register(name, config, handler) {
      const cost = TOOL_COST[name] ?? 0;
      const costNote = cost ? `每次调用扣 ${cost} 积分。` : "免费。";
      server.registerTool(name, { ...config, description: `${config.description}${costNote}`, annotations: readOnly }, async (input) => {
        let charge = null;
        if (key && cost > 0) {
          try { charge = await points.charge(key, name, cost); }
          catch { return unavailable("积分服务暂时不可用，请稍后再试。", "points_unavailable"); }
          if (charge?.reason === "insufficient") {
            return unavailable(`积分不足：本次需要 ${charge.cost} 积分，剩余 ${charge.balance}。可到 ${site}/account 签到或兑换积分。`, "insufficient_points");
          }
          if (!charge?.ok) return unavailable("MCP Key 无效或已撤销。", "invalid_key");
        }
        let result;
        try {
          result = await handler(input);
        } catch (error) {
          console.error("Market Emotion MCP data unavailable", name, error?.name);
          result = unavailable("暂时无法读取 Market Emotion 数据，请稍后再试。");
        }
        if (charge?.ledgerId && charge.charged > 0 && result.isError) {
          await points.refund(key, charge.ledgerId).catch((error) => console.error("Market Emotion MCP refund failed", name, error?.code));
          return result;
        }
        if (charge && !result.isError && result.structuredContent) {
          result.structuredContent = { ...result.structuredContent, points: { charged: charge.charged, balance: charge.balance } };
          result.content = [{ type: "text", text: JSON.stringify(result.structuredContent) }];
        }
        return result;
      });
    }

    register("get_account", {
      title: "我的积分",
      description: "查看当前 MCP Key 所属账户的剩余积分、是否不限额，以及今天的 MCP 调用次数。",
      inputSchema: z.strictObject({})
    }, async () => {
      if (!key) return unavailable("需要 MCP Key。", "key_required");
      const account = await points.account(key);
      if (!account?.ok) return unavailable("MCP Key 无效或已撤销。", "invalid_key");
      return toolOutput({ balance: account.balance, unlimited: Boolean(account.unlimited), mcpCallsToday: account.callsToday,
        prices: PRICES, topUpUrl: `${site}/account` });
    });

    register("get_market_sentiment", {
      title: "A 股短线情绪分",
      description: "读取 A 股短线情绪分（0–100）、情绪阶段与各维度分；传入 tradingDate 可读取该交易日发布的结果。",
      inputSchema: z.strictObject({ tradingDate: dateInput })
    }, async ({ tradingDate }) => {
      if (tradingDate) {
        const [record] = await snapshots(store(), site, { tradingDate });
        return record ? toolOutput(record) : unavailable("该日期没有已发布的情绪结果。", "no_snapshot");
      }
      const payload = await readEmotion();
      const summary = summarize("cn", payload);
      const score = asNumber(summary.score);
      const asOf = summary.quoteTime;
      const day = String(payload.tradingDate || asOf?.match(/^(\d{4}-?\d{2}-?\d{2})/)?.[1].replaceAll("-", "") || "");
      if (score == null || !asOf || !/^\d{8}$/.test(day)) return unavailable("目前没有可用的情绪结果。", "no_snapshot");
      return toolOutput({
        tradingDate: iso(day), asOf, timezone, snapshotType: "latest_published",
        score, phase: summary.regime.phase, dimensions: summary.dimensions,
        scoreVersion: asNumber(payload.scoreVersion), sourceUrl: `${site}/about#market`
      });
    });

    register("get_market_sentiment_history", {
      title: "A 股短线情绪历史",
      description: "读取最近最多 10 个交易日的情绪分与阶段（新到旧），并标明是否为收盘结果。",
      inputSchema: z.strictObject({ limit: rowLimit.describe("交易日数量，默认 5，最多 10。") })
    }, async ({ limit = 5 }) => {
      const items = await snapshots(store(), site, { limit });
      return items.length ? toolOutput({ items, timezone, sourceUrl: sourceUrl(site, "") })
        : unavailable("目前没有可用的情绪历史。", "no_snapshot");
    });

    register("get_daily_brief", {
      title: "每日看点",
      description: "读取已发布的每日看点（早报、午间、收评）标题与摘要，最多 3 篇；传入 tradingDate 只看该交易日。",
      inputSchema: z.strictObject({ tradingDate: dateInput })
    }, async ({ tradingDate }) => {
      const day = tradingDate?.replaceAll("-", "");
      const published = await listReports(store());
      const items = published.filter((article) => !day || String(article.marketDate || article.id).replaceAll("-", "").slice(0, 8) === day)
        .slice(0, 3).map((article) => publicReport(article, site));
      return items.length ? toolOutput({ items, timezone, sourceUrl: `${site}/news` })
        : unavailable("该日期没有已发布的每日看点。", "no_snapshot");
    });

    registerBoardTools(register, { site, readers: boardReaders, toolOutput, unavailable });
    registerStockTools(server, { site, key, points, services, toolOutput, unavailable, readOnly });
    register("get_watchlist_forecast", {
      title: "关注股每日预测",
      description: "读取关注列表的每日预测：最近交易日各挑一只看涨、看跌，附命中结果、涨跌幅与是否跑赢大盘。",
      inputSchema: z.strictObject({})
    }, forecastHandler({ key, site, services, toolOutput, unavailable }));

    return server;
  }, { maxRequestBodySize: 16_384, legacy: "stateless" });
}
