// 金价预测（2026-12-11 重做，先上 Exp）：只预测「会落在哪个范围」，不猜方向与目标价。纯计算，不调用 Wind。
//   为什么：2012–2026 样本外回测，利率、美元、避险、资金、趋势等 10 种做法都没赢过「金价不变」，
//   方向命中约 50%；而范围可以校准到说 8 成就真的约 8 成（各时期 75–85%）。详见项目文件 gold-forecast-research.md。
// 做法：起点 = 预测当天收盘价；范围 = 起点 × exp(±倍数 × 日波动 × √交易日数)。
//   日波动：近 250 个交易日收益的指数加权（λ=0.97）标准差，越近权重越大。
//   倍数：伦敦金近 5 年同天数涨跌 ÷ 当时波动的 50% / 80% 分位（2021-12 至 2026-12），建议一年重算一次。
// 4 周：每 28 天一期，从 ANCHOR 起算，一期一份；以 50% 核心区为主，80% 可能区作淡色外框（2026-12-11 改，原本只给可能区，约 ±10% 太宽）。
// 1 周：周一收盘到下周一，给 50% 核心区与 80% 可能区；一周只算一次，期间只对照偏移、不重算。
// 每一份都只用起点当天及之前的数据算，日线不变结果就不变，所以不必另存。
import { OZ_GRAMS, addDays, ols, premiumSeries, weekKey } from "./compute.js";

export const ANCHOR = "2026-11-30"; // 第一期起点（周一）
const PERIOD = 28;
const DAY = 86_400_000;
const LAMBDA = 0.97;
const NODES = {
  core: [[1, 0.60], [2, 0.65], [5, 0.67], [20, 0.68]],
  band: [[1, 1.23], [5, 1.28], [10, 1.34], [15, 1.43], [20, 1.44]]
};

const num = (value) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const round = (value, digits = 2) => (value == null || !Number.isFinite(value) ? null : Math.round(value * 10 ** digits) / 10 ** digits);
const time = (day) => Date.parse(`${day}T00:00:00Z`);
const clean = (series = []) => series.filter((item) => item?.d && num(item.c) > 0).map((item) => ({ d: item.d, c: Number(item.c) })).sort((a, b) => a.d.localeCompare(b.d));
const raw = (series = []) => series.filter((item) => item?.d && num(item.c) != null).map((item) => ({ d: item.d, c: Number(item.c) })).sort((a, b) => a.d.localeCompare(b.d));
const asOf = (rows, day) => {
  let found = null;
  for (const item of rows) { if (item.d > day) break; found = item; }
  return found;
};
/** (from, to] 之间的工作日数（周一至周五）。 */
export function weekdays(from, to) {
  let n = 0;
  for (let t = time(from) + DAY; t <= time(to); t += DAY) if (![0, 6].includes(new Date(t).getUTCDay())) n += 1;
  return n;
}
const weekdayList = (from, to) => {
  const out = [];
  for (let t = time(from) + DAY; t <= time(to); t += DAY) if (![0, 6].includes(new Date(t).getUTCDay())) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
export function multiple(level, k) {
  const nodes = NODES[level];
  if (k <= nodes[0][0]) return nodes[0][1];
  for (let i = 1; i < nodes.length; i += 1) {
    const [k0, v0] = nodes[i - 1];
    const [k1, v1] = nodes[i];
    if (k <= k1) return v0 + ((v1 - v0) * (k - k0)) / (k1 - k0);
  }
  return nodes.at(-1)[1];
}

/**
 * 金价主序列：现货黄金（伦敦金现）。COMEX 连续合约是换月调整过的，越早的价格离真实现货越远，不拿来当历史价。
 * 现货比 COMEX 旧时，用 COMEX 之后的涨跌幅接上；没有现货时才退回 COMEX。
 */
export function goldSeries(series = {}) {
  const spot = clean(series.spot);
  const comex = clean(series.comex);
  if (spot.length < 100) return { rows: comex, name: "COMEX 黄金" };
  const last = spot.at(-1);
  const base = asOf(comex, last.d);
  const tail = base ? comex.filter((item) => item.d > last.d).map((item) => ({ d: item.d, c: (last.c * item.c) / base.c })) : [];
  return { rows: [...spot, ...tail], name: "现货黄金" };
}

/** 截至某天的日波动（对数收益的指数加权标准差）。 */
export function dailyVol(rows, day) {
  const closes = rows.filter((item) => item.d <= day).slice(-251).map((item) => item.c);
  if (closes.length < 61) return null;
  let sum = 0;
  let weight = 0;
  for (let i = closes.length - 1, w = 1; i > 0; i -= 1, w *= LAMBDA) {
    sum += w * Math.log(closes[i] / closes[i - 1]) ** 2;
    weight += w;
  }
  return Math.sqrt(sum / weight);
}
function zone(price, vol, k, level) {
  const width = multiple(level, k) * vol * Math.sqrt(k);
  return { low: round(price * Math.exp(-width), 1), high: round(price * Math.exp(width), 1), pct: round((Math.exp(width) - 1) * 100, 1) };
}
const where = (price, range) => (price > range.high ? "above" : price < range.low ? "below" : "inside");

// ── 影响力：近两年「4 周涨跌 ~ 实际利率变化 + 美元变化」。只用来做情景与事后拆解，不参与预测 ──
export function drivers(series, rows) {
  const ry = raw(series.realYield);
  const dxy = clean(series.dxy);
  const weeks = new Map();
  for (const item of rows) weeks.set(weekKey(item.d), item);
  const points = [...weeks.values()].map((item) => {
    const a = asOf(ry, item.d);
    const b = asOf(dxy, item.d);
    return a && b && time(item.d) - time(a.d) <= 7 * DAY && time(item.d) - time(b.d) <= 7 * DAY ? { g: Math.log(item.c), r: a.c, u: Math.log(b.c) } : null;
  }).filter(Boolean).slice(-108);
  const xs = [];
  const ys = [];
  for (let i = 4; i < points.length; i += 1) {
    xs.push([1, points[i].r - points[i - 4].r, (points[i].u - points[i - 4].u) * 100]);
    ys.push((points[i].g - points[i - 4].g) * 100);
  }
  if (ys.length < 40) return null;
  const b = ols(xs, ys);
  if (!b) return null;
  // 方向不合常理（利率、美元上升反而推高金价）说明近期关系不成立，不给情景
  const perRate = b[1] < 0 ? b[1] : null; // 实际利率每 1 个百分点
  const perUsd = b[2] < 0 ? b[2] : null; // 美元每 1%
  const change = (from, to) => {
    const r0 = asOf(ry, from); const r1 = asOf(ry, to);
    const u0 = asOf(dxy, from); const u1 = asOf(dxy, to);
    if (!r0 || !r1 || !u0 || !u1) return null;
    return { rate: r1.c - r0.c, usd: Math.log(u1.c / u0.c) * 100 };
  };
  return { perRate, perUsd, change };
}
function scenarios(drive, price) {
  if (!drive || !price) return [];
  const make = (per, steps, label) => (per === null ? [] : steps.map((step) => {
    const pct = Math.exp((per * step) / 100) - 1;
    return { shock: label(step), pct: round(pct * 100, 1), price: round(price * (1 + pct), 0) };
  }));
  return [
    { key: "dxy", name: "美元指数", items: make(drive.perUsd, [-2, -1, 1, 2], (v) => `${v > 0 ? "+" : ""}${v}%`) },
    { key: "realYield", name: "实际利率", items: make(drive.perRate, [-0.5, -0.25, 0.25, 0.5], (v) => `${v > 0 ? "+" : ""}${v} 个百分点`) }
  ].filter((item) => item.items.length);
}

function buildWeek(rows, monday, last) {
  const on = rows.find((item) => item.d === monday) || rows.find((item) => item.d === addDays(monday, 1)) || asOf(rows, monday);
  if (!on) return null;
  const targetDate = addDays(monday, 7);
  const vol = dailyVol(rows, on.d);
  if (!vol) return null;
  const days = weekdayList(on.d, targetDate);
  const k = Math.max(1, days.length);
  const core = zone(on.c, vol, k, "core");
  const band = zone(on.c, vol, k, "band");
  const matured = last.d >= targetDate;
  const actual = matured ? asOf(rows, targetDate) : last;
  const item = {
    id: monday, startDate: on.d, targetDate, startPrice: round(on.c, 1), core, band, matured,
    actual: round(actual.c, 1), actualDate: actual.d,
    // 偏移：实际价（到期的取目标日收盘）相对预测中线，中线即起点价
    offsetPct: round((actual.c / on.c - 1) * 100, 1),
    inCore: where(actual.c, core) === "inside", inBand: where(actual.c, band) === "inside"
  };
  item.fan = [{ d: on.d, low: item.startPrice, high: item.startPrice, coreLow: item.startPrice, coreHigh: item.startPrice },
    ...days.map((d, i) => { const b = zone(on.c, vol, i + 1, "band"); const c = zone(on.c, vol, i + 1, "core"); return { d, low: b.low, high: b.high, coreLow: c.low, coreHigh: c.high }; })];
  if (!matured) item.daysLeft = weekdays(last.d, targetDate);
  return item;
}

function buildPeriod(rows, startKey, last) {
  const on = asOf(rows, startKey);
  if (!on) return null;
  const vol = dailyVol(rows, on.d);
  if (!vol) return null;
  const targetDate = addDays(startKey, PERIOD);
  const days = weekdayList(startKey, targetDate);
  const band = zone(on.c, vol, days.length, "band");
  const core = zone(on.c, vol, days.length, "core");
  // low / high / pct 仍是可能区（旧字段，卡片与 MCP 沿用）；core 是核心区
  return { startDate: on.d, targetDate, startPrice: round(on.c, 1), ...band, band, core, vol, days };
}

export function buildOutlook(series = {}) {
  const { rows, name } = goldSeries(series);
  const last = rows.at(-1);
  if (!last || rows.length < 100 || last.d < ANCHOR) return null;
  const index = Math.floor((time(last.d) - time(ANCHOR)) / (PERIOD * DAY));
  const startKey = addDays(ANCHOR, index * PERIOD);
  const period = buildPeriod(rows, startKey, last);
  if (!period) return null;
  const { vol, days, ...month } = period;
  month.fan = [{ d: month.startDate, low: month.startPrice, high: month.startPrice, coreLow: month.startPrice, coreHigh: month.startPrice },
    ...days.map((d, i) => { const b = zone(period.startPrice, vol, i + 1, "band"); const c = zone(period.startPrice, vol, i + 1, "core"); return { d, low: b.low, high: b.high, coreLow: c.low, coreHigh: c.high }; })];
  const elapsed = weekdays(startKey, last.d);
  const today = elapsed > 0 ? zone(month.startPrice, vol, elapsed, "band") : null;
  const todayCore = elapsed > 0 ? zone(month.startPrice, vol, elapsed, "core") : null;
  month.today = today;
  month.todayCore = todayCore;
  month.status = today ? where(last.c, today) : "inside"; // 相对走到今天的可能区
  month.inCore = todayCore ? where(last.c, todayCore) === "inside" : true; // 相对走到今天的核心区
  month.daysElapsed = Math.max(0, Math.round((time(last.d) - time(startKey)) / DAY));
  month.daysLeft = Math.max(0, PERIOD - month.daysElapsed);

  const drive = drivers(series, rows);
  const changed = drive?.change(month.startDate, last.d);
  const move = Math.log(last.c / month.startPrice) * 100;
  const explained = changed && drive.perRate !== null && drive.perUsd !== null ? drive.perRate * changed.rate + drive.perUsd * changed.usd : null;
  month.movePct = round((last.c / month.startPrice - 1) * 100, 1); // 也就是 4 周预测的偏移
  month.path = rows.filter((row) => row.d >= month.startDate).map((row) => ({ d: row.d, c: round(row.c, 1) }));
  month.explainedPct = round(explained, 1);
  month.otherPct = explained === null ? null : round(move - explained, 1);

  const weeks = [];
  const record = { weeks: 0, inCore: 0, inBand: 0 };
  for (let monday = ANCHOR; monday <= last.d; monday = addDays(monday, 7)) {
    const item = buildWeek(rows, monday, last);
    if (!item) continue;
    if (item.matured) { record.weeks += 1; record.inCore += item.inCore ? 1 : 0; record.inBand += item.inBand ? 1 : 0; }
    if (monday >= startKey) weeks.push(item);
  }
  const history = [];
  for (let i = 0; i < index; i += 1) {
    const past = buildPeriod(rows, addDays(ANCHOR, i * PERIOD), last);
    const actual = past && asOf(rows, past.targetDate);
    if (actual) history.push({ startDate: past.startDate, targetDate: past.targetDate, startPrice: past.startPrice, low: past.low, high: past.high, core: past.core, actual: round(actual.c, 1), inBand: where(actual.c, past) === "inside", inCore: where(actual.c, past.core) === "inside" });
  }
  return {
    priceName: name, day: last.d, price: round(last.c, 1), month,
    week: weeks.find((item) => !item.matured) || null, weeks, record,
    history: history.reverse().slice(0, 12), scenarios: scenarios(drive, last.c),
    daily: rows.slice(-70).map((item) => ({ d: item.d, c: round(item.c, 1) }))
  };
}

/** 把新预测并进每日快照：替换旧的合理价、方向概率与敏感度情景，并用现货价重算内外价差。 */
export function applyOutlook(snapshot, bars) {
  const series = bars?.series;
  if (!snapshot || !series) return snapshot;
  const { model, forecast, history, liveHitRate, liveSamples, weekly, fairSeries, sensitivity, factors, ...rest } = snapshot;
  const { rows, name } = goldSeries(series);
  const last = rows.at(-1);
  const prev = rows.at(-2);
  const outlook = buildOutlook(series);
  const drive = drivers(series, rows);
  const price = { ...rest.price, gold: last ? { name, day: last.d, price: round(last.c, 1), chg: prev ? round((last.c / prev.c - 1) * 100, 2) : null } : rest.price?.comex || null };
  const night = rest.price?.au9999?.session === "night" ? rest.price.au9999 : null;
  const premium = premiumSeries({ ...series, comex: rows }, 60, night);
  const scenario = Object.fromEntries((outlook?.scenarios || []).map((item) => [item.key, item.items]));
  const kept = (sensitivity?.factors || []).filter((item) => item.key !== "brent").map((item) => ({ ...item, scenarios: scenario[item.key] || [] }));
  const per = { realYield: drive?.perRate ?? null, dxy: drive?.perUsd ?? null };
  return {
    ...rest, price, outlook,
    premium: premium.length ? premium : rest.premium,
    factors: (factors || []).filter((item) => item.key !== "brent").map((item) => (item.key in per
      ? { ...item, direction: per[item.key] === null ? "参考" : "反向", impact4w: per[item.key] === null || item.change4w == null ? null : round(per[item.key] * item.change4w, 1) }
      : item)),
    sensitivity: kept.length ? { factors: kept, defaultKey: kept.reduce((a, b) => (Math.abs(b.recent?.r || 0) > Math.abs(a.recent?.r || 0) ? b : a)).key } : null
  };
}

/** 市场页卡片与 MCP 用的摘要。 */
export function summarizeGold(snapshot) {
  const o = snapshot?.outlook;
  const pick = (item) => (item ? { startDate: item.startDate, startPrice: item.startPrice, targetDate: item.targetDate, core: item.core, band: item.band, daysLeft: item.daysLeft, offsetPct: item.offsetPct, inCore: item.inCore, inBand: item.inBand } : null);
  return {
    meta: snapshot?.meta,
    price: { gold: snapshot?.price?.gold || null, comex: snapshot?.price?.comex || null, au9999: snapshot?.price?.au9999 || null },
    month: o ? (({ startDate, startPrice, targetDate, low, high, core, status, inCore, daysLeft, movePct, explainedPct, otherPct }) => ({ startDate, startPrice, targetDate, low, high, core, status, inCore, daysLeft, movePct, explainedPct, otherPct }))(o.month) : null,
    week: pick(o?.week),
    record: o?.record || null,
    scenarios: o?.scenarios || [],
    premium: snapshot?.premium?.at(-1) || null
  };
}
export { OZ_GRAMS };
