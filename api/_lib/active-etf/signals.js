// 主动ETF持仓：调仓信号（2026-12-14）。页面不展示这里的门槛。
// 思路：清单只有股数，股数变化 × 上一交易日收盘价 ÷ 每份申赎单位净值 = 这次交易占基金资产的百分点（交易权重），
// 不受股价漂移影响；股数与股价反向、幅度相当的变动视为「维持比例」的再平衡，不算加减仓。
// 分组：持续加仓（股价未启动 / 已启动）、单日大幅加仓、持续减仓；每只股票标出参与基金的风格与信号类型。
// 风格对照（2026-12-14 按名称与业绩基准初定，待核对招募说明书）。未列出的新基金按名称推断。
const FUNDS = {
  "158900": { style: "均衡", method: "主观" },
  "158901": { style: "价值", method: "量化" },
  "158902": { style: "红利", method: "主观" },
  "158903": { style: "价值", method: "主观" },
  "158905": { style: "红利", method: "主观" },
  "158906": { style: "均衡", method: "主观" },
  "158907": { style: "均衡", method: "主观" },
  "158908": { style: "均衡", method: "量化" },
  "158909": { style: "均衡", method: "主观" }
};

export const BENCH = "000906.SH"; // 中证800，多数主动 ETF 的业绩基准
const WINDOW = 5; // 看最近 5 次调仓（5 个交易日）
const MIN_PCT = 0.02;
const MAINTAIN_TOL = 0.01;
const BIG_PP = 0.3; // 单日交易权重（百分点）
const BIG_SHARE_PCT = 0.3; // 没有价格时的退路
const STARTED_REL = 0.05; // 相对大盘涨幅
const MIN_TRADE_PP = 0.01;
export const STYLES = ["红利", "价值", "均衡", "成长"];
export const GROUPS = ["accumulating", "running", "single", "trimming"];

export function fundProfile(code, name = "") {
  const known = FUNDS[code];
  if (known) return { style: known.style, method: known.method };
  const style = STYLES.find((s) => name.includes(s)) || (/景气|成长/.test(name) ? "成长" : "均衡");
  return { style, method: /量化/.test(name) ? "量化" : "主观" };
}

const norm = (shares, unit) => (unit > 0 ? shares / unit : shares);

/** 交易日历：中证800 有收盘价的日子 */
export function calendar(prices) {
  return Object.keys(prices?.[BENCH] || {}).sort();
}
function prevDay(days, day) {
  let lo = 0, hi = days.length - 1, ans = null;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (days[mid] < day) { ans = days[mid]; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}
const closeOf = (prices, code, day) => (day && prices?.[code]?.[day]) || null;

/** 一只基金在 from → to 两份清单之间的逐股动作（含交易权重、是否维持比例）。 */
function actions(from, to, fromDay, toDay, ctx) {
  const out = [];
  const codes = new Set([...Object.keys(from.rows), ...Object.keys(to.rows)]);
  const pa = prevDay(ctx.days, fromDay);
  const pb = prevDay(ctx.days, toDay);
  for (const code of codes) {
    const a = from.rows[code] || 0;
    const b = to.rows[code] || 0;
    const scaledA = a * (to.unit / (from.unit || to.unit)); // 换算到今天的申赎单位
    const delta = b - scaledA;
    let kind = null, sharePct = null;
    if (!a && b) kind = "new";
    else if (a && !b) kind = "exit";
    else if (a && b) {
      sharePct = norm(b, to.unit) / norm(a, from.unit) - 1;
      if (Math.abs(sharePct) >= MIN_PCT && Math.abs(delta) >= 99.5) kind = sharePct > 0 ? "add" : "cut";
    }
    if (!kind) continue;
    const px = closeOf(ctx.prices, code, pb);
    const tradePP = px && to.nav ? (delta * px / to.nav) * 100 : null;
    const p0 = closeOf(ctx.prices, code, pa);
    const priceRet = px && p0 ? px / p0 - 1 : null;
    const maintain = sharePct !== null && priceRet !== null && Math.sign(sharePct) === -Math.sign(priceRet) &&
      Math.abs((1 + sharePct) * (1 + priceRet) - 1) <= MAINTAIN_TOL;
    if (tradePP !== null && Math.abs(tradePP) < MIN_TRADE_PP && (kind === "add" || kind === "cut")) continue;
    out.push({ code, kind, sharePct, tradePP, maintain, day: toDay });
  }
  return out;
}

// 同一天两只以上基金按同一比例（≥9%）变动：送转、拆股，剔除
function dropCorporate(byFund) {
  const seen = new Map();
  for (const list of Object.values(byFund)) for (const a of list) if (a.sharePct !== null) {
    if (!seen.has(a.code)) seen.set(a.code, []);
    seen.get(a.code).push(a.sharePct);
  }
  const drop = new Set([...seen].filter(([, l]) => l.length >= 2 && Math.abs(l[0]) >= 0.09 && l.every((v) => Math.abs(v - l[0]) <= 0.005)).map(([c]) => c));
  if (!drop.size) return byFund;
  return Object.fromEntries(Object.entries(byFund).map(([f, l]) => [f, l.filter((a) => !drop.has(a.code))]));
}

/** 每只基金最近 WINDOW 次调仓：[{ day, list: 动作[] }]，最新在前 */
export function recentActions(history, funds, prices) {
  const ctx = { prices, days: calendar(prices) };
  const dates = Object.keys(history.days).sort();
  const byDay = {};
  for (const fund of funds) {
    const own = dates.filter((d) => history.days[d]?.[fund.code]);
    for (let i = own.length - 1; i >= Math.max(1, own.length - WINDOW); i -= 1) {
      const day = own[i];
      byDay[day] ||= {};
      byDay[day][fund.code] = actions(history.days[own[i - 1]][fund.code], history.days[day][fund.code], own[i - 1], day, ctx);
    }
  }
  const result = Object.fromEntries(funds.map((f) => [f.code, []]));
  for (const day of Object.keys(byDay).sort().reverse()) {
    const clean = dropCorporate(byDay[day]);
    for (const [fund, list] of Object.entries(clean)) result[fund].push({ day, list });
  }
  return result;
}

const isAdd = (a) => (a.kind === "add" || a.kind === "new") && !a.maintain;
const isCut = (a) => (a.kind === "cut" || a.kind === "exit") && !a.maintain;

/** 每只基金对每只股票的窗口汇总 */
function perFundStock(recent) {
  const out = new Map(); // code -> [{fund, ...}]
  for (const [fund, days] of Object.entries(recent)) {
    const stats = new Map();
    days.forEach(({ day, list }, idx) => {
      for (const a of list) {
        if (!stats.has(a.code)) stats.set(a.code, { fund, adds: 0, cuts: 0, lastAdd: null, lastCut: null, firstAddDay: null, firstCutDay: null, today: null, sum: 0, priced: true, maxAbs: 0, todayAbs: 0, kinds: [] });
        const s = stats.get(a.code);
        if (isAdd(a)) { s.adds += 1; s.lastAdd ??= idx; s.firstAddDay = day; }
        if (isCut(a)) { s.cuts += 1; s.lastCut ??= idx; s.firstCutDay = day; }
        if (!isAdd(a) && !isCut(a)) continue;
        if (a.tradePP === null) s.priced = false; else s.sum += a.tradePP;
        const size = a.tradePP ?? null;
        if (size !== null) s.maxAbs = Math.max(s.maxAbs, Math.abs(size));
        if (idx === 0) { s.today = a; if (size !== null) s.todayAbs = Math.abs(size); }
        s.kinds.push(a.kind);
      }
    });
    for (const [code, s] of stats) {
      if (!out.has(code)) out.set(code, []);
      out.get(code).push(s);
    }
  }
  return out;
}

const persistentAdd = (s) => s.adds >= 2 && s.cuts === 0 && s.lastAdd <= 1;
const persistentCut = (s) => s.cuts >= 2 && s.adds === 0 && s.lastCut <= 1;
const bigSingle = (s) => s.adds === 1 && s.cuts === 0 && s.lastAdd === 0 && s.today &&
  (s.today.tradePP !== null ? s.today.tradePP >= BIG_PP : (s.today.kind === "new" || s.today.sharePct >= BIG_SHARE_PCT));

/** 第一轮（只用股数）：需要价格的候选股，按重要性排序 */
export function candidates(history, funds, limit = 40) {
  const recent = recentActions(history, funds, {});
  const rows = [];
  for (const [code, list] of perFundStock(recent)) {
    const hit = list.filter((s) => persistentAdd(s) || persistentCut(s) || bigSingle(s));
    if (!hit.length) continue;
    const subjective = hit.filter((s) => fundProfile(s.fund).method !== "量化").length;
    rows.push({ code, score: subjective * 10 + hit.length * 3 + Math.max(...hit.map((s) => s.adds + s.cuts)) });
  }
  return rows.sort((a, b) => b.score - a.score).slice(0, limit).map((r) => r.code);
}

function typeOf(movers, opposers, info) {
  const subj = movers.filter((s) => info(s.fund).method !== "量化");
  if (!subj.length) return "量化";
  const styles = new Set(subj.map((s) => info(s.fund).style));
  const against = opposers.filter((s) => info(s.fund).method !== "量化" && !styles.has(info(s.fund).style));
  if (against.length) return "分歧";
  if (styles.size >= 2) return "跨风格";
  return [...styles][0];
}

/** 第二轮：完整信号 */
export function buildSignals({ history, funds, prices, names, latest }) {
  const recent = recentActions(history, funds, prices);
  const days = calendar(prices);
  const info = (code) => funds.find((f) => f.code === code) || fundProfile(code);
  const nowDay = prevDay(days, latest);
  const rel = (code, startDay) => {
    const base = prevDay(days, startDay);
    const c0 = closeOf(prices, code, base), c1 = closeOf(prices, code, nowDay);
    const b0 = closeOf(prices, BENCH, base), b1 = closeOf(prices, BENCH, nowDay);
    if (!c0 || !c1 || !b0 || !b1) return null;
    return Number(((c1 / c0 - 1) - (b1 / b0 - 1)).toFixed(4));
  };
  const groups = { accumulating: [], running: [], single: [], trimming: [] };
  for (const [code, list] of perFundStock(recent)) {
    const adders = list.filter(persistentAdd);
    const cutters = list.filter(persistentCut);
    const anyCut = list.filter((s) => s.cuts > 0);
    const anyAdd = list.filter((s) => s.adds > 0);
    let group = null, movers = [], opposers = [];
    if (adders.length && adders.length >= cutters.length) { movers = adders; opposers = anyCut; group = "accumulating"; }
    else if (cutters.length) { movers = cutters; opposers = anyAdd; group = "trimming"; }
    else {
      const singles = list.filter(bigSingle);
      if (singles.length) { movers = singles; opposers = anyCut; group = "single"; }
    }
    if (!group) continue;
    const start = movers.map((s) => (group === "trimming" ? s.firstCutDay : s.firstAddDay)).filter(Boolean).sort()[0];
    const r = group === "trimming" ? rel(code, start) : rel(code, start);
    if (group === "accumulating" && r !== null && r >= STARTED_REL) group = "running";
    const priced = movers.every((s) => s.priced);
    const avg = (k) => (priced ? Number((movers.reduce((t, s) => t + (k === "today" ? (s.today?.tradePP ?? 0) : s.sum), 0) / movers.length).toFixed(2)) : null);
    const lead = [...movers].sort((a, b) => b.maxAbs - a.maxAbs)[0];
    groups[group].push({
      code, name: names[code] || code, group,
      type: typeOf(movers, opposers, info),
      funds: movers.map((s) => s.fund),
      days: Math.max(...movers.map((s) => (group === "trimming" ? s.cuts : s.adds))),
      today: avg("today"), week: avg("week"),
      peakToday: Boolean(lead && lead.todayAbs > 0 && lead.todayAbs >= lead.maxAbs - 1e-9 && lead.adds + lead.cuts > 1),
      newPosition: movers.some((s) => s.today?.kind === "new"),
      rel: r, since: start || null,
      subjective: movers.filter((s) => info(s.fund).method !== "量化").length
    });
  }
  const order = (a, b) => b.subjective - a.subjective || b.funds.length - a.funds.length || Math.abs(b.week ?? 0) - Math.abs(a.week ?? 0) || b.days - a.days;
  for (const key of GROUPS) groups[key] = groups[key].sort(order).slice(0, 30);
  return { groups, recent, priceDay: nowDay };
}

/** 风格动向：近 5 日各风格在加、减哪些行业（量化单列） */
export function styleFlows(recent, funds, industries) {
  const score = {}; // key -> industry -> net
  let known = 0, total = 0;
  for (const fund of funds) {
    const key = fund.method === "量化" ? "量化" : fund.style;
    for (const { list } of recent[fund.code] || []) for (const a of list) {
      const dir = isAdd(a) ? 1 : isCut(a) ? -1 : 0;
      if (!dir) continue;
      total += 1;
      const ind = industries[a.code];
      if (!ind) continue;
      known += 1;
      score[key] ||= {};
      score[key][ind] = (score[key][ind] || 0) + dir;
    }
  }
  const keys = [...STYLES, "量化"].filter((k) => score[k]);
  const size = (key) => funds.filter((f) => (f.method === "量化" ? "量化" : f.style) === key).length;
  const bar = (key) => (size(key) <= 2 ? 1 : 2); // 只有一两只基金的风格，净动作 1 次就算
  const rows = keys.map((key) => {
    const entries = Object.entries(score[key]);
    const up = entries.filter(([, v]) => v >= bar(key)).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n]) => n);
    const down = entries.filter(([, v]) => v <= -bar(key)).sort((a, b) => a[1] - b[1]).slice(0, 3).map(([n]) => n);
    return { key, funds: size(key), up, down };
  });
  const subj = rows.filter((r) => r.key !== "量化");
  const count = (side, ind) => subj.filter((r) => (score[r.key][ind] || 0) * side >= bar(r.key)).length;
  const inds = [...new Set(subj.flatMap((r) => Object.keys(score[r.key])))];
  return {
    rows,
    commonUp: inds.filter((i) => count(1, i) >= 2),
    commonDown: inds.filter((i) => count(-1, i) >= 2),
    split: inds.filter((i) => count(1, i) >= 1 && count(-1, i) >= 1),
    coverage: total ? Number((known / total).toFixed(2)) : 1
  };
}

/** 信号记录与事后表现：新信号入列；到 T+5 / T+20 时按相对中证800 的超额收益结算 */
export function updateTracking(log, groups, { prices, latest, priceDay }) {
  // 只记重点清单里的信号（与页面一致）
  groups = Object.fromEntries(GROUPS.map((key) => [key, (groups[key] || []).filter((item) => item.focus)]));
  const days = calendar(prices);
  const list = Array.isArray(log) ? [...log] : [];
  const recentKey = new Set(list.filter((s) => days.indexOf(s.base) >= days.length - 6 || !days.includes(s.base)).map((s) => `${s.code}|${s.group}`));
  for (const key of GROUPS) for (const item of groups[key]) {
    const id = `${latest}|${item.code}|${key}`;
    if (list.some((s) => s.id === id) || recentKey.has(`${item.code}|${key}`)) continue;
    const close = closeOf(prices, item.code, priceDay);
    const bench = closeOf(prices, BENCH, priceDay);
    if (!close || !bench) continue;
    list.push({ id, date: latest, code: item.code, name: item.name, group: key, type: item.type, base: priceDay, close, bench, t5: null, t20: null });
  }
  for (const s of list) {
    const i = days.indexOf(s.base);
    if (i < 0) continue;
    for (const [field, n] of [["t5", 5], ["t20", 20]]) {
      if (s[field] || i + n >= days.length) continue;
      const day = days[i + n];
      const c = closeOf(prices, s.code, day), b = closeOf(prices, BENCH, day);
      if (!c || !b) continue;
      const excess = Number(((c / s.close - 1) - (b / s.bench - 1)).toFixed(4));
      s[field] = { day, excess, hit: s.group === "trimming" ? excess < 0 : excess > 0 };
    }
  }
  return list.slice(-2000);
}

/** 需要结算、但还没价格的股票（交给抓取脚本补） */
export function pendingTrackingCodes(log, prices) {
  const days = calendar(prices);
  const out = new Set();
  for (const s of log || []) {
    const i = days.indexOf(s.base);
    for (const [field, n] of [["t5", 5], ["t20", 20]]) if (!s[field] && i >= 0 && i + n < days.length) out.add(s.code);
  }
  return [...out];
}

export function trackingStats(log) {
  return GROUPS.map((group) => {
    const items = (log || []).filter((s) => s.group === group);
    const stat = (field) => {
      const done = items.filter((s) => s[field]);
      if (!done.length) return { n: 0, hit: null, avg: null };
      return { n: done.length, hit: Number((done.filter((s) => s[field].hit).length / done.length).toFixed(2)), avg: Number((done.reduce((t, s) => t + s[field].excess, 0) / done.length).toFixed(4)) };
    };
    return { group, logged: items.length, t5: stat("t5"), t20: stat("t20") };
  });
}
