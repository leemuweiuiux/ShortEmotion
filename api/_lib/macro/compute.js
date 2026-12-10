// 宏观流动性看板（2026-12-10，先上 Exp）：把月度宏观数据归成三块判断，再合成一句结论。
// 由 lfjDashboard「宏观流动性看板-20261210」改写：不给总分、仓位与胜率，只描述环境。
//   国内流动性：M1−M2 剪刀差、社融增速、DR007
//   外部流动性：美联储、中美 10 年利差、人民币汇率
//   经济周期：制造业 PMI、工业企业营收（库存只说明所处阶段，不计入判断）
// 每块由各指标近 3 个月的方向投票，连续两个月同向才切换；缺数据时该块为 null（页面显示「数据待更新」），不用旧值硬算。
// 门槛在回测前定好，没有按收益调过；页面不展示门槛与算法。
//
// series：{ 键: { "YYYYMM": 数值 } }，只含已发布的月份；当月的日频指标是月内均值。

const MONTH = /^\d{6}$/;
export function addMonth(m, k) {
  const n = Number(m.slice(0, 4)) * 12 + Number(m.slice(4)) - 1 + k;
  return `${Math.floor(n / 12)}${String((n % 12) + 1).padStart(2, "0")}`;
}
const diffMonth = (a, b) => (Number(a.slice(0, 4)) - Number(b.slice(0, 4))) * 12 + Number(a.slice(4)) - Number(b.slice(4));

// lag：判断 m 月时，月底能看到的最新一期是 m−lag 月；maxAge：最新一期最多落后 m 几个月，超过就算缺数据
const RULES = {
  m1: { lag: 1, maxAge: 2 }, m2: { lag: 1, maxAge: 2 }, sf: { lag: 1, maxAge: 2 },
  rev: { lag: 1, maxAge: 3 }, inv: { lag: 1, maxAge: 3 }, // 1 月不单独发布
  pmi: { lag: 0, maxAge: 1 },
  dr: { lag: 0, maxAge: 1 }, cn10: { lag: 0, maxAge: 1 }, us10: { lag: 0, maxAge: 1 }, cny: { lag: 0, maxAge: 1 }
};
const THRESHOLD = { scissor: 0.3, sf: 0.1, dr: 0.1, spread: 0.2, cny: 0.01, pmi: 0.3, rev: 0.5 };
const FIRST_MONTH = "202009"; // 取数从 2020-01 起，往后留 8 个月给三个月均值与比较
const CHART_MONTHS = 36;
const HISTORY_MONTHS = 24;

const isNum = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
const sign = (x, t) => (x > t ? 1 : x < -t ? -1 : 0);
const vote = (v) => (v >= 2 ? 1 : v <= -2 ? -1 : 0);
const round = (v, d = 2) => (isNum(v) ? Number(Number(v).toFixed(d)) : null);

export function createView(series) {
  const S = series || {};
  const has = (k, m) => isNum(S[k]?.[m]);
  /** 不晚于 m 的最新一期（月份），最多往回找 4 个月。 */
  const latest = (k, m, back = 4) => {
    for (let i = 0; i <= back; i += 1) if (has(k, addMonth(m, -i))) return addMonth(m, -i);
    return null;
  };
  /** 判断 m 月时该指标用哪一期；太旧返回 null。 */
  const ref = (k, m) => {
    const { lag, maxAge } = RULES[k];
    const r = latest(k, addMonth(m, -lag));
    return r && diffMonth(m, r) <= maxAge ? r : null;
  };
  const value = (k, m) => (m ? Number(S[k][m]) : null);
  /** 截至 r 的三个月均值（只算有数的月份，至少两个）。 */
  const mean3 = (k, r) => {
    const v = [0, 1, 2].map((i) => addMonth(r, -i)).filter((x) => has(k, x)).map((x) => Number(S[k][x]));
    return v.length >= 2 ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const delta3 = (k, r) => {
    const a = r && mean3(k, r);
    const b = r && mean3(k, addMonth(r, -3));
    return isNum(a) && isNum(b) ? a - b : null;
  };
  const both = (a, b, m) => {
    // 两个指标取同一期，避免一个先发布时月份错开
    const x = ref(a, m);
    const y = ref(b, m);
    if (!x || !y) return null;
    const r = x < y ? x : y;
    return has(a, r) && has(b, r) ? r : null;
  };

  // ── 各指标方向：1 偏松/回升，0 持平，−1 偏紧/走弱，null 缺数据 ──
  const signals = {
    scissor(m) {
      const r = both("m1", "m2", m);
      const a = r && delta3("m1", r);
      const b = r && delta3("m2", r);
      return isNum(a) && isNum(b) ? sign(a - b, THRESHOLD.scissor) : null;
    },
    sf(m) { const d = delta3("sf", ref("sf", m)); return isNum(d) ? sign(d, THRESHOLD.sf) : null; },
    dr(m) { const d = delta3("dr", ref("dr", m)); return isNum(d) ? -sign(d, THRESHOLD.dr) || 0 : null; },
    fed(m) {
      const moves = Object.keys(S.fed || {}).filter((x) => MONTH.test(x) && x <= m).sort();
      if (moves.length < 2) return null;
      const [prev, last] = moves.slice(-2);
      if (diffMonth(m, last) > 12) return 0; // 一年没动算按兵不动
      return -Math.sign(S.fed[last] - S.fed[prev]) || 0;
    },
    spread(m) {
      const r = both("cn10", "us10", m);
      const p = r && addMonth(r, -3);
      if (!r || !has("cn10", p) || !has("us10", p)) return null;
      return sign((S.cn10[r] - S.us10[r]) - (S.cn10[p] - S.us10[p]), THRESHOLD.spread);
    },
    cny(m) {
      const r = ref("cny", m);
      const p = r && addMonth(r, -3);
      return r && has("cny", p) ? -sign(S.cny[r] / S.cny[p] - 1, THRESHOLD.cny) || 0 : null;
    },
    pmi(m) { const d = delta3("pmi", ref("pmi", m)); return isNum(d) ? sign(d, THRESHOLD.pmi) : null; },
    rev(m) {
      const r = ref("rev", m);
      const p = r && latest("rev", addMonth(r, -3));
      return r && p ? sign(S.rev[r] - S.rev[p], THRESHOLD.rev) : null;
    }
  };
  const sum = (keys, m) => {
    const v = keys.map((k) => signals[k](m));
    return v.some((x) => x === null) ? null : v.reduce((a, b) => a + b, 0);
  };
  const raw = {
    domestic: (m) => { const v = sum(["scissor", "sf", "dr"], m); return v === null ? null : vote(v); },
    external: (m) => { const v = sum(["fed", "spread", "cny"], m); return v === null ? null : vote(v); },
    cycle: (m) => { const v = sum(["pmi", "rev"], m); return v === null ? null : Math.sign(v); }
  };
  /** 从 from 到 to 逐月走一遍：连续两个月同向才切换；缺数据的月份记 null，但不打断已确认的状态。 */
  function path(key, from, to) {
    const out = {};
    let state = null;
    let prev = raw[key](addMonth(from, -1));
    for (let m = from; m <= to; m = addMonth(m, 1)) {
      const now = raw[key](m);
      if (now !== null) {
        if (state === null || now === prev) state = now;
        prev = now;
      }
      out[m] = now === null ? null : state;
    }
    return out;
  }
  return { S, has, latest, ref, value, signals, raw, path, both };
}

export const BLOCKS = [
  { key: "domestic", name: "国内流动性", signals: ["scissor", "sf", "dr"] },
  { key: "external", name: "外部流动性", signals: ["fed", "spread", "cny"] },
  { key: "cycle", name: "经济周期", signals: ["pmi", "rev"] }
];
const LABEL = {
  flow: { 1: "宽松", 0: "中性", "-1": "偏紧" },
  cycle: { 1: "回升", 0: "平稳", "-1": "走弱" }
};
export const stateLabel = (key, state) => (state === null || state === undefined ? "数据待更新" : LABEL[key === "cycle" ? "cycle" : "flow"][state]);
const TAG = {
  flow: { 1: "偏松", 0: "持平", "-1": "偏紧" },
  cycle: { 1: "回升", 0: "持平", "-1": "走弱" }
};
// 一句话里用的说法：[向好, 向差]
const PHRASE = {
  scissor: ["M1 与 M2 差距收窄", "M1 与 M2 差距拉大"],
  sf: ["社融增速回升", "社融增速回落"],
  dr: ["资金利率下行", "资金利率上行"],
  fed: ["美联储降息", "美联储加息"],
  spread: ["中美利差收窄", "中美利差走阔"],
  cny: ["人民币升值", "人民币贬值"],
  pmi: ["制造业景气回升", "制造业景气回落"],
  rev: ["工业营收加快", "工业营收放缓"]
};

/** 库存阶段：需求（营收）与库存各看近 3 个月方向；只作说明。 */
export function inventoryStage(view, m) {
  const r = view.both("rev", "inv", m);
  if (!r) return null;
  const p = [view.latest("rev", addMonth(r, -3)), view.latest("inv", addMonth(r, -3))];
  if (!p[0] || !p[1]) return null;
  const demand = view.S.rev[r] > view.S.rev[p[0]];
  const stock = view.S.inv[r] > view.S.inv[p[1]];
  return demand ? (stock ? "主动补库" : "被动去库") : stock ? "被动补库" : "主动去库";
}

export function buildMacro({ series, generatedAt = new Date().toISOString(), failures = [] }) {
  const view = createView(series);
  const { S, signals, raw } = view;
  const cur = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date(generatedAt)).slice(0, 7).replace("-", "");

  const paths = Object.fromEntries(BLOCKS.map(({ key }) => [key, view.path(key, FIRST_MONTH, cur)]));
  const overallAt = (m) => {
    const v = BLOCKS.map(({ key }) => paths[key][m]);
    return v.some((x) => x === null || x === undefined) ? null : vote(v.reduce((a, b) => a + b, 0));
  };
  const history = Array.from({ length: HISTORY_MONTHS }, (_, i) => addMonth(cur, i - HISTORY_MONTHS + 1))
    .map((m) => ({ m, domestic: paths.domestic[m] ?? null, external: paths.external[m] ?? null, cycle: paths.cycle[m] ?? null, overall: overallAt(m) }));

  const since = (key, state) => {
    if (state === null) return null;
    let m = cur;
    while (m > FIRST_MONTH && (key === "overall" ? overallAt(addMonth(m, -1)) : paths[key][addMonth(m, -1)]) === state) m = addMonth(m, -1);
    return m;
  };

  // 展示用的最新值：一律取最新一期，并带上月份
  const point = (k, digits) => { const m = view.latest(k, cur); return m ? { value: round(S[k][m], digits), m } : null; };
  const pairPoint = (a, b, digits) => {
    const x = view.latest(a, cur);
    const y = view.latest(b, cur);
    if (!x || !y) return null;
    const m = x < y ? x : y;
    return view.has(a, m) && view.has(b, m) ? { value: round(S[a][m] - S[b][m], digits), m } : null;
  };
  const fedMonths = Object.keys(S.fed || {}).sort();
  const ITEMS = {
    scissor: { name: "M1−M2 剪刀差", unit: "pp", digits: 1, ...pairPoint("m1", "m2", 1) },
    sf: { name: "社融增速", unit: "%", digits: 1, ...point("sf", 1) },
    dr: { name: "资金利率 DR007", unit: "%", digits: 2, avg: true, ...point("dr", 2) },
    fed: { name: "美联储利率", unit: "%", digits: 2, value: fedMonths.length ? round(S.fed[fedMonths.at(-1)], 2) : null, m: fedMonths.at(-1) || null, changed: true },
    spread: { name: "中美利差（10 年）", unit: "pp", digits: 2, avg: true, ...pairPoint("cn10", "us10", 2) },
    cny: { name: "美元兑人民币", unit: "", digits: 2, avg: true, ...point("cny", 2) },
    pmi: { name: "制造业 PMI", unit: "", digits: 1, ...point("pmi", 1) },
    rev: { name: "工业企业营收增速", unit: "%", digits: 1, ...point("rev", 1) },
    inv: { name: "工业企业库存增速", unit: "%", digits: 1, ...point("inv", 1) }
  };
  const FED_TAG = { 1: "降息", 0: "不变", "-1": "加息" };

  const blocks = BLOCKS.map(({ key, name, signals: keys }) => {
    const state = paths[key][cur] ?? null;
    const now = raw[key](cur);
    const items = keys.map((k) => {
      const dir = signals[k](cur);
      return { key: k, ...ITEMS[k], dir, tag: dir === null ? "待更新" : k === "fed" ? FED_TAG[dir] : TAG[key === "cycle" ? "cycle" : "flow"][dir] };
    });
    if (key === "cycle") {
      const stage = inventoryStage(view, cur);
      items.push({ key: "inv", ...ITEMS.inv, dir: 0, tag: stage || "待更新", note: true });
    }
    // 本月方向与已确认的状态不同：只提示迹象，等下个月确认
    const shift = state !== null && now !== null && now !== state ? Math.sign(now - state) : 0;
    const hint = !shift ? "" : key === "cycle" ? (shift > 0 ? "有回升迹象" : "有走弱迹象") : shift > 0 ? "有转松迹象" : "有转紧迹象";
    return { key, name, state, label: stateLabel(key, state), since: since(key, state), hint, items };
  });

  const overallState = overallAt(cur);
  const dirs = BLOCKS.flatMap(({ signals: keys }) => keys.map((k) => [k, signals[k](cur)]));
  const overall = {
    state: overallState,
    label: stateLabel("overall", overallState),
    since: since("overall", overallState),
    support: dirs.filter(([, d]) => d === 1).map(([k]) => PHRASE[k][0]),
    pressure: dirs.filter(([, d]) => d === -1).map(([k]) => PHRASE[k][1])
  };

  // ── 图表：近 36 个月 ──
  const months = Array.from({ length: CHART_MONTHS }, (_, i) => addMonth(cur, i - CHART_MONTHS + 1));
  const col = (fn) => months.map((m) => { const v = fn(m); return isNum(v) ? v : null; });
  const one = (k, d) => col((m) => (view.has(k, m) ? round(S[k][m], d) : null));
  const gap = (a, b, d) => col((m) => (view.has(a, m) && view.has(b, m) ? round(S[a][m] - S[b][m], d) : null));
  const charts = {
    months, scissor: gap("m1", "m2", 1), sf: one("sf", 1), spread: gap("cn10", "us10", 2), cny: one("cny", 3),
    pmi: one("pmi", 1), rev: one("rev", 1), inv: one("inv", 1)
  };

  const compare = [
    { name: "制造业 PMI", digits: 1, unit: "", cn: point("pmi", 1), us: point("uspmi", 1) },
    { name: "物价（CPI）", digits: 1, unit: "%", cn: point("cpi", 1), us: point("uscpi", 1) },
    { name: "10 年期国债", digits: 2, unit: "%", avg: true, cn: point("cn10", 2), us: point("us10", 2) }
  ];
  const usd = { dxy: point("dxy", 1), term: pairPoint("us10", "us2", 2) };

  return { meta: { generatedAt, month: cur, failures }, overall, blocks, history, charts, compare, usd };
}

/** 「市场」页卡片：只要三块与整体状态。 */
export function summarizeMacro(data) {
  return {
    meta: { generatedAt: data.meta?.generatedAt, month: data.meta?.month },
    overall: data.overall,
    blocks: (data.blocks || []).map(({ key, name, state, label, since, hint }) => ({ key, name, state, label, since, hint }))
  };
}
