// Market Emotion MCP：情绪分、情绪历史、每日看点、我的积分（读取已发布的结果，免费）
import { z } from "zod";
import { dayRecord, marketPath, publicDays } from "../market/pages.js";
import { listReports } from "../morning-report/service.js";
import { summarize } from "../../short-emotion.js";
import { obj, list, num, int, str, bool, any, common } from "./schema.js";

const dateInput = z.iso.date().optional().describe("交易日，格式 YYYY-MM-DD。省略时使用最近一次发布的结果。");
const timezone = "Asia/Shanghai";
const asNumber = (value) => value != null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
const iso = (day) => `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`;

const snapshotShape = {
  tradingDate: str("交易日"),
  asOf: str("数据时间（北京时间）"),
  snapshotType: str("close=收盘结果；intraday=盘中；last_available=最近可用；latest_published=最近一次发布（不代表已收盘）"),
  score: int("短线情绪分（0–100）"),
  phase: str("情绪阶段"),
  scoreVersion: num("评分版本"),
  sourceUrl: str("网站上对应的页面")
};

function dailySnapshot(record, site) {
  const { day, close, closed, live } = record;
  return {
    tradingDate: iso(day), asOf: close.quoteTime, timezone,
    snapshotType: closed ? "close" : live ? "intraday" : "last_available",
    score: Math.round(Number(close.score)), phase: close.phase ?? null,
    scoreVersion: asNumber(close.scoreVersion),
    sourceUrl: `${site}${marketPath(day)}`
  };
}

async function snapshots(store, site, { tradingDate, limit = 1 } = {}) {
  const days = await publicDays(store);
  const requestedDay = tradingDate?.replaceAll("-", "");
  const selected = requestedDay ? days.filter((day) => day === requestedDay) : days.slice(0, limit);
  const records = await Promise.all(selected.map((day) => dayRecord(store, day)));
  return records.filter(Boolean).map((record) => dailySnapshot(record, site));
}

function publicArticle(article, site) {
  return {
    title: article.title, summary: article.summary ?? null, edition: article.edition,
    sector: article.sector ?? null, publishedAt: article.publishedAt,
    sourceUrl: `${site}/news/${encodeURIComponent(article.id)}`
  };
}

export const MARKET_TOOLS = {
  get_account: {
    title: "我的积分",
    category: "账户",
    description: "查看当前 MCP Key 所属账户的剩余积分、是否不限额、今天的 MCP 调用次数与各工具价格。",
    input: {},
    output: obj({
      balance: int("剩余积分"), unlimited: bool("是否不限额账号"), mcpCallsToday: int("今天的 MCP 调用次数"),
      prices: any("各工具价格（0 为免费；个股分析分为沿用与重新分析）"), topUpUrl: str("签到、兑换积分的页面")
    }),
    handler: ({ key, site, points, prices, toolOutput, unavailable }) => async () => {
      if (!key) return unavailable("需要 MCP Key。", "key_required");
      const account = await points.account(key);
      if (!account?.ok) return unavailable("MCP Key 无效或已撤销。", "invalid_key");
      return toolOutput({ balance: account.balance, unlimited: Boolean(account.unlimited), mcpCallsToday: account.callsToday, prices, topUpUrl: `${site}/account` });
    }
  },

  get_market_sentiment: {
    title: "A 股短线情绪分",
    category: "市场",
    description: "读取 A 股短线情绪分（0–100）、情绪阶段与各维度分；传入 tradingDate 可读取该交易日发布的结果。",
    input: { tradingDate: dateInput },
    output: obj({ ...snapshotShape, posture: str("当前姿态"), summary: str("阶段说明"), dimensions: any("各维度分（维度 → 分数）"), timezone: common.timezone }),
    handler: ({ site, store, readEmotion, toolOutput, unavailable }) => async ({ tradingDate }) => {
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
        score, phase: summary.regime.phase, posture: summary.regime.posture, summary: summary.regime.summary, dimensions: summary.dimensions,
        scoreVersion: asNumber(payload.scoreVersion), sourceUrl: `${site}/about#market`
      });
    }
  },

  get_market_sentiment_history: {
    title: "A 股短线情绪历史",
    category: "市场",
    description: "读取最近最多 10 个交易日的情绪分与阶段（新到旧），并标明是否为收盘结果。",
    input: { limit: z.number().int().min(1).max(10).optional().describe("交易日数量，默认 5，最多 10。") },
    output: obj({ items: list(snapshotShape, "新到旧的每日结果"), timezone: common.timezone, sourceUrl: common.sourceUrl }),
    handler: ({ site, store, toolOutput, unavailable }) => async ({ limit = 5 }) => {
      const items = await snapshots(store(), site, { limit });
      return items.length ? toolOutput({ items, timezone, sourceUrl: `${site}${marketPath("")}` })
        : unavailable("目前没有可用的情绪历史。", "no_snapshot");
    }
  },

  get_daily_brief: {
    title: "每日看点",
    category: "内容",
    description: "读取已发布的每日看点（早报、午间、收评）标题与摘要，最多 3 篇；传入 tradingDate 只看该交易日。",
    input: { tradingDate: dateInput },
    output: obj({
      items: list({ title: str("标题"), summary: str("摘要"), edition: str("早报 / 午间 / 收评"), sector: str("主题方向"), publishedAt: str("发布时间"), sourceUrl: str("文章链接") }, "最多 3 篇，新到旧"),
      timezone: common.timezone, sourceUrl: common.sourceUrl
    }),
    handler: ({ site, store, toolOutput, unavailable }) => async ({ tradingDate }) => {
      const day = tradingDate?.replaceAll("-", "");
      const published = await listReports(store());
      const items = published.filter((article) => !day || String(article.marketDate || article.id).replaceAll("-", "").slice(0, 8) === day)
        .slice(0, 3).map((article) => publicArticle(article, site));
      return items.length ? toolOutput({ items, timezone, sourceUrl: `${site}/news` })
        : unavailable("该日期没有已发布的每日看点。", "no_snapshot");
    }
  }
};
