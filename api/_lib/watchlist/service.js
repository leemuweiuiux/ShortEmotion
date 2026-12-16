import { authConfig, requireSession } from "../session.js";
import { waitUntil } from "@vercel/functions";
import { InputError, StockNotFoundError, resolveStock as resolveWind } from "../technical-analysis/engine.js";
import { emptyProfile, fetchProfile, profileStale } from "./profile.js";

/** Resolve a code or full name through Wind; only an exact A-share match is accepted. */
async function resolveStock(query) {
  let found;
  try {
    found = await resolveWind(query, { fresh: true });
  } catch (error) {
    if (error instanceof InputError || error instanceof StockNotFoundError) {
      throw fail("未找到股票，请输入六位代码或完整名称", 400);
    }
    throw fail("股票查询暂时不可用，请稍后重试", 503);
  }
  const code = String(found.code || "").toUpperCase();
  const typed = String(query).toUpperCase();
  if (/\.(SH|SZ|BJ)$/.test(typed) && typed !== code) throw fail("股票代码与交易所不匹配", 400);
  return { code, name: found.name };
}

const tables = {
  stocks: "exp_watchlist_stocks",
  forecasts: "exp_watchlist_forecasts",
  outcomes: "exp_watchlist_outcomes",
  market: "exp_watchlist_market"
};
const DIRECTIONS = ["up", "down"];
const FORECAST_DAYS = 10;
const FORECAST_READ_LIMIT = FORECAST_DAYS + 3;
const fail = (message, statusCode) => Object.assign(new Error(message), { statusCode });
const codePattern = /^(?:6\d{5}\.SH|[03]\d{5}\.SZ|[489]\d{5}\.BJ)$/;
const userFilter = (id) => "eq." + id;

export function enabledOn(host) {
  if (["lfjmwl.com", "www.lfjmwl.com", "stockmarketshortemotion.vercel.app"].includes(host)) return true;
  return (host === "exp.lfjmwl.com" && process.env.VERCEL_ENV !== "production") ||
    (!process.env.VERCEL && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host || ""));
}

function db(config, token) {
  return async (table, params, { method = "GET", body, prefer } = {}) => {
    const headers = { apikey: config.key, Authorization: "Bearer " + token };
    if (body) headers["Content-Type"] = "application/json";
    if (prefer) headers.Prefer = prefer;
    const response = await fetch(config.url + "/rest/v1/" + table + "?" + new URLSearchParams(params), {
      method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(7500)
    });
    if (!response.ok) throw fail("关注数据暂时无法保存或读取", response.status === 409 ? 409 : 503);
    if (response.status === 204 || !/json/i.test(response.headers.get("content-type") || "")) return null;
    return response.json();
  };
}

async function readUser(read, id) {
  const user_id = userFilter(id);
  const [stocks, forecasts, outcomes] = await Promise.all([
    read(tables.stocks, { user_id, order: "slot.asc" }),
    read(tables.forecasts, { user_id, order: "source_day.desc", limit: String(FORECAST_READ_LIMIT) }),
    read(tables.outcomes, { user_id, order: "source_day.desc", limit: String(FORECAST_READ_LIMIT * DIRECTIONS.length) })
  ]);
  // Shared closing quotes let a stock added after the daily run show up before the next forecast.
  const list = stocks.map(({ code }) => '"' + code + '"').join(",");
  const cached = stocks.length ? await read(tables.market, { select: "code,quote", code: "in.(" + list + ")" })
    .catch(() => []) : [];
  return { stocks, forecasts, outcomes, cached };
}

/** 缺「关联板块」或超过 30 天的，在响应后补取（每次最多 2 只，失败下次再试）。新加入的股票在加入后的那次读取时补。 */
function fillProfiles(read, id, stocks = []) {
  // "profile" 不在行里表示字段还没上线：不取，避免每次打开都调用 Wind
  const due = stocks.filter((stock) => "profile" in stock && profileStale(stock.profile)).slice(0, 2);
  if (!due.length) return;
  const job = Promise.all(due.map(async ({ code }) => {
    const profile = (await fetchProfile(code).catch(() => null)) || emptyProfile();
    await read(tables.stocks, { user_id: userFilter(id), code: "eq." + code }, { method: "PATCH", body: { profile } }).catch(() => {});
  }));
  try { waitUntil(job); } catch { job.catch(() => {}); }
}

export function scheduledDashboard({ stocks, forecasts, outcomes, cached = [] }) {
  const latest = forecasts.find((row) => row.picks.daily);
  const market = latest?.picks.daily.marketDays ?? [];
  const tradingDay = latest?.source_day;
  const quotes = new Map((latest?.picks.daily.quotes ?? []).map((row) => [row.code, row]));
  for (const { code, quote } of cached ?? []) {
    if (quote?.day && !quotes.has(code)) quotes.set(code, quote);
  }
  const signals = new Map();
  for (const { picks, source_day: source } of forecasts) {
    const historical = picks.backtest;
    const daily = picks.daily;
    if (!historical && !daily) continue;
    const observed = market.find((day) => day > source);
    const day = historical?.day ?? observed ?? daily.day;
    if (signals.has(day)) continue;
    const signal = { day, attention: picks.attention };
    if (historical) signal.backtest = { source, benchmark: historical.benchmark, sourceName: historical.source || "日线" };
    if (daily) signal.daily = { source, sourceName: daily.source || "日线", benchmark: daily.benchmark, provisional: !observed };
    for (const direction of DIRECTIONS) {
      const pick = picks[direction];
      const result = outcomes.find((row) => row.source_day === source && row.direction === direction)?.result;
      const current = result?.returnPct != null && result.priceBasis !== "unadjusted" ? null : result;
      signal[direction] = { pick, ...(current ?? { status: pick ? "pending" : "none" }) };
    }
    signals.set(day, signal);
  }
  const dates = [...new Set([...market, ...signals.keys()])].sort().slice(-FORECAST_DAYS);
  return {
    stocks: stocks.map(({ code, name, profile }) => ({ ...quotes.get(code), code, name,
      ...(profile ? { sectors: { industry: profile.industry || null, concepts: profile.concepts || [] } } : {}) })),
    days: dates.map((day) => signals.get(day) ?? { day }),
    tradingDay,
    needsRefresh: stocks.some(({ code }) => !quotes.has(code))
  };
}

async function updatePool(read, id, body) {
  const user_id = userFilter(id);
  if (body.action === "remove") {
    if (!codePattern.test(body.code || "")) throw fail("股票代码无效", 400);
    await read(tables.stocks, { user_id, code: "eq." + body.code }, { method: "DELETE" });
    return;
  }
  const q = String(body.q || "").trim();
  if (body.action !== "add" || !/^[\u4e00-\u9fffA-Za-z0-9.\-*]{2,30}$/.test(q)) throw fail("请输入 A 股代码或完整名称", 400);
  const current = await read(tables.stocks, { user_id, select: "code,slot" });
  if (current.length >= 10) throw fail("最多关注 10 只股票", 409);
  const resolved = await resolveStock(q);
  const code = String(resolved.code).toUpperCase();
  if (!codePattern.test(code)) throw fail("目前仅支持 A 股", 400);
  if (current.some((item) => item.code === code)) return;
  const slot = Array.from({ length: 10 }, (_, index) => index + 1).find((value) => current.every((item) => item.slot !== value));
  try {
    await read(tables.stocks, {}, { method: "POST", body: { code, name: resolved.name, slot } });
  } catch (error) {
    if (error.statusCode === 409) throw fail("关注列表已变更，请刷新后再试", 409);
    throw error;
  }
}

export async function watchlistHandler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!enabledOn(req.headers?.host)) return res.status(404).json({ error: "页面不存在" });
  if (!["GET", "POST"].includes(req.method)) return res.status(405).json({ error: "请求方式无效" });
  if (req.method === "POST" && req.headers?.origin) {
    try {
      if (new URL(req.headers.origin).host !== req.headers.host) throw new Error();
    } catch {
      return res.status(403).json({ error: "请求来源无效" });
    }
  }
  try {
    const config = authConfig();
    if (!config) throw fail("登录服务暂不可用", 503);
    const session = await requireSession(req, res, config);
    if (!session.user || !session.accessToken) throw fail("请先登录", 401);
    const read = db(config, session.accessToken);
    const body = req.method === "POST" ? (typeof req.body === "string" ? JSON.parse(req.body) : req.body) || {} : {};
    if (req.method === "POST" && body.action !== "sync") {
      await updatePool(read, session.user.id, body);
      return res.status(200).json({ ok: true });
    }
    const data = await readUser(read, session.user.id);
    fillProfiles(read, session.user.id, data.stocks);
    return res.status(200).json(scheduledDashboard(data));
  } catch (error) {
    const status = error instanceof SyntaxError ? 400 : error.statusCode || 503;
    if (status >= 500) console.error("[watchlist]", error.message);
    return res.status(status).json({ error: status === 503 && !error.statusCode ? "关注数据暂未就绪，请稍后重试" : error.message });
  }
}
