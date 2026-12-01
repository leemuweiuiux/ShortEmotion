// /api/events：事件看板（2026-12-01 先上 Exp）。只读 events-data 分支的 snapshot.json，不调用 Wind。
//   ?resource=summary 题材页卡片：各阶段数量 + 落地 / 发酵中的事件；默认返回页面所需的公开快照。
// 候选事件、取数降级明细只给管理后台（/api/admin?action=events），页面不返回；计算口径说明（method）也不外露。
import { DATA_RAW_BASE, githubToken } from "../short-emotion/github.js";
import { requireSession } from "../session.js";

const dataBranch = "events-data";
const snapshotUrl = `${DATA_RAW_BASE}/${dataBranch}/snapshot.json`;
const apiUrl = `https://api.github.com/repos${new URL(DATA_RAW_BASE).pathname}/contents/snapshot.json?ref=${dataBranch}`;
let cached;
let cachedUntil = 0;

export async function readEvents({ fetchImpl = fetch, fresh = false } = {}) {
  if (!fresh && Date.now() < cachedUntil) return cached;
  let response = fresh ? null : await fetchImpl(snapshotUrl, { signal: AbortSignal.timeout(2500) }).catch(() => null);
  if (!response?.ok) {
    const token = githubToken();
    response = await fetchImpl(apiUrl, {
      signal: AbortSignal.timeout(4000),
      headers: { Accept: "application/vnd.github.raw+json", "User-Agent": "shortemotion", ...(token ? { Authorization: `Bearer ${token}` } : {}) }
    });
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("事件数据暂时不可用");
  cached = await response.json();
  cachedUntil = Date.now() + 120_000;
  return cached;
}

const publicStocks = (stocks) => (stocks ? { ok: stocks.ok, stocks: stocks.stocks || [], partial: Boolean(stocks.partial), reason: stocks.ok ? null : "个股数据暂缺" } : null);
const publicValuation = (valuation) => {
  if (!valuation) return null;
  const { method, reason, failed, ...rest } = valuation;
  return valuation.ok ? rest : { ok: false, level: valuation.level || null };
};
const publicQuote = (quote) => (quote?.ok ? quote : { ok: false });

/** 页面用的公开快照：去掉候选事件、错误明细、口径说明。 */
export function publicEvents(data) {
  const cards = (data?.cards || []).map((card) => ({
    ...card,
    quote: publicQuote(card.quote),
    valuation: publicValuation(card.valuation),
    stocks: publicStocks(card.stocks),
    news: card.news ? { heat: card.news.heat ?? null, sentences: card.news.sentences || [] } : null
  }));
  return { day: data?.day || null, generatedAt: data?.generatedAt || null, summary: data?.summary || null, cards };
}

export function summarizeEvents(data) {
  const cards = data?.cards || [];
  const active = cards.filter((card) => card.phase?.key === "spread" || card.phase?.key === "land");
  return {
    day: data?.day || null,
    generatedAt: data?.generatedAt || null,
    summary: data?.summary || null,
    active: active.map((card) => ({
      id: card.id,
      title: card.title,
      typeLabel: card.typeLabel,
      phase: card.phase?.label || "",
      phaseKey: card.phase?.key || "",
      changePct: card.quote?.ok ? card.quote.changePct : null,
      daysToStart: card.phase?.daysToStart ?? null,
      daysAfter: card.phase?.daysAfter ?? null,
      daysElapsed: card.phase?.daysElapsed ?? null,
      endDate: card.endDate || null
    })),
    upcoming: cards.filter((card) => card.endDate && card.phase?.key === "expect" && card.phase?.daysToStart > 0)
      .map((card) => ({ id: card.id, title: card.title, daysToStart: card.phase.daysToStart }))
  };
}

export default async function events(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "方法不支持" });
  }
  if (!["lfjmwl.com", "www.lfjmwl.com", "stockmarketshortemotion.vercel.app", "exp.lfjmwl.com", "localhost", "127.0.0.1"].includes(String(req.headers.host || "").split(":")[0])) {
    return res.status(404).json({ error: "接口不存在" });
  }
  try {
    await requireSession(req, res);
    const data = await readEvents();
    if (!data) return res.status(404).json({ error: "事件数据尚未发布，每个交易日收盘后生成", code: "not_ready" });
    return res.status(200).json(req.query?.resource === "summary" ? summarizeEvents(data) : publicEvents(data));
  } catch (error) {
    return res.status(error.statusCode || 503).json({ error: error.statusCode ? error.message : "事件数据暂时不可用" });
  }
}
