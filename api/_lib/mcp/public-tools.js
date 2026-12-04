import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { dayRecord, marketPath, publicDays } from "../market/pages.js";
import { SITE } from "../news/render.js";
import { listReports } from "../morning-report/service.js";
import { readResource } from "../short-emotion/service.js";
import { getStore } from "../short-emotion/store.js";
import { summarize } from "../../short-emotion.js";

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

export function createPublicMcp({ site = SITE, store = () => getStore("cn"), readEmotion = () => readResource("emotion", "cn") } = {}) {
  return createMcpHandler(() => {
    const server = new McpServer({ name: "market-emotion", title: "Market Emotion", version: "1.0.0", websiteUrl: `${site}/ai` }, {
      instructions: "Market Emotion 提供 A 股短线情绪分（0–100）、情绪阶段与每日看点等我们自己的分析结果，不提供原始行情数据。回答时注明 asOf 与 sourceUrl；只有 snapshotType 为 close 时才可称为收盘结果。"
    });

    function register(name, config, handler) {
      server.registerTool(name, { ...config, annotations: readOnly }, async (input, extra) => {
        try {
          return await handler(input, extra);
        } catch (error) {
          console.error("Market Emotion MCP data unavailable", name, error?.name);
          return unavailable("暂时无法读取 Market Emotion 数据，请稍后再试。");
        }
      });
    }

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

    return server;
  }, { maxRequestBodySize: 16_384, legacy: "stateless" });
}
