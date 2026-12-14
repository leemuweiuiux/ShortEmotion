// 主动ETF持仓：调仓信号（2026-12-14）。页面不展示这里的门槛。
// 思路：清单只有股数，股数变化 × 上一交易日收盘价 ÷ 每份申赎单位净值 = 这次交易占基金资产的百分点（交易权重），
// 不受股价漂移影响；股数与股价反向、幅度相当的变动视为「维持比例」的再平衡，不算加减仓。
// 「基金经理在买什么」：今日 / 近5日 / 近20日，每只股票有几只基金在买（卖）、买了几天、最长连续几天，疑似建仓标签。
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
const STARTED_REL = 0.05; // 相对大盘涨幅
const MIN_TRADE_PP = 0.01;
export const STYLES = ["红利", "价值", "均衡", "成长"];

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
export function recentActions(history, funds, prices, window = WINDOW) {
  const ctx = { prices, days: calendar(prices) };
  const dates = Object.keys(history.days).sort();
  const byDay = {};
  for (const fund of funds) {
    const own = dates.filter((d) => history.days[d]?.[fund.code]);
    for (let i = own.length - 1; i >= Math.max(1, own.length - window); i -= 1) {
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

/** 第一轮（只用股数）：需要价格的候选股——各区间买入 / 卖出清单里的股票，多基金的优先 */
export function candidates(history, funds, limit = 40) {
  const dates = Object.keys(history.days).sort();
  const { periods } = breadth({ history, funds, prices: {}, names: {}, latest: dates.at(-1) });
  const score = new Map();
  for (const p of Object.values(periods)) for (const r of [...p.up, ...p.down]) score.set(r.code, Math.max(score.get(r.code) || 0, r.subjective * 10 + r.days));
  return [...score].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([code]) => code);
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

// ── 基金经理在买什么：今日 / 近5日 / 近20日，按「几只基金在买」排序 ──
export const BREADTH_PERIODS = [
  { key: "d1", label: "今日", window: 1 },
  { key: "d5", label: "近5日", window: 5 },
  { key: "d20", label: "近20日", window: 20 }
];
const BIG_SHARES = 0.2;
const BIG_TRADE = 0.2;

/** 一只基金在窗口内对每只股票的买卖汇总 */
function fundWindow(days) {
  const out = new Map();
  // days：最新在前
  days.forEach(({ list }, idx) => {
    for (const a of list) {
      if (!out.has(a.code)) out.set(a.code, { buyDays: 0, sellDays: 0, streak: 0, best: 0, run: 0, lastIdx: -1, trade: 0, priced: true, built: false, exited: false, firstBuy: null, firstSell: null, day: [] });
    }
  });
  for (const [code, s] of out) {
    let run = 0, bestBuy = 0, bestSell = 0, runSell = 0;
    // 由旧到新数连续
    for (let idx = days.length - 1; idx >= 0; idx -= 1) {
      const a = days[idx].list.find((x) => x.code === code);
      const buy = a && isAdd(a), sell = a && isCut(a);
      if (buy) { s.buyDays += 1; run += 1; bestBuy = Math.max(bestBuy, run); s.firstBuy ??= days[idx].day; if (a.kind === "new") s.built = true; } else run = 0;
      if (sell) { s.sellDays += 1; runSell += 1; bestSell = Math.max(bestSell, runSell); s.firstSell ??= days[idx].day; if (a.kind === "exit") s.exited = true; } else runSell = 0;
      if (buy || sell) { if (a.tradePP === null) s.priced = false; else s.trade += a.tradePP; }
    }
    s.best = bestBuy; s.bestSell = bestSell;
  }
  return out;
}

export function breadth({ history, funds, prices, names, latest, industries = {} }) {
  const days = calendar(prices);
  const nowDay = prevDay(days, latest);
  const isQuant = (code) => (funds.find((f) => f.code === code) || {}).method === "量化";
  const holdsNow = (code, stock) => Boolean(history.days[latest]?.[code]?.rows?.[stock]);
  const rel = (stock, startDay) => {
    const base = prevDay(days, startDay);
    const c0 = closeOf(prices, stock, base), c1 = closeOf(prices, stock, nowDay);
    const b0 = closeOf(prices, BENCH, base), b1 = closeOf(prices, BENCH, nowDay);
    return c0 && c1 && b0 && b1 ? Number(((c1 / c0 - 1) - (b1 / b0 - 1)).toFixed(4)) : null;
  };
  const dates = Object.keys(history.days).sort();
  const result = {};
  for (const period of BREADTH_PERIODS) {
    const recent = recentActions(history, funds, prices, period.window);
    const perStock = new Map();
    for (const fund of funds) {
      const own = dates.filter((d) => history.days[d]?.[fund.code]);
      const startIdx = Math.max(0, own.length - 1 - period.window);
      const start = history.days[own[startIdx]]?.[fund.code];
      const end = history.days[latest]?.[fund.code];
      for (const [code, s] of fundWindow(recent[fund.code] || [])) {
        const a = start?.rows?.[code] || 0, b = end?.rows?.[code] || 0;
        const net = a && b ? norm(b, end.unit) / norm(a, start.unit) - 1 : !a && b ? 1 : a && !b ? -1 : 0;
        const side = s.buyDays > 0 && net > MIN_PCT / 2 ? "up" : s.sellDays > 0 && net < -MIN_PCT / 2 ? "down" : null;
        if (!side) continue;
        if (!perStock.has(code)) perStock.set(code, { up: [], down: [] });
        perStock.get(code)[side].push({ fund: fund.code, ...s, net, quant: isQuant(fund.code) });
      }
    }
    const rows = { up: [], down: [] };
    for (const [code, sides] of perStock) {
      for (const dir of ["up", "down"]) {
        const movers = sides[dir];
        const subj = movers.filter((m) => !m.quant);
        if (!subj.length) continue;
        const other = sides[dir === "up" ? "down" : "up"].filter((m) => !m.quant);
        const dayCount = (m) => (dir === "up" ? m.buyDays : m.sellDays);
        const priced = subj.every((m) => m.priced);
        const size = priced ? Number((subj.reduce((t, m) => t + m.trade, 0) / subj.length).toFixed(2)) : null;
        const shares = Number((subj.reduce((t, m) => t + m.net, 0) / subj.length).toFixed(4));
        const built = dir === "up" && subj.some((m) => m.built && !(history.days[dates[Math.max(0, dates.length - 1 - period.window)]]?.[m.fund]?.rows?.[code]));
        const exited = dir === "down" && subj.some((m) => m.exited && !holdsNow(m.fund, code));
        // 单只基金：幅度够大才列
        if (subj.length === 1 && !(built || exited || Math.abs(shares) >= BIG_SHARES || (size !== null && Math.abs(size) >= BIG_TRADE))) continue;
        const start = subj.map((m) => (dir === "up" ? m.firstBuy : m.firstSell)).filter(Boolean).sort()[0];
        const r = rel(code, start);
        const minDays = period.window >= 20 ? 3 : 2;
        // 疑似建仓：两只以上主观基金、多天分批买入（平均每只近5日 ≥2 天、近20日 ≥3 天），期间没有主观基金在卖
        const building = dir === "up" && period.window >= 5 && subj.length >= 2 && !other.length && subj.reduce((t, m) => t + m.buyDays, 0) >= minDays * subj.length;
        rows[dir].push({
          code, name: names[code] || code, industry: industries[code] || null,
          funds: movers.map((m) => m.fund), subjective: subj.length,
          opposite: other.map((m) => m.fund),
          days: subj.reduce((t, m) => t + dayCount(m), 0),
          streak: Math.max(...subj.map((m) => (dir === "up" ? m.best : m.bestSell))),
          size, shares, built, exited, building,
          started: building && r !== null ? r >= STARTED_REL : null,
          rel: r, since: start || null
        });
      }
    }
    const order = (a, b) => b.subjective - a.subjective || b.days - a.days || b.streak - a.streak ||
      Math.abs(b.size ?? 0) - Math.abs(a.size ?? 0) || Math.abs(b.shares) - Math.abs(a.shares);
    result[period.key] = {
      key: period.key, label: period.label,
      from: dates[Math.max(0, dates.length - 1 - period.window)], to: latest, short: dates.length - 1 < period.window,
      up: rows.up.sort(order).slice(0, 15), down: rows.down.sort(order).slice(0, 15),
      counts: { up: rows.up.length, down: rows.down.length, multiUp: rows.up.filter((r) => r.subjective >= 2).length, building: rows.up.filter((r) => r.building).length }
    };
  }
  return { periods: result, priceDay: nowDay };
}

/** 信号记录与事后表现：疑似建仓、多只基金买入、多只基金卖出（以近5日、近20日为准）入列；T+5 / T+20 相对中证800 结算 */
export const TRACK_GROUPS = ["build", "buy", "sell"];
export function trackItems(periods) {
  const items = new Map();
  for (const key of ["d5", "d20"]) {
    const p = periods[key];
    if (!p) continue;
    for (const r of p.up) {
      if (r.building) items.set(`${r.code}|build`, { code: r.code, name: r.name, group: "build" });
      else if (r.subjective >= 2) items.set(`${r.code}|buy`, { code: r.code, name: r.name, group: "buy" });
    }
    for (const r of p.down) if (r.subjective >= 2) items.set(`${r.code}|sell`, { code: r.code, name: r.name, group: "sell" });
  }
  return [...items.values()];
}
export function updateTracking(log, items, { prices, latest, priceDay }) {
  const days = calendar(prices);
  const list = (Array.isArray(log) ? log : []).filter((s) => TRACK_GROUPS.includes(s.group));
  const recentKey = new Set(list.filter((s) => days.indexOf(s.base) >= days.length - 6 || !days.includes(s.base)).map((s) => `${s.code}|${s.group}`));
  for (const item of items) {
    const id = `${latest}|${item.code}|${item.group}`;
    if (list.some((s) => s.id === id) || recentKey.has(`${item.code}|${item.group}`)) continue;
    const close = closeOf(prices, item.code, priceDay);
    const bench = closeOf(prices, BENCH, priceDay);
    if (!close || !bench) continue;
    list.push({ id, date: latest, code: item.code, name: item.name, group: item.group, base: priceDay, close, bench, t5: null, t20: null });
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
      s[field] = { day, excess, hit: s.group === "sell" ? excess < 0 : excess > 0 };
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
  return TRACK_GROUPS.map((group) => {
    const items = (log || []).filter((s) => s.group === group);
    const stat = (field) => {
      const done = items.filter((s) => s[field]);
      if (!done.length) return { n: 0, hit: null, avg: null };
      return { n: done.length, hit: Number((done.filter((s) => s[field].hit).length / done.length).toFixed(2)), avg: Number((done.reduce((t, s) => t + s[field].excess, 0) / done.length).toFixed(4)) };
    };
    return { group, logged: items.length, t5: stat("t5"), t20: stat("t20") };
  });
}
