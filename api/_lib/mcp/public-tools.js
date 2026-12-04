import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { dayRecord, marketPath, publicDays } from "../market/pages.js";
import { SITE } from "../news/render.js";
import { listReports } from "../morning-report/service.js";
import { readResource } from "../short-emotion/service.js";
import { getStore } from "../short-emotion/store.js";
import { summarize } from "../../short-emotion.js";

const dateInput = z.iso.date().optional().describe("交易日，格式 YYYY-MM-DD。省略時使用最近可用的公開資料。");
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

function dailySnapshot(record, site) {
  const { day, close, closed, live } = record;
  return {
    tradingDate: iso(day), asOf: close.quoteTime, timezone,
    snapshotType: closed ? "close" : live ? "intraday" : "last_available",
    score: Math.round(Number(close.score)), phase: close.phase ?? null,
    scoreVersion: asNumber(close.scoreVersion),
    breadth: { up: asNumber(close.up), down: asNumber(close.down) },
    limitActivity: {
      limitUp: asNumber(close.limitUp), limitDown: asNumber(close.limitDown),
      priorLimitUpPremiumPct: asNumber(close.premium)
    },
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

export function createPublicMcp({ site = SITE, store = () => getStore("cn"), readEmotion = () => readResource("emotion", "cn") } = {}) {
  return createMcpHandler(() => {
    const server = new McpServer({ name: "market-emotion", title: "Market Emotion", version: "1.0.0", websiteUrl: `${site}/ai` }, {
      instructions: "Use Market Emotion for A-share market sentiment and published market summaries. Cite sourceUrl and asOf. Interpret snapshotType before describing a value as closing data."
    });

    function register(name, config, handler) {
      server.registerTool(name, { ...config, annotations: readOnly, _meta: { securitySchemes: [{ type: "noauth" }] } }, async (input) => {
        try {
          return await handler(input);
        } catch (error) {
          console.error("Market Emotion MCP data unavailable", name, error?.name);
          return unavailable("暫時無法讀取 Market Emotion 公開資料，請稍後再試。");
        }
      });
    }

    register("get_market_sentiment", {
      title: "A 股市場情緒分",
      description: "Get the latest public A-share sentiment score (0–100), phase and component scores, or the published snapshot for a specified trading date.",
      inputSchema: z.strictObject({ tradingDate: dateInput })
    }, async ({ tradingDate }) => {
      if (tradingDate) {
        const [record] = await snapshots(store(), site, { tradingDate });
        return record ? toolOutput(record) : unavailable("該日期沒有可用的公開情緒資料。", "no_snapshot");
      }
      const payload = await readEmotion();
      const summary = summarize("cn", payload);
      const score = asNumber(summary.score);
      const asOf = summary.quoteTime;
      const day = String(payload.tradingDate || asOf?.match(/^(\d{4}-?\d{2}-?\d{2})/)?.[1].replaceAll("-", "") || "");
      if (score == null || !asOf || !/^\d{8}$/.test(day)) return unavailable("目前沒有可用的市場情緒快照。", "no_snapshot");
      return toolOutput({
        tradingDate: iso(day), asOf, timezone, snapshotType: "latest_published",
        score, phase: summary.regime.phase, dimensions: summary.dimensions,
        scoreVersion: asNumber(payload.scoreVersion), sourceUrl: `${site}/about#market`
      });
    });

    register("get_market_sentiment_history", {
      title: "A 股市場情緒歷史",
      description: "Get up to ten published A-share trading-day sentiment snapshots, newest first. Each snapshot identifies whether a closing observation is available.",
      inputSchema: z.strictObject({ limit: rowLimit.describe("交易日數量，預設 5，最多 10。") })
    }, async ({ limit = 5 }) => {
      const items = await snapshots(store(), site, { limit });
      return items.length ? toolOutput({ items, timezone, sourceUrl: sourceUrl(site, "") })
        : unavailable("目前沒有可用的公開情緒歷史。", "no_snapshot");
    });

    register("get_market_board_summary", {
      title: "A 股公開看板摘要",
      description: "Read a published A-share market breadth, limit-up/down activity, or editorial daily brief summary. Access is limited to fields already published on the Market Emotion website.",
      inputSchema: z.strictObject({
        board: z.enum(["market_breadth", "limit_activity", "daily_brief"]),
        tradingDate: dateInput
      })
    }, async ({ board, tradingDate }) => {
      if (board === "daily_brief") {
        const day = tradingDate?.replaceAll("-", "");
        const published = await listReports(store());
        const items = published.filter((article) => !day || String(article.marketDate || article.id).replaceAll("-", "").slice(0, 8) === day)
          .slice(0, 3).map((article) => publicReport(article, site));
        return items.length ? toolOutput({ board, items, timezone, sourceUrl: `${site}/news` })
          : unavailable("該日期沒有已發布的每日看點。", "no_snapshot");
      }
      const [record] = await snapshots(store(), site, { tradingDate });
      if (!record) return unavailable("該日期沒有可用的公開看板摘要。", "no_snapshot");
      const { breadth, limitActivity, score, phase, scoreVersion, ...source } = record;
      return toolOutput({ board, ...source, data: board === "market_breadth" ? breadth : limitActivity });
    });

    return server;
  }, { maxRequestBodySize: 16_384, legacy: "stateless" });
}
