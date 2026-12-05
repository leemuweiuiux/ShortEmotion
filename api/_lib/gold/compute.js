// 金价看板（2026-11-30，先上 Exp）：纯计算，不调用 Wind。
// 输入：refresh.mjs 缓存的日线序列 + 已冻结的历史预测；输出：看板快照 + 更新后的预测记录。
//
// 模型（因子回归，不用 LLM）：
//   合理价：周频 ln(COMEX) ~ 10 年期实际利率 + ln(美元指数) + ln(布油)，滚动 52 周。
//   4 周预测：合理价（因子按当前值不变）+ 残差按 AR(1) 衰减 4 周。
//   不确定性：金价近半年的实际 4 周波动（20 个交易日对数收益的标准差）→ 上涨/下跌概率与区间。
//     （2026-11-30 改：回测误差约 8.7%，比金价本身的 4 周波动 6–7% 还大，用它定区间会虚宽）
//   展示「大概率区间」= 50% 区间；对照时跑出 1 倍标准差才给机会 / 风险提示。
//   概率在 45%–55% 之间显示「方向不明」。
//   滚动回测（每周用此前 52 周拟合、预测 4 周后）只用来报告方向命中率。
//   4 周预测一期一份（上一份到期才固化下一份），之后只拿实际价对照，不改预测。
//   1 周预测（2026-12-03）：同一模型、预测期改为 1 周；每周一/二（当周第一次运行）固化一份，
//     到下周一为止，只在「近期趋势对照」里看每周偏移；周中上线时当周不补算。
// 内外价差：黄金隐含汇率 = Au9999 × 31.1035 ÷ COMEX；
//   总溢价（按在岸）≈ 黄金供需溢价（隐含汇率 ÷ CNH − 1）+ 汇率分歧（CNH ÷ CNY − 1）。

export const WINDOW = 52;
export const HORIZON = 4;
export const OZ_GRAMS = 31.1035;
export const Z50 = 0.6745;
export const directionOf = (pUp) => (pUp >= 0.55 ? "上涨" : pUp <= 0.45 ? "下跌" : "方向不明");
const FACTORS = [
  { key: "realYield", name: "实际利率", unit: "%", log: false },
  { key: "dxy", name: "美元指数", unit: "", log: true },
  { key: "brent", name: "布油", unit: "美元", log: true }
];

const DAY = 86_400_000;
const num = (value) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const round = (value, digits = 2) => (value == null || !Number.isFinite(value) ? null : Math.round(value * 10 ** digits) / 10 ** digits);
const toTime = (day) => Date.parse(`${day}T00:00:00Z`);
export const addDays = (day, days) => new Date(toTime(day) + days * DAY).toISOString().slice(0, 10);
export function weekKey(day) {
  const time = toTime(day);
  const weekday = (new Date(time).getUTCDay() + 6) % 7; // 周一 = 0
  return new Date(time - weekday * DAY).toISOString().slice(0, 10);
}

// ── 数学 ──────────────────────────────────────────────────────────────
function solve(matrix, vector) {
  const n = vector.length;
  const a = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    if (Math.abs(a[pivot][col]) < 1e-12) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = a[row][col] / a[col][col];
      for (let k = col; k <= n; k += 1) a[row][k] -= factor * a[col][k];
    }
  }
  return a.map((row, i) => row[n] / row[i]);
}
export function ols(xs, ys) {
  const k = xs[0].length;
  const xtx = Array.from({ length: k }, () => Array(k).fill(0));
  const xty = Array(k).fill(0);
  xs.forEach((x, row) => {
    for (let i = 0; i < k; i += 1) {
      xty[i] += x[i] * ys[row];
      for (let j = 0; j < k; j += 1) xtx[i][j] += x[i] * x[j];
    }
  });
  return solve(xtx, xty);
}
const dot = (b, x) => b.reduce((sum, value, i) => sum + value * x[i], 0);
export function normalCdf(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

// ── 序列整理 ──────────────────────────────────────────────────────────
const clean = (series = []) => series.filter((item) => item?.d && num(item.c) != null).sort((a, b) => a.d.localeCompare(b.d));
function weeklyLast(series) {
  const map = new Map();
  for (const item of clean(series)) map.set(weekKey(item.d), item);
  return map;
}
const lastOnOrBefore = (series, day) => {
  let found = null;
  for (const item of series) { if (item.d > day) break; found = item; }
  return found;
};
const change = (series, back = 1) => (series.length > back ? series.at(-1).c / series.at(-1 - back).c - 1 : null);

export function weeklyRows(series) {
  const gold = weeklyLast(series.comex);
  const factorSeries = Object.fromEntries(FACTORS.map((factor) => [factor.key, clean(series[factor.key])]));
  const rows = [];
  for (const [week, item] of gold) {
    // 因子取金价当天或之前最近一个值（经济数据常晚一天发布），超过 7 天视为缺失
    const values = FACTORS.map((factor) => {
      const found = lastOnOrBefore(factorSeries[factor.key], item.d);
      return found && toTime(item.d) - toTime(found.d) <= 7 * DAY ? found.c : null;
    });
    if (values.some((value) => num(value) == null) || values.some((value, i) => FACTORS[i].log && value <= 0)) continue;
    rows.push({ week, day: item.d, price: item.c, y: Math.log(item.c), x: [1, ...values.map((value, i) => (FACTORS[i].log ? Math.log(value) : Number(value)))], raw: values.map(Number) });
  }
  return rows.sort((a, b) => a.week.localeCompare(b.week));
}

function fitWindow(rows) {
  const b = ols(rows.map((row) => row.x), rows.map((row) => row.y));
  if (!b) return null;
  const res = rows.map((row) => row.y - dot(b, row.x));
  let num1 = 0;
  let den = 0;
  for (let i = 1; i < res.length; i += 1) { num1 += res[i] * res[i - 1]; den += res[i - 1] ** 2; }
  const phi = Math.min(0.98, Math.max(0, den ? num1 / den : 0));
  return { b, res, phi };
}

// 近 125 个交易日里，每 20 个交易日对数收益的标准差（≈ 4 周波动）
export function realizedSigma(comex, windowDays = 125, step = 20) {
  const closes = clean(comex).map((item) => item.c);
  const returns = [];
  for (let i = Math.max(step, closes.length - windowDays); i < closes.length; i += 1) returns.push(Math.log(closes[i] / closes[i - step]));
  if (returns.length < 20) return null;
  const mean = returns.reduce((sum, r) => sum + r, 0) / returns.length;
  return Math.sqrt(returns.reduce((sum, r) => sum + (r - mean) ** 2, 0) / returns.length);
}

export function runModel(rows, { sigma: marketSigma = null } = {}) {
  if (rows.length < WINDOW + HORIZON + 8) return { ready: false, reason: `历史周数不足（${rows.length}）` };
  const errors = [];
  let hits = 0;
  for (let t = WINDOW - 1; t + HORIZON < rows.length; t += 1) {
    const fit = fitWindow(rows.slice(t - WINDOW + 1, t + 1));
    if (!fit) continue;
    const mean = rows[t].y - fit.res.at(-1) * (1 - fit.phi ** HORIZON);
    const actual = rows[t + HORIZON].y;
    errors.push(actual - mean);
    if (Math.sign(mean - rows[t].y) === Math.sign(actual - rows[t].y)) hits += 1;
  }
  const recent = errors.slice(-52);
  const backtestSigma = Math.sqrt(recent.reduce((sum, e) => sum + e * e, 0) / Math.max(1, recent.length));
  const sigma = marketSigma || backtestSigma;
  const fit = fitWindow(rows.slice(-WINDOW));
  if (!fit || !sigma) return { ready: false, reason: "拟合失败" };
  const now = rows.at(-1);
  const fitted = dot(fit.b, now.x);
  const residual = now.y - fitted;
  const mean = fitted + residual * fit.phi ** HORIZON;
  const pUp = normalCdf((mean - now.y) / sigma);
  const back = rows.at(-1 - HORIZON);
  const factors = FACTORS.map((factor, i) => ({
    key: factor.key,
    name: factor.name,
    unit: factor.unit,
    value: round(now.raw[i], factor.log ? 2 : 2),
    change4w: back ? round(factor.log ? (now.raw[i] / back.raw[i] - 1) * 100 : now.raw[i] - back.raw[i], 2) : null,
    changeUnit: factor.log ? "%" : "pp",
    // 因子 4 周变化对合理价的拉动（%）
    impact4w: back ? round((fit.b[i + 1] * (now.x[i + 1] - back.x[i + 1])) * 100, 2) : null,
    direction: fit.b[i + 1] >= 0 ? "同向" : "反向"
  }));
  return {
    ready: true,
    week: now.week,
    day: now.day,
    price: now.price,
    coef: fit.b,
    phi: fit.phi,
    sigma,
    fair: Math.exp(fitted),
    fittedLog: fitted,
    x: now.x,
    mean: Math.exp(mean),
    low: Math.exp(mean - Z50 * sigma),
    high: Math.exp(mean + Z50 * sigma),
    pUp,
    direction: directionOf(pUp),
    hitRate: errors.length ? hits / errors.length : null,
    samples: errors.length,
    factors,
    fairSeries: rows.slice(-26).map((row) => ({ week: row.week, day: row.day, price: round(row.price, 1), fair: round(Math.exp(dot(fit.b, row.x)), 1) }))
  };
}

// ── 1 周预测：同一模型，残差按 AR(1) 衰减 1 周；区间用金价近半年实际 1 周（5 个交易日）波动 ──
export function runWeeklyModel(rows, { sigma: marketSigma = null } = {}) {
  if (rows.length < WINDOW + 1 + 8) return { ready: false };
  let hits = 0;
  let samples = 0;
  for (let t = WINDOW - 1; t + 1 < rows.length; t += 1) {
    const fit = fitWindow(rows.slice(t - WINDOW + 1, t + 1));
    if (!fit) continue;
    const mean = rows[t].y - fit.res.at(-1) * (1 - fit.phi);
    if (Math.sign(mean - rows[t].y) === Math.sign(rows[t + 1].y - rows[t].y)) hits += 1;
    samples += 1;
  }
  const fit = fitWindow(rows.slice(-WINDOW));
  if (!fit || !marketSigma) return { ready: false };
  const now = rows.at(-1);
  const fitted = dot(fit.b, now.x);
  const mean = fitted + (now.y - fitted) * fit.phi;
  const pUp = normalCdf((mean - now.y) / marketSigma);
  return {
    ready: true, week: now.week, day: now.day, price: now.price, sigma: marketSigma,
    mean: Math.exp(mean), low: Math.exp(mean - Z50 * marketSigma), high: Math.exp(mean + Z50 * marketSigma),
    pUp, direction: directionOf(pUp), hitRate: samples ? hits / samples : null, samples
  };
}

// 每周第一次运行（周一或周二，含备援）固化一份 1 周预测，到下周一为止；同一周不重复，周中不补算。
export function freezeWeekly(weekly, model, generatedAt) {
  if (!model.ready || weekly.some((item) => item.id === model.week)) return weekly;
  const weekday = (new Date(toTime(model.day)).getUTCDay() + 6) % 7; // 周一 = 0
  if (weekday > 1) return weekly;
  return [...weekly, {
    id: model.week,
    frozenAt: generatedAt,
    startDate: model.day,
    startPrice: round(model.price, 2),
    targetDate: addDays(model.week, 7),
    mean: round(model.mean, 2),
    low: round(model.low, 2),
    high: round(model.high, 2),
    pUp: round(model.pUp, 4),
    direction: model.direction,
    sigma: model.sigma
  }].slice(-60);
}

// 近期趋势对照里的每周预测：本期（4 周预测）内的各周；到期的拿目标日收盘对照，未到期的拿最新价对照当天路径
export function trackWeekly(weekly, comex, active) {
  const series = clean(comex);
  const last = series.at(-1);
  if (!last) return { items: [], hitRate: null, samples: 0 };
  const inPeriod = active
    ? weekly.filter((item) => item.startDate >= active.startDate && item.startDate < active.targetDate)
    : weekly.slice(-4);
  const items = inPeriod.map((item) => {
    const matured = last.d >= item.targetDate;
    const actual = matured ? lastOnOrBefore(series, item.targetDate) : last;
    if (!actual) return null;
    const total = toTime(item.targetDate) - toTime(item.startDate);
    const e = matured || total <= 0 ? 1 : Math.min(1, Math.max(0, (toTime(last.d) - toTime(item.startDate)) / total));
    const expected = Math.exp(Math.log(item.startPrice) + (Math.log(item.mean) - Math.log(item.startPrice)) * e);
    return {
      id: item.id, startDate: item.startDate, targetDate: item.targetDate, frozenAt: item.frozenAt || null,
      startPrice: item.startPrice, mean: item.mean, low: item.low, high: item.high, pUp: item.pUp,
      direction: item.direction || directionOf(item.pUp), matured,
      actual: round(actual.c, 2), actualDate: actual.d,
      deviationPct: round((actual.c / expected - 1) * 100, 2),
      hit: matured ? Math.sign(item.mean - item.startPrice) === Math.sign(actual.c - item.startPrice) : null,
      inBand: matured ? actual.c >= item.low && actual.c <= item.high : null
    };
  }).filter(Boolean);
  const done = weekly.filter((item) => last.d >= item.targetDate).slice(-26).map((item) => {
    const actual = lastOnOrBefore(series, item.targetDate);
    return actual ? Math.sign(item.mean - item.startPrice) === Math.sign(actual.c - item.startPrice) : null;
  }).filter((hit) => hit !== null);
  return { items, hitRate: done.length ? round(done.filter(Boolean).length / done.length, 4) : null, samples: done.length };
}

// ── 因子敏感度：每周看「因子近 4 周变化」与「金价近 4 周涨跌」的关系 ──
// 散点与拟合用单因子变化（直观）；情景表用多因子回归系数（扣除其他因子的影响）。
const SENS = {
  realYield: { unit: "bp", toX: (row, back) => (row.raw[0] - back.raw[0]) * 100, scenarios: [-50, -25, 25, 50], shock: (fit, v) => fit.b[1] * (v / 100), label: (v) => `${v > 0 ? "+" : ""}${v}bp` },
  dxy: { unit: "%", toX: (row, back) => (row.raw[1] / back.raw[1] - 1) * 100, scenarios: [-2, -1, 1, 2], shock: (fit, v) => fit.b[2] * Math.log(1 + v / 100), label: (v) => `${v > 0 ? "+" : ""}${v}%` },
  brent: { unit: "%", toX: (row, back) => (row.raw[2] / back.raw[2] - 1) * 100, scenarios: [-20, -10, 10, 20], shock: (fit, v) => fit.b[3] * Math.log(1 + v / 100), label: (v) => `${v > 0 ? "+" : ""}${v}%` }
};
function simpleFit(points) {
  const n = points.length;
  if (n < 8) return null;
  const mx = points.reduce((a, p) => a + p.x, 0) / n;
  const my = points.reduce((a, p) => a + p.y, 0) / n;
  let sxy = 0; let sxx = 0; let syy = 0;
  for (const p of points) { sxy += (p.x - mx) * (p.y - my); sxx += (p.x - mx) ** 2; syy += (p.y - my) ** 2; }
  if (!sxx || !syy) return null;
  return { slope: sxy / sxx, intercept: my - (sxy / sxx) * mx, r: sxy / Math.sqrt(sxx * syy), n };
}
export function sensitivity(rows, model) {
  if (rows.length < 30) return null;
  const factors = FACTORS.map((factor, i) => {
    const spec = SENS[factor.key];
    const points = [];
    for (let t = Math.max(HORIZON, rows.length - 104); t < rows.length; t += 1) {
      const row = rows[t];
      const back = rows[t - HORIZON];
      points.push({ week: row.week, x: round(spec.toX(row, back), 3), y: round((row.price / back.price - 1) * 100, 3), recent: t >= rows.length - 26 });
    }
    const pack = (fit) => (fit ? { slope: round(fit.slope, 4), intercept: round(fit.intercept, 4), r: round(fit.r, 3), n: fit.n } : null);
    const fitRecent = pack(simpleFit(points.filter((p) => p.recent)));
    const fitYear = pack(simpleFit(points.slice(-52)));
    const scenarios = model?.ready ? spec.scenarios.map((v) => {
      const fair = model.fair * Math.exp(spec.shock({ b: model.coef }, v));
      return { shock: spec.label(v), fair: round(fair, 0), pct: round((fair / model.fair - 1) * 100, 1) };
    }) : [];
    return { key: factor.key, name: factor.name, unit: spec.unit, points, current: points.at(-1) || null, recent: fitRecent, year: fitYear, scenarios };
  });
  const strongest = factors.filter((f) => f.recent).sort((a, b) => Math.abs(b.recent.r) - Math.abs(a.recent.r))[0];
  return { factors, defaultKey: strongest?.key || "realYield", fair: model?.ready ? round(model.fair, 0) : null };
}

// ── 预测冻结与对照 ────────────────────────────────────────────────────
// 一期一份、不重疊（2026-12-01）：上一份預測到期驗證完，才固化下一份；期間每天只更新驗證進度。
export function freezeForecast(forecasts, model, generatedAt) {
  if (!model.ready || forecasts.some((item) => item.id === model.week || model.day < item.targetDate)) return forecasts;
  const next = [...forecasts, {
    id: model.week,
    frozenAt: generatedAt,
    startDate: model.day,
    startPrice: round(model.price, 2),
    targetDate: addDays(model.day, HORIZON * 7),
    mean: round(model.mean, 2),
    low: round(model.low, 2),
    high: round(model.high, 2),
    pUp: round(model.pUp, 4),
    direction: model.direction,
    sigma: model.sigma,
    coef: model.coef,
    startX: model.x
  }];
  return next.slice(-30);
}

export function trackForecasts(forecasts, comex, xNow) {
  const series = clean(comex);
  const last = series.at(-1);
  if (!last) return { active: null, history: [], hitRate: null };
  const history = [];
  let active = null;
  for (const item of forecasts) {
    if (last.d >= item.targetDate) {
      const actual = lastOnOrBefore(series, item.targetDate);
      if (!actual) continue;
      const hit = Math.sign(item.mean - item.startPrice) === Math.sign(actual.c - item.startPrice);
      history.push({ id: item.id, startDate: item.startDate, targetDate: item.targetDate, startPrice: item.startPrice, mean: item.mean, low: item.low, high: item.high, pUp: item.pUp, actual: round(actual.c, 2), hit, inBand: actual.c >= item.low && actual.c <= item.high });
    } else {
      active = item;
    }
  }
  let current = null;
  if (active) {
    const elapsed = Math.min(1, Math.max(0, (toTime(last.d) - toTime(active.startDate)) / (HORIZON * 7 * DAY)));
    const startLog = Math.log(active.startPrice);
    const pathLog = startLog + (Math.log(active.mean) - startLog) * elapsed;
    const width = active.sigma * Math.sqrt(Math.max(elapsed, 1 / 28)); // 提示阈值：1 倍标准差
    const nowLog = Math.log(last.c);
    const deviation = nowLog - pathLog;
    const factorDrift = xNow && active.coef ? dot(active.coef, xNow) - dot(active.coef, active.startX) : 0;
    let status = "inline";
    let signal = "中性";
    let note = "金价在预测区间内运行，符合预期。";
    if (Math.abs(deviation) > width) {
      if (Math.sign(factorDrift) === Math.sign(deviation) && Math.abs(factorDrift) >= Math.abs(deviation) * 0.5) {
        status = "premise";
        signal = "风险";
        note = deviation > 0 ? "金价高于预测，主要由驱动因子变化推动，预测前提已变，留意趋势延续与重新定价。" : "金价低于预测，主要由驱动因子转弱推动，预测前提已变，下行风险上升。";
      } else if (deviation < 0) {
        status = "below";
        signal = "机会";
        note = "金价低于预测且驱动因子未明显转弱，偏离更像情绪或持仓造成，存在回归机会。";
      } else {
        status = "above";
        signal = "风险";
        note = "金价高于预测但缺少驱动因子支撑，偏离更像情绪或持仓推升，留意回落风险。";
      }
    }
    current = {
      id: active.id,
      frozenAt: active.frozenAt || null,
      startDate: active.startDate,
      targetDate: active.targetDate,
      startPrice: active.startPrice,
      mean: active.mean,
      low: active.low,
      high: active.high,
      pUp: active.pUp,
      elapsed: round(elapsed, 3),
      expected: round(Math.exp(pathLog), 2),
      bandLow: round(Math.exp(pathLog - Z50 * width), 2),
      bandHigh: round(Math.exp(pathLog + Z50 * width), 2),
      // 今日预期范围：与「机会 / 风险」提示同一阈值（1 倍标准差），在范围内即 status = inline
      rangeLow: round(Math.exp(pathLog - width), 2),
      rangeHigh: round(Math.exp(pathLog + width), 2),
      inRange: status === "inline",
      daysElapsed: Math.max(0, Math.round((toTime(last.d) - toTime(active.startDate)) / DAY)),
      daysLeft: Math.max(0, Math.round((toTime(active.targetDate) - toTime(last.d)) / DAY)),
      sigma: active.sigma,
      direction: active.direction || directionOf(active.pUp),
      path: series.filter((item) => item.d >= active.startDate).map((item) => ({ d: item.d, c: round(item.c, 2) })),
      actual: round(last.c, 2),
      deviationPct: round(deviation * 100, 2),
      factorPct: round(factorDrift * 100, 2),
      status,
      signal,
      note
    };
  }
  const recent = history.slice(-26);
  return { active: current, history: history.slice(-12).reverse(), hitRate: recent.length ? round(recent.filter((item) => item.hit).length / recent.length, 4) : null, matured: recent.length };
}

// ── 内外价差 ──────────────────────────────────────────────────────────
// nightAu：周末快照用周五夜盘收盘价（见 nightQuote）替换最后一个交易日的 Au9999，与 COMEX 同日收盘对齐，该行标 night
export function premiumSeries(series, days = 60, nightAu = null) {
  const comex = clean(series.comex);
  const cnh = clean(series.cnh);
  const cny = clean(series.cny);
  const rows = [];
  const auRows = clean(series.au9999);
  if (nightAu?.price > 0 && auRows.at(-1)?.d === nightAu.day) auRows[auRows.length - 1] = { d: nightAu.day, c: nightAu.price, night: true };
  for (const au of auRows) {
    const g = comex.find((item) => item.d === au.d);
    const h = cnh.find((item) => item.d === au.d);
    const y = lastOnOrBefore(cny, au.d);
    if (!g || !h) continue;
    const comexCny = (g.c * h.c) / OZ_GRAMS;
    const implied = (au.c * OZ_GRAMS) / g.c;
    rows.push({
      d: au.d,
      au: round(au.c, 2),
      comexCny: round(comexCny, 2),
      premium: round((au.c / comexCny - 1) * 100, 3),
      supply: round((implied / h.c - 1) * 100, 3),
      fxGap: y ? round((h.c / y.c - 1) * 100, 3) : null,
      total: y ? round((implied / y.c - 1) * 100, 3) : null,
      ...(au.night ? { night: true } : {})
    });
  }
  return rows.slice(-days);
}

// ── 快照 ──────────────────────────────────────────────────────────────
function quote(series) {
  const rows = clean(series);
  const last = rows.at(-1);
  return last ? { day: last.d, price: round(last.c, 2), chg: round((change(rows) ?? NaN) * 100, 2) } : null;
}

// 周末（2026-12-05）：上金所 / 上期所周五夜盘到周六 02:30 结束，但计入下周一的 K 线（周一 15:30 才收盘）。
// 周末快照的现价与内外价差改用这段夜盘的收盘价；日线缓存、模型与预测仍只用已收盘的 K 线
export function nightQuote(series, bar) {
  const rows = clean(series);
  const last = rows.at(-1);
  if (!last || !bar?.d || !(num(bar.c) > 0) || bar.d <= last.d) return null;
  return { day: last.d, price: round(Number(bar.c), 2), chg: round((Number(bar.c) / last.c - 1) * 100, 2), session: "night", asOf: `${addDays(last.d, 1)}T02:30:00+08:00` };
}

export function buildGold({ series, pboc = [], forecasts = [], weekly = [], night = {}, generatedAt = new Date().toISOString() }) {
  const rows = weeklyRows(series);
  const model = runModel(rows, { sigma: realizedSigma(series.comex) });
  const nextForecasts = freezeForecast(forecasts, model, generatedAt);
  const tracking = trackForecasts(nextForecasts, series.comex, model.ready ? model.x : null);
  const weekModel = runWeeklyModel(rows, { sigma: realizedSigma(series.comex, 125, 5) });
  const nextWeekly = freezeWeekly(weekly, weekModel, generatedAt);
  const weeklyTracking = trackWeekly(nextWeekly, series.comex, tracking.active);
  const au9999 = nightQuote(series.au9999, night?.au9999) || quote(series.au9999);
  const shfe = nightQuote(series.shfe, night?.shfe) || quote(series.shfe);
  const premium = premiumSeries(series, 60, au9999?.session === "night" ? au9999 : null);
  const comex = quote(series.comex);
  const ust2y = clean(series.ust2y);
  const snapshot = {
    meta: { generatedAt, tradeDate: comex?.day || null, auDate: quote(series.au9999)?.day || null, horizonWeeks: HORIZON },
    price: { comex, au9999, shfe, cnh: quote(series.cnh), cny: quote(series.cny) },
    model: model.ready ? {
      ready: true,
      fair: round(model.fair, 1),
      deviationPct: round((model.price / model.fair - 1) * 100, 2),
      pUp: round(model.pUp, 4),
      pDown: round(1 - model.pUp, 4),
      direction: model.direction,
      sigmaPct: round(model.sigma * 100, 2),
      mean: round(model.mean, 1),
      low: round(model.low, 1),
      high: round(model.high, 1),
      backtestHitRate: round(model.hitRate, 4),
      backtestSamples: model.samples
    } : { ready: false, reason: model.reason },
    factors: model.ready ? [
      ...model.factors,
      ...(ust2y.length > 20 ? [{ key: "ust2y", name: "2 年期美债", unit: "%", value: round(ust2y.at(-1).c, 2), change4w: round(ust2y.at(-1).c - ust2y.at(-21).c, 2), changeUnit: "pp", impact4w: null, direction: "参考" }] : [])
    ] : [],
    fairSeries: model.ready ? model.fairSeries : [],
    sensitivity: sensitivity(rows, model),
    forecast: tracking.active,
    history: tracking.history,
    liveHitRate: tracking.hitRate,
    liveSamples: tracking.matured,
    weekly: { ...weeklyTracking, backtestHitRate: weekModel.ready ? round(weekModel.hitRate, 4) : null, backtestSamples: weekModel.ready ? weekModel.samples : 0 },
    premium,
    pboc: pboc.slice(-12)
  };
  return { snapshot, forecasts: nextForecasts, weekly: nextWeekly };
}

export function summarizeGold(snapshot) {
  return {
    meta: snapshot.meta,
    price: { comex: snapshot.price?.comex || null, au9999: snapshot.price?.au9999 || null },
    model: snapshot.model?.ready ? { ready: true, pUp: snapshot.model.pUp, pDown: snapshot.model.pDown, direction: snapshot.model.direction, mean: snapshot.model.mean, low: snapshot.model.low, high: snapshot.model.high } : { ready: false },
    signal: snapshot.forecast ? { signal: snapshot.forecast.signal, status: snapshot.forecast.status } : null,
    // 固化的那份预测（题材页卡片显示它，不显示每天重算的模型）
    forecast: snapshot.forecast ? (({ frozenAt, startDate, startPrice, targetDate, mean, low, high, pUp, direction, inRange, actual }) => ({ frozenAt, startDate, startPrice, targetDate, mean, low, high, pUp, direction, inRange, actual }))(snapshot.forecast) : null,
    premium: snapshot.premium?.at(-1) || null
  };
}
