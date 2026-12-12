import { getApiKeys } from "../../../api/_lib/short-emotion/wind-client.js";
import { BENCHMARK_CODE as benchmarkCode, fetchDailyBars as bars, fetchIndustry, fetchIndustryPeers, isStopError } from "./wind.js";
import { evaluateStock, mergeSeries, pickForecast, poolKey, quoteFromBars, settle, SETTLEMENT_PRICE_BASIS, targetSession } from "./model.js";
import { pickStrength, strengthFeatures, strengthScores } from "./strength.js";

const root = Deno.env.get("SUPABASE_URL")!;
const role = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const benchmark = "中证全指 000985";
const stocksTable = "exp_watchlist_stocks";
const forecastsTable = "exp_watchlist_forecasts";
const outcomesTable = "exp_watchlist_outcomes";
const marketTable = "exp_watchlist_market";
const sectorsTable = "exp_watchlist_sectors";
const industriesTable = "exp_watchlist_industries";
const outcomesV2Table = "exp_watchlist_outcomes_v2";
// 每个申万二级行业取成交额前几只作同行业推荐的候选（回测用的也是 8 只）。
const PEERS = 8;
// pg_net waits 120s and the Edge runtime allows 150s; stop fetching early so progress is always saved.
const BUDGET_MS = 90_000;
const dateFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
const localHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const shift = (day: string, n: number) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
// Unadjusted bars back far enough for the 20-session observation level, holidays included.
const RAW_DAYS = 60;

type Bar = { day: string; open: number; close: number; high: number; low: number; volume: number };
type Cached = { through: string; checked: string; adjusted: Bar[]; raw?: Bar[] | null };

async function db(path: string, params: Record<string, string> = {}, body?: unknown,
  prefer = "resolution=ignore-duplicates,return=minimal") {
  const res = await fetch(root + "/rest/v1/" + path + "?" + new URLSearchParams(params), {
    method: body === undefined ? "GET" : "POST",
    headers: { apikey: role, Authorization: "Bearer " + role, "Content-Type": "application/json", Prefer: prefer },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) throw new Error("Database request failed: " + path + " " + res.status);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function all(path: string, params: Record<string, string>) {
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const page = await db(path, { ...params, offset: String(offset), limit: "500" });
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}

/** Shared per-code cache: every user following a code reuses one fetch, and retries resume where they stopped. */
async function loadCache(codes: string[]) {
  const cache = new Map<string, Cached>();
  for (let i = 0; i < codes.length; i += 50) {
    const list = codes.slice(i, i + 50).map((code) => '"' + code + '"').join(",");
    for (const row of await db(marketTable, { select: "code,payload", code: "in.(" + list + ")" })) {
      if (row.payload?.adjusted?.length) cache.set(row.code, row.payload);
    }
  }
  return cache;
}

async function saveCache(entries: [string, Cached][]) {
  if (!entries.length) return;
  await db(marketTable, { on_conflict: "code" }, entries.map(([code, payload]) => ({
    code, data_day: payload.through, payload, updated_at: new Date().toISOString(),
    quote: payload.raw ? quoteFromBars(payload.raw, payload.adjusted) : null
  })), "resolution=merge-duplicates,return=minimal");
}

/** Fetch only the recent tail when a cache exists; fall back to the full window if history changed. */
async function refresh(code: string, cached: Cached | undefined, end: string, isStock: boolean): Promise<Cached> {
  const from = shift(end, -420);
  const tailFrom = cached ? shift(cached.through, -10) : from;
  let adjusted = mergeSeries(cached?.adjusted, await bars(code, tailFrom < from ? from : tailFrom, end, isStock), from);
  if (!adjusted) adjusted = await bars(code, from, end, isStock);
  let raw: Bar[] | null | undefined;
  if (isStock) {
    const rawFrom = shift(end, -RAW_DAYS);
    const rawTail = cached?.raw?.length ? shift(cached.through, -10) : rawFrom;
    raw = mergeSeries(cached?.raw, await bars(code, rawTail < rawFrom ? rawFrom : rawTail, end, false), rawFrom);
    if (!raw) raw = await bars(code, rawFrom, end, false);
  }
  return { through: adjusted!.at(-1)!.day, checked: end, adjusted: adjusted!, ...(raw ? { raw } : {}) };
}

const inList = (codes: string[]) => "in.(" + codes.map((code) => '"' + code + '"').join(",") + ")";
const isIndex = (code: string) => /\.SI$/.test(code);
async function upsert(table: string, conflict: string, rows: any[]) {
  if (rows.length) await db(table, { on_conflict: conflict }, rows, "resolution=merge-duplicates,return=minimal");
}

/**
 * 关注预测 v2（强势综合分）影子运行：在 v1 发布之后、用剩余时间补齐申万行业、同业与行业指数，
 * 给当天已发布的预测加上 picks.v2（主选 / 同行业推荐 / 看跌），并另表结算。页面暂不显示，出错也不影响 v1。
 */
async function strengthStep(T: string, final: boolean, marketDays: string[], cache: Map<string, Cached>,
  pool: any[], rows: any[], deadline: number) {
  const stats = { state: "done", mapped: 0, peers: 0, fetched: 0, failed: 0, universe: 0, ready: 0, picked: 0, settled: 0 };
  const inTime = () => Date.now() < deadline;
  const watched = [...new Set(pool.map((row) => row.code as string))];
  const names = new Map<string, string>(pool.map((row) => [row.code, row.name]));
  const note = (what: string, error: unknown) => {
    stats.failed++;
    console.error("[exp-watchlist-daily] strength " + what + " " + (error instanceof Error ? error.message : "failed"));
  };

  // 1. 个股 → 申万二级行业（30 天复查一次）
  const sectors = new Map<string, any>((watched.length
    ? await db(sectorsTable, { select: "code,sw_code,sw_name,checked", code: inList(watched) }) : [])
    .map((row: any) => [row.code, row]));
  const unmapped = watched.filter((code) => !sectors.has(code) || sectors.get(code).checked < shift(T, -30));
  for (let i = 0; i < unmapped.length && inTime(); i += 4) {
    const batch: any[] = [];
    await Promise.all(unmapped.slice(i, i + 4).map(async (code) => {
      try {
        const sw = await fetchIndustry(code);
        const row = { code, sw_code: sw?.code ?? null, sw_name: sw?.name ?? null, checked: T };
        sectors.set(code, row); batch.push(row); stats.mapped++;
      } catch (error) { note(code, error); }
    }));
    await upsert(sectorsTable, "code", batch);
  }

  // 2. 行业 → 成交额前 8（每周更新）
  const swName = new Map<string, string>([...sectors.values()].filter((row) => row.sw_code).map((row) => [row.sw_code, row.sw_name]));
  const swCodes = [...swName.keys()];
  const industries = new Map<string, any>((swCodes.length
    ? await db(industriesTable, { select: "sw_code,sw_name,peers,refreshed", sw_code: inList(swCodes) }) : [])
    .map((row: any) => [row.sw_code, row]));
  const stalePeers = swCodes.filter((sw) => !industries.has(sw) || industries.get(sw).refreshed < shift(T, -7));
  for (let i = 0; i < stalePeers.length && inTime(); i += 4) {
    const batch: any[] = [];
    await Promise.all(stalePeers.slice(i, i + 4).map(async (sw) => {
      try {
        const row = { sw_code: sw, sw_name: swName.get(sw), peers: await fetchIndustryPeers(swName.get(sw)!, PEERS), refreshed: T };
        industries.set(sw, row); batch.push(row); stats.peers++;
      } catch (error) { note(sw, error); }
    }));
    await upsert(industriesTable, "sw_code", batch);
  }
  const sectorOf = new Map<string, { code: string; name: string }>();
  for (const [code, row] of sectors) if (row.sw_code) sectorOf.set(code, { code: row.sw_code, name: row.sw_name });
  for (const row of industries.values()) for (const peer of row.peers ?? []) {
    if (!sectorOf.has(peer.code)) sectorOf.set(peer.code, { code: row.sw_code, name: row.sw_name });
    if (!names.has(peer.code)) names.set(peer.code, peer.name);
  }

  // 3. 待结算的 v2 选股
  const settledRoles = new Set((await all(outcomesV2Table, { select: "user_id,source_day,role", source_day: "gte." + shift(T, -21) }))
    .map((row: any) => [row.user_id, row.source_day, row.role].join(":")));
  const due: any[] = [];
  for (const row of rows) {
    const v2 = row.picks?.v2;
    const entry = marketDays.findIndex((day) => day > row.source_day);
    if (!v2 || entry < 0 || !marketDays[entry + 1]) continue;
    for (const role of ["main", "recommend", "avoid"]) {
      if (v2[role] && !settledRoles.has([row.user_id, row.source_day, role].join(":"))) {
        due.push({ row, role, pick: v2[role], entry: marketDays[entry], exit: marketDays[entry + 1] });
      }
    }
  }

  // 4. 取数：行业指数、关注股与同业、待结算的股票（只补没到 T 的）
  const universe = [...new Set([...watched, ...sectorOf.keys()])];
  const stocks = [...new Set([...universe, ...due.map(({ pick }) => pick.code as string)])];
  const indices = [...new Set([...sectorOf.values()].map(({ code }) => code))];
  for (const [code, value] of await loadCache([...stocks, ...indices].filter((code) => !cache.has(code)))) cache.set(code, value);
  const fresh = (code: string) => (cache.get(code)?.checked ?? "") >= T && (isIndex(code) || !!cache.get(code)?.raw?.length);
  const stale = [...indices, ...stocks].filter((code) => !fresh(code));
  for (let i = 0; i < stale.length && inTime(); i += 4) {
    const batch: [string, Cached][] = [];
    await Promise.all(stale.slice(i, i + 4).map(async (code) => {
      try {
        const entry = await refresh(code, cache.get(code), T, !isIndex(code));
        cache.set(code, entry); batch.push([code, entry]); stats.fetched++;
      } catch (error) { note(code, error); }
    }));
    await saveCache(batch);
  }

  // 5. 打分并写回当天预测（覆盖九成候选或当晚最后一轮才写）
  const features = new Map<string, any>();
  for (const code of universe) {
    if (!fresh(code)) continue;
    const sw = sectorOf.get(code)?.code;
    features.set(code, strengthFeatures(cache.get(code)!.adjusted.filter((bar) => bar.day <= T),
      sw && fresh(sw) ? cache.get(sw)!.adjusted.filter((bar) => bar.day <= T) : null, T));
  }
  stats.universe = universe.length;
  stats.ready = features.size;
  if (features.size && (features.size >= universe.length * 0.9 || final)) {
    const scores = strengthScores(features);
    const latest = new Map(rows.filter((row) => row.source_day === T).map((row) => [row.user_id, row]));
    const byUser = new Map<string, string[]>();
    for (const row of pool) byUser.set(row.user_id, [...(byUser.get(row.user_id) ?? []), row.code]);
    const updates: any[] = [];
    for (const [id, codes] of byUser) {
      const row = latest.get(id), key = poolKey(codes);
      if (!row || row.picks?.v2?.pool === key) continue;
      const picks = pickStrength(codes, scores, { sectorOf, names });
      if (picks) updates.push({ user_id: id, source_day: T, picks: { ...row.picks, v2: { ...picks, pool: key, universe: features.size } } });
    }
    if (updates.length) await db("rpc/exp_watchlist_publish", {}, { p_forecasts: updates, p_outcomes: [], p_replace: true });
    stats.picked = updates.length;
  } else {
    stats.state = "partial";
  }

  // 6. 结算：与 v1 同一口径（不复权，次日开盘 → 第三日收盘）
  const results: any[] = [];
  for (const { row, role, pick, entry, exit } of due) {
    const cached = cache.get(pick.code);
    if (!cached?.raw?.length || cached.checked < exit) continue;
    results.push({ user_id: row.user_id, source_day: row.source_day, role,
      result: { ...settle(pick, role === "avoid" ? "down" : "up", cached.raw, entry, exit), code: pick.code } });
  }
  await upsert(outcomesV2Table, "user_id,source_day,role", results);
  stats.settled = results.length;
  if (stale.some((code) => !fresh(code))) stats.state = "partial";
  return stats;
}

function followingWeekday(day: string) {
  let next = shift(day, 1);
  while ([0, 6].includes(new Date(next).getUTCDay())) next = shift(next, 1);
  return next;
}

/** A published forecast is redone (before the next open) when the pool changed or stocks were missing. */
function needsRedo(existing: any, codes: string[]) {
  const daily = existing?.picks?.daily;
  if (!daily) return false;
  const pool = daily.pool ?? poolKey((daily.quotes ?? []).map((quote: any) => quote.code));
  return pool !== poolKey(codes) || (daily.missing?.length ?? 0) > 0;
}

async function probe(today: string) {
  const start = shift(today, -20);
  const market = await bars(benchmarkCode, start, today, false);
  const rows = await bars("600519.SH", start, today, true);
  return { state: "probed", source: "Wind MCP", benchmarkBars: market.length, stockBars: rows.length,
    benchmarkThrough: market.at(-1)?.day, stockThrough: rows.at(-1)?.day };
}

async function run(mode: string, recompute = false) {
  const deadline = Date.now() + BUDGET_MS;
  const now = new Date();
  const today = dateFormat.format(now);
  const clock = localHour.format(now);
  if (!getApiKeys().length) throw new Error("WIND_CREDENTIALS_MISSING");
  if (mode === "probe") return probe(today);

  // Benchmark first: it decides whether there is a finished session to publish.
  let bench = (await loadCache([benchmarkCode])).get(benchmarkCode);
  if (recompute || !(clock >= "20:05" && bench?.through === today) && !(clock < "09:00" && bench?.checked === today)) {
    bench = await refresh(benchmarkCode, bench, today, false);
    await saveCache([[benchmarkCode, bench]]);
  }
  const market = bench!.adjusted;
  const marketDays = market.map(({ day }) => day);
  const target = recompute ? { day: marketDays.at(-1)!, final: true } : targetSession(clock, today, marketDays);
  const data = { source: "Wind MCP", state: "done", through: marketDays.at(-1), target: target?.day ?? null,
    final: target?.final ?? false, fetched: 0, failed: 0, deferred: 0, forecasts: 0, replaced: 0, settled: 0 };
  if (!target) return { ...data, state: clock >= "20:05" ? "no-close" : "idle" };
  const T = target.day;

  const since = shift(T, -21);
  const [pool, history, existingOutcomes] = await Promise.all([
    all(stocksTable, { select: "user_id,code,name", order: "user_id.asc,slot.asc" }),
    all(forecastsTable, { select: "user_id,source_day,picks", source_day: "gte." + since, order: "user_id.asc,source_day.asc" }),
    all(outcomesTable, { select: "user_id,source_day,direction,result", source_day: "gte." + since, order: "user_id.asc,source_day.asc,direction.asc" })
  ]);
  const settledKeys = new Set(existingOutcomes
    .filter((row) => row.result?.priceBasis === SETTLEMENT_PRICE_BASIS)
    .map((row) => [row.user_id, row.source_day, row.direction].join(":")));
  const due: any[] = [];
  for (const row of history) {
    const entry = marketDays.findIndex((date) => date > row.source_day);
    if (entry < 0 || !marketDays[entry + 1]) continue;
    for (const direction of ["up", "down"]) {
      const pick = row.picks[direction];
      if (pick && (recompute || !settledKeys.has([row.user_id, row.source_day, direction].join(":")))) {
        due.push({ row, direction, pick, entry: marketDays[entry], exit: marketDays[entry + 1] });
      }
    }
  }
  const grouped = new Map<string, any[]>();
  for (const row of pool) {
    if (!grouped.has(row.user_id)) grouped.set(row.user_id, []);
    grouped.get(row.user_id)!.push(row);
  }
  const published = new Map(history.filter((row) => row.source_day === T).map((row) => [row.user_id, row]));
  const todo = [...grouped.entries()].filter(([id, rows]) => recompute || !published.has(id) ||
    needsRedo(published.get(id), rows.map(({ code }) => code)));

  // Fetch what is not yet fresh for T, users' pools first, and persist after every batch.
  const codes = [...new Set([...todo.flatMap(([, rows]) => rows.map(({ code }) => code)), ...due.map(({ pick }) => pick.code)])];
  const cache = await loadCache(codes);
  const fresh = (code: string) => (cache.get(code)?.checked ?? "") >= T && !!cache.get(code)?.raw?.length;
  const stale = codes.filter((code) => recompute || !fresh(code));
  let stopped = false;
  for (let i = 0; i < stale.length && !stopped; i += 4) {
    if (Date.now() > deadline) break;
    const batch: [string, Cached][] = [];
    await Promise.all(stale.slice(i, i + 4).map(async (code) => {
      try {
        const entry = await refresh(code, recompute ? undefined : cache.get(code), T, true);
        cache.set(code, entry);
        batch.push([code, entry]);
        data.fetched++;
      } catch (error) {
        if (isStopError(error)) stopped = true;
        console.error("[exp-watchlist-daily] " + code + " " + (error instanceof Error ? error.message : "failed"));
        data.failed++;
      }
    }));
    await saveCache(batch);
  }

  const updatedAt = new Date().toISOString();
  const inserts: any[] = [], replacements: any[] = [], recomputedOutcomes: any[] = [];
  for (const [id, rows] of todo) {
    const available = rows.filter(({ code }) => fresh(code));
    const missing = rows.filter(({ code }) => !fresh(code)).map(({ code }) => code);
    if (missing.length && !target.final || !available.length) { data.deferred++; continue; }
    const sourceDays = recompute ? marketDays.slice(-5) : [T];
    for (const sourceDay of sourceDays) {
      const candidates = available.map(({ code, name }) => {
        const adjusted = cache.get(code)!.adjusted.filter((bar) => bar.day <= sourceDay);
        return { code, name, analysis: adjusted.at(-1)?.day === sourceDay
          ? evaluateStock(adjusted, market.filter((bar) => bar.day <= sourceDay), { rawBars: cache.get(code)!.raw }) : null };
      });
      // A suspended stock keeps its last quote instead of blocking everyone else's forecast.
      const quotes = available.map(({ code, name }) => {
        const { raw, adjusted } = cache.get(code)!;
        return { code, name, ...quoteFromBars(raw!.filter((bar) => bar.day <= sourceDay),
          adjusted.filter((bar) => bar.day <= sourceDay)), updatedAt };
      });
      const picks = pickForecast(candidates);
      const entryIndex = marketDays.indexOf(sourceDay) + 1;
      const day = marketDays[entryIndex] ?? followingWeekday(sourceDay);
      const row = { user_id: id, source_day: sourceDay, picks: { ...picks, daily: {
        day, source: "Wind", marketDays: marketDays.slice(-12), benchmark, quotes,
        pool: poolKey(rows.map(({ code }) => code)), ...(missing.length ? { missing } : {})
      } } };
      (published.has(id) && sourceDay === T && !recompute ? replacements : inserts).push(row);
      if (recompute) for (const direction of ["up", "down"] as const) {
        const pick = picks[direction];
        const result = settle(pick, direction, pick ? cache.get(pick.code)?.raw : null,
          marketDays[entryIndex], marketDays[entryIndex + 1]);
        recomputedOutcomes.push({ user_id: id, source_day: sourceDay, direction, result });
      }
    }
  }
  const outcomes: any[] = [];
  for (const { row, direction, pick, entry, exit } of due) {
    const cached = cache.get(pick.code);
    if (!cached?.raw?.length || cached.checked < exit) continue;
    const result = settle(pick, direction, cached.raw, entry, exit);
    outcomes.push({ user_id: row.user_id, source_day: row.source_day, direction, result });
  }
  const results = [...outcomes, ...recomputedOutcomes];
  const uniqueResults = [...new Map(results.map((row) =>
    [[row.user_id, row.source_day, row.direction].join(":"), row])).values()];
  if (inserts.length || (recompute && uniqueResults.length)) {
    await db("rpc/exp_watchlist_publish", {}, {
      p_forecasts: inserts, p_outcomes: recompute ? uniqueResults : [], p_replace: recompute
    });
  }
  if (!recompute && uniqueResults.length) {
    await db("rpc/exp_watchlist_publish", {}, { p_forecasts: [], p_outcomes: uniqueResults, p_replace: true });
  }
  if (replacements.length) {
    await db("rpc/exp_watchlist_publish", {}, { p_forecasts: replacements, p_outcomes: [], p_replace: true });
  }
  let strength: any = null;
  if (!recompute && !stopped) {
    try {
      strength = await strengthStep(T, target.final, marketDays, cache, pool, [...history, ...inserts, ...replacements], deadline);
    } catch (error) {
      console.error("[exp-watchlist-daily] strength " + (error instanceof Error ? error.message : "failed"));
      strength = { state: "failed" };
    }
  }
  const unfinished = data.deferred || stale.some((code) => !fresh(code));
  return { ...data, state: stopped ? "wind-limited" : unfinished ? "partial" : "done",
    forecasts: inserts.length, replaced: replacements.length, settled: uniqueResults.length, strength };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
  const nonce = req.headers.get("x-watchlist-run") || "";
  if (!/^[0-9a-f-]{36}$/i.test(nonce)) return Response.json({ error: "unauthorized" }, { status: 401 });
  let claimed = false;
  try {
    const mode = await db("rpc/exp_watchlist_claim_run", {}, { p_nonce: nonce });
    if (mode !== "daily" && mode !== "probe") return Response.json({ error: "unauthorized" }, { status: 401 });
    claimed = true;
    const body = await req.json().catch(() => ({}));
    const result = await run(mode, mode === "daily" && body.recompute === true);
    await db("rpc/exp_watchlist_finish_run", {}, { p_nonce: nonce, p_result: result });
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    console.error("[exp-watchlist-daily]", message);
    if (claimed) await db("rpc/exp_watchlist_finish_run", {}, { p_nonce: nonce, p_result: {
      state: "failed", code: message === "WIND_CREDENTIALS_MISSING" ? "wind_credentials_missing"
        : isStopError(error) ? "wind_limited" : "calculation_failed",
      detail: message.slice(0, 200)
    } }).catch(() => null);
    return Response.json({ error: "calculation_failed" }, { status: 503 });
  }
});
