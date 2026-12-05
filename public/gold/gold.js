// 金价看板详情页 /gold（2026-11-30 先上 Exp）：读 /api/gold（每日早上生成的快照，不调用 Wind）。
// 概览（COMEX / Au9999 / 沪金、4 周涨跌概率与大概率区间、信号）、走势与预测、近期趋势对照、内外价差、驱动因子与因子敏感度；导出长图 / 小卡。
// 字号与站内一致：卡片标题 15px、指标数字 17px、正文 12–13px；图表按容器实际宽度绘制，坐标文字 11px 不被缩小。
import { goLogin, toast } from "/shared/nav-account.js?v=4";
import { loadImageExporter } from "/shared/export-loader.js?v=1";
import { exportHeader, exportFooter, prepareExportAssets, renderImage, shareOrDownload, showGallery, closeGallery, withTimeout } from "/shared/export-image.js?v=2";

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
const ok = (value) => value != null && value !== "" && Number.isFinite(Number(value));
const fmt = (value, digits = 1) => (ok(value) ? Number(value).toLocaleString("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "—");
const signed = (value, digits = 2, unit = "%") => (ok(value) ? `${value > 0 ? "+" : ""}${Number(value).toFixed(digits)}${unit}` : "—");
const tone = (value) => (Number(value) > 0 ? "up-text" : Number(value) < 0 ? "down-text" : "");
const pct = (value) => (ok(value) ? `${Math.round(value * 100)}%` : "—");
const md = (day) => String(day || "").slice(5).replace("-", "/");
const GOLD = "#d9a32b";
const Z50 = 0.6745;
const EXPORT_WIDTH = 552;
const directionTone = (direction) => (direction === "上涨" ? "up-text" : direction === "下跌" ? "down-text" : "");
const signalLabel = (signal) => (signal === "中性" ? "符合预期" : signal);

let data = null;
let sensKey = null;

function palette() {
  const style = getComputedStyle(document.documentElement);
  const read = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  return { up: read("--price-up", "#e5483f"), down: read("--price-down", "#2e9e5b"), muted: read("--muted", "#8a93a3"), border: read("--border", "#d9dde3"), ink: read("--ink", "#1c2430"), surface: read("--surface", "#ffffff") };
}
const colorOf = (name, c) => (name === "ink" ? c.ink : name === "muted" ? c.muted : name || c.ink);

// 折线图：按实际像素宽度绘制。lines = [{ values, color, dash, connect }]，band = { low, high }，notes = [{ i, v, text }]
function lineChart({ width, height = 190, lines, band, notes = [], labels = [], zero = false, digits = 0, unit = "", xs = null, ranges = [] }) {
  const c = palette();
  const W = Math.max(280, Math.round(width));
  const H = height;
  const pad = { l: 2, r: 46, t: 12, b: 20 };
  const all = [...lines.flatMap((line) => line.values), ...(band ? [...band.low, ...band.high] : []), ...ranges.flatMap((r) => [r.low, r.high]), ...(zero ? [0] : [])].filter(ok).map(Number);
  if (!all.length) return '<div class="empty">暂无数据</div>';
  let min = Math.min(...all);
  let max = Math.max(...all);
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  min -= span * 0.08; max += span * 0.08;
  const n = Math.max(...lines.map((line) => line.values.length), band ? band.low.length : 0);
  // xs（可选）：每个点的实际时间，横轴按时间比例排，周线与日期不齐的预测节点可以放在同一张图
  const x0 = xs ? xs[0] : 0;
  const x1 = xs ? xs[xs.length - 1] : n - 1;
  const x = (i) => pad.l + (x1 <= x0 ? 0 : (((xs ? xs[i] : i) - x0) / (x1 - x0)) * (W - pad.l - pad.r));
  const y = (v) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);
  const path = (values, connect) => {
    let d = "";
    let pen = false;
    values.forEach((v, i) => {
      if (!ok(v)) { if (!connect) pen = false; return; }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img">`;
  for (const v of [min + (max - min) * 0.12, (min + max) / 2, max - (max - min) * 0.12]) {
    svg += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${c.border}" stroke-width="1"/>`;
    svg += `<text x="${W - pad.r + 6}" y="${(y(v) + 4).toFixed(1)}" font-size="11" fill="${c.muted}">${esc(fmt(v, digits))}${unit}</text>`;
  }
  if (zero && min < 0 && max > 0) svg += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="${c.muted}" stroke-width="1"/>`;
  if (band) {
    const idx = band.low.map((v, i) => (ok(v) && ok(band.high[i]) ? i : null)).filter((i) => i != null);
    if (idx.length > 1) {
      const top = idx.map((i) => `${x(i).toFixed(1)},${y(band.high[i]).toFixed(1)}`);
      const bottom = idx.slice().reverse().map((i) => `${x(i).toFixed(1)},${y(band.low[i]).toFixed(1)}`);
      svg += `<polygon points="${[...top, ...bottom].join(" ")}" fill="${GOLD}" fill-opacity="0.18"/>`;
    }
  }
  for (const line of lines) {
    svg += `<path d="${path(line.values, line.connect)}" fill="none" stroke="${colorOf(line.color, c)}" stroke-width="${line.width || 1.6}" ${line.dash ? 'stroke-dasharray="4 3"' : ""} stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  // ranges：在某一点画竖线区间（如每周预测到期日的大概率区间）与目标点
  for (const r of ranges) {
    if (!ok(r.low) || !ok(r.high)) continue;
    const rx = x(r.i).toFixed(1);
    const color = colorOf(r.color, c);
    svg += `<line x1="${rx}" x2="${rx}" y1="${y(r.high).toFixed(1)}" y2="${y(r.low).toFixed(1)}" stroke="${color}" stroke-width="1.2"/>`;
    for (const v of [r.low, r.high]) svg += `<line x1="${(x(r.i) - 3).toFixed(1)}" x2="${(x(r.i) + 3).toFixed(1)}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${color}" stroke-width="1.2"/>`;
    if (ok(r.v)) svg += `<circle cx="${rx}" cy="${y(r.v).toFixed(1)}" r="2.5" fill="${color}"/>`;
  }
  for (const note of notes) {
    if (!ok(note.v)) continue;
    const nx = x(note.i);
    const ny = y(note.v);
    const color = colorOf(note.color, c);
    const anchor = nx > W * 0.6 ? "end" : "start";
    svg += `<circle cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="3" fill="${color}"/>`;
    svg += `<text x="${(nx + (anchor === "end" ? -6 : 6)).toFixed(1)}" y="${(ny + (note.below ? 16 : -9)).toFixed(1)}" font-size="11" fill="${color}" text-anchor="${anchor}" stroke="${c.surface}" stroke-width="3" paint-order="stroke">${esc(note.text)}</text>`;
  }
  labels.forEach((label, k) => {
    if (!label) return;
    const anchor = k === 0 ? "start" : k === labels.length - 1 ? "end" : "middle";
    const lx = k === 0 ? pad.l : k === labels.length - 1 ? W - pad.r : pad.l + ((W - pad.l - pad.r) * k) / (labels.length - 1);
    svg += `<text x="${lx.toFixed(1)}" y="${H - 4}" font-size="11" fill="${c.muted}" text-anchor="${anchor}">${esc(label)}</text>`;
  });
  return `${svg}</svg>`;
}

function barChart(items, { width, height = 96, unit = "" } = {}) {
  const c = palette();
  const W = Math.max(280, Math.round(width));
  const pad = { t: 16, b: 18 };
  const values = items.map((item) => Number(item.value)).filter(Number.isFinite);
  if (!values.length) return '<div class="empty">暂无数据</div>';
  const max = Math.max(...values.map(Math.abs), 1e-9);
  const neg = values.some((v) => v < 0);
  const scale = (height - pad.t - pad.b) * (neg ? 0.5 : 1);
  const base = pad.t + scale;
  const step = W / items.length;
  let svg = `<svg viewBox="0 0 ${W} ${height}" width="${W}" height="${height}" role="img">`;
  items.forEach((item, i) => {
    const v = Number(item.value);
    if (!Number.isFinite(v)) return;
    const h = (Math.abs(v) / max) * scale;
    const bx = i * step + step * 0.22;
    svg += `<rect x="${bx.toFixed(1)}" y="${(v >= 0 ? base - h : base).toFixed(1)}" width="${(step * 0.56).toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" fill="${GOLD}" fill-opacity="${i === items.length - 1 ? 1 : 0.55}"/>`;
    if (i === 0 || i === items.length - 1) svg += `<text x="${(bx + step * 0.28).toFixed(1)}" y="${height - 4}" font-size="11" fill="${c.muted}" text-anchor="${i === 0 ? "start" : "end"}">${esc(item.label)}</text>`;
    if (i === items.length - 1) svg += `<text x="${(bx + step * 0.28).toFixed(1)}" y="${(v >= 0 ? base - h - 5 : base + h + 12).toFixed(1)}" font-size="11" fill="${c.ink}" text-anchor="end">${esc(fmt(v, 1))}${unit}</text>`;
  });
  return `${svg}</svg>`;
}

// 散点图：横轴因子变化、纵轴金价涨跌；近半年深色、更早浅色；虚线为近半年拟合，大圆点为本周
function scatterChart(factor, width) {
  const c = palette();
  const W = Math.max(280, Math.round(width));
  const H = Math.round(Math.min(260, W * 0.62));
  const pad = { l: 40, r: 10, t: 12, b: 36 };
  const pts = factor.points || [];
  if (pts.length < 8) return '<div class="empty">样本不足</div>';
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const range = (values) => { const lo = Math.min(...values, 0); const hi = Math.max(...values, 0); const s = (hi - lo) || 1; return [lo - s * 0.08, hi + s * 0.08]; };
  const [x0, x1] = range(xs);
  const [y0, y1] = range(ys);
  const X = (v) => pad.l + ((v - x0) / (x1 - x0)) * (W - pad.l - pad.r);
  const Y = (v) => pad.t + (1 - (v - y0) / (y1 - y0)) * (H - pad.t - pad.b);
  const digits = factor.unit === "bp" ? 0 : 1;
  let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(factor.name)}与金价的散点图">`;
  svg += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" stroke="${c.border}"/>`;
  svg += `<line x1="${X(0).toFixed(1)}" x2="${X(0).toFixed(1)}" y1="${pad.t}" y2="${H - pad.b}" stroke="${c.border}"/>`;
  for (const v of [y0 + (y1 - y0) * 0.1, y1 - (y1 - y0) * 0.1]) svg += `<text x="${pad.l - 6}" y="${(Y(v) + 4).toFixed(1)}" font-size="11" fill="${c.muted}" text-anchor="end">${esc(signed(v, 0))}</text>`;
  for (const v of [x0 + (x1 - x0) * 0.08, x1 - (x1 - x0) * 0.08]) svg += `<text x="${X(v).toFixed(1)}" y="${H - 18}" font-size="11" fill="${c.muted}" text-anchor="middle">${esc(signed(v, digits, factor.unit))}</text>`;
  svg += `<text x="${(pad.l + (W - pad.l - pad.r) / 2).toFixed(1)}" y="${H - 2}" font-size="11" fill="${c.muted}" text-anchor="middle">${esc(factor.name)}近 4 周变化</text>`;
  for (const p of pts.filter((q) => !q.recent)) svg += `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="3" fill="${c.muted}" fill-opacity="0.28"/>`;
  for (const p of pts.filter((q) => q.recent)) svg += `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="3.2" fill="${GOLD}" fill-opacity="0.85"/>`;
  const fit = factor.recent;
  if (fit) {
    const a = Y(fit.intercept + fit.slope * x0);
    const b = Y(fit.intercept + fit.slope * x1);
    svg += `<line x1="${X(x0).toFixed(1)}" y1="${a.toFixed(1)}" x2="${X(x1).toFixed(1)}" y2="${b.toFixed(1)}" stroke="${c.ink}" stroke-width="1.4" stroke-dasharray="4 3"/>`;
  }
  const cur = factor.current;
  if (cur) {
    const cx = X(cur.x);
    const cy = Y(cur.y);
    const anchor = cx > W * 0.6 ? "end" : "start";
    svg += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5.5" fill="none" stroke="${c.ink}" stroke-width="1.6"/>`;
    svg += `<text x="${(cx + (anchor === "end" ? -9 : 9)).toFixed(1)}" y="${(cy - 8).toFixed(1)}" font-size="11" fill="${c.ink}" text-anchor="${anchor}" stroke="${c.surface}" stroke-width="3" paint-order="stroke">本周</text>`;
  }
  return `${svg}</svg>`;
}

const widthOf = (id) => $(id)?.clientWidth || 340;

// ── 概览：顶部只显示固化的那份预测与每日验证（2026-12-01）；每天重算的模型读数只作参考 ──
// 更新时间（北京时间 月-日 时:分）：金价近乎 24 小时交易，不套用 A 股的「盘中 / 已收盘」标签
function timeLabel(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(date).map(({ type, value: v }) => [type, v]));
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
const updatedLabel = () => (timeLabel(data?.meta?.generatedAt) ? `更新 ${timeLabel(data.meta.generatedAt)}` : "—");
function rangeVerdict(f) {
  if (f.inRange) return '<b class="gd-in">在区间内</b>';
  return f.actual > f.rangeHigh ? '<b class="up-text">高于区间</b>' : '<b class="down-text">低于区间</b>';
}
function forecastTable(f) {
  const c = data.price?.comex || {};
  const rows = [
    ["当前价", `COMEX <b>${fmt(c.price, 1)}</b> 美元（${md(c.day)} 收盘）`],
    ["预测生成", `${esc(forecastTime(f))}（以 ${md(f.startDate)} 收盘 ${fmt(f.startPrice, 1)} 为起点）`],
    ["看多远", `${data.meta?.horizonWeeks || 4} 周，到 ${md(f.targetDate)}${ok(f.daysLeft) ? `（已过 ${f.daysElapsed} 天，剩 ${f.daysLeft} 天）` : ""}`],
    ["目标价", `预期 <b>${fmt(f.mean, 0)}</b>（${signed((f.mean / f.startPrice - 1) * 100, 1)}）；大概率区间 ${fmt(f.low, 0)}–${fmt(f.high, 0)}`],
    ["当前是否在区间", ok(f.rangeLow) ? `${rangeVerdict(f)}（今日预期范围 ${fmt(f.rangeLow, 0)}–${fmt(f.rangeHigh, 0)}）` : "—"]
  ];
  return `<dl class="gd-fc">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>`;
}
function overviewMarkup() {
  const p = data.price || {};
  const m = data.model || {};
  const f = data.forecast;
  // 周末的国内金价取周五夜盘收盘价（周六 02:30），在单位后注明
  const WEEK = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const session = (item) => (item?.session === "night" ? ` · ${WEEK[new Date(`${item.day}T00:00:00Z`).getUTCDay()] || ""}夜盘` : "");
  const quote = (label, item, unit, digits) => `<div><span>${label}</span><b>${fmt(item?.price, digits)}<small class="${tone(item?.chg)}">${signed(item?.chg)}</small></b><em>${unit}${session(item)}</em></div>`;
  let html = `<div class="gd-quotes">${quote("COMEX 黄金", p.comex, "美元/盎司", 1)}${quote("上金所 Au9999", p.au9999, "元/克", 2)}${quote("沪金主力", p.shfe, "元/克", 2)}</div>`;
  if (f) {
    html += `<div class="gd-kpis">
      <div><span>4 周上涨</span><b class="up-text">${pct(f.pUp)}</b></div>
      <div><span>4 周下跌</span><b class="down-text">${pct(1 - f.pUp)}</b></div>
      <div><span>方向判断</span><b class="${directionTone(f.direction)}">${esc(f.direction || "—")}</b></div>
    </div>${forecastTable(f)}`;
    if (f.note) html += `<p class="gd-line gd-muted">${esc(f.note)}</p>`;
    return html;
  }
  if (!m.ready) return `${html}<p class="gd-line">${esc(m.reason || "预测模型尚未就绪")}</p>`;
  return `${html}<p class="gd-line">下一期预测尚未生成；合理价 ${fmt(m.fair, 0)}，当前${m.deviationPct >= 0 ? "高于" : "低于"}合理价 ${fmt(Math.abs(m.deviationPct), 1)}%。</p>`;
}
function renderOverview() {
  $("gd-date").textContent = updatedLabel();
  $("gd-overview").innerHTML = overviewMarkup();
  const f = data.forecast;
  if (f) {
    $("gd-signal").hidden = false;
    $("gd-signal").dataset.signal = f.signal;
    $("gd-signal").textContent = signalLabel(f.signal);
  }
}

// ── 走势与预测：近 26 周 + 本期预测（2026-12-03）──
// 整个看板只有一份预测：未来段与「近期趋势对照」、概览、题材页卡片用同一份固化预测，
// 从预测起点（起点价）走到到期日目标价，区间随时间展开；之后每天只多一个实际价，路径不重画。
const DAY_MS = 86_400_000;
const dayTime = (day) => Date.parse(`${String(day).slice(0, 10)}T00:00:00Z`);
function forecastAt(f, time) {
  const total = dayTime(f.targetDate) - dayTime(f.startDate);
  const e = total > 0 ? Math.min(1, Math.max(0, (time - dayTime(f.startDate)) / total)) : 1;
  const mean = Math.exp(Math.log(f.startPrice) + (Math.log(f.mean) - Math.log(f.startPrice)) * e);
  const w = Z50 * f.sigma * Math.sqrt(e);
  return { mean, low: mean * Math.exp(-w), high: mean * Math.exp(w) };
}
function trendChart(width) {
  const rows = data.fairSeries || [];
  if (!rows.length) return '<div class="empty">历史数据不足，暂不显示</div>';
  const f = data.forecast;
  const points = new Map(rows.map((r) => [dayTime(r.day), { price: r.price, fair: r.fair }]));
  if (f) {
    const start = dayTime(f.startDate);
    const target = dayTime(f.targetDate);
    const node = points.get(start) || {};
    points.set(start, { ...node, price: node.price ?? f.startPrice });
    for (let t = start + 7 * DAY_MS; t < target; t += 7 * DAY_MS) if (!points.has(t)) points.set(t, {});
    if (!points.has(target)) points.set(target, {});
  }
  const xs = [...points.keys()].sort((a, b) => a - b);
  const at = xs.map((t) => points.get(t));
  const lastRow = xs.findIndex((t) => t === dayTime(rows.at(-1).day));
  const band = f ? xs.map((t) => (t >= dayTime(f.startDate) ? forecastAt(f, t) : null)) : [];
  const targetIndex = f ? xs.indexOf(dayTime(f.targetDate)) : -1;
  return lineChart({
    width,
    height: 210,
    xs,
    lines: [
      { values: at.map((p) => p.fair ?? null), color: "muted", dash: true, width: 1.2, connect: true },
      { values: at.map((p) => p.price ?? null), color: "ink", connect: true },
      ...(f ? [{ values: band.map((p) => p?.mean ?? null), color: GOLD, dash: true }] : [])
    ],
    band: f ? { low: band.map((p) => p?.low ?? null), high: band.map((p) => p?.high ?? null) } : null,
    notes: [
      { i: lastRow, v: rows.at(-1).price, text: `现 ${fmt(rows.at(-1).price, 0)}`, color: "ink", below: true },
      ...(f ? [{ i: targetIndex, v: f.mean, text: `目标 ${fmt(f.mean, 0)}`, color: GOLD }] : [])
    ],
    labels: [md(rows[0].day), f ? `${md(f.targetDate)} 到期` : md(rows.at(-1).day)]
  });
}

// ── 近期趋势对照：最近一次预测的路径与区间 + 之后每天的实际价（对用户不提「冻结」，只说预测时间）──
function trackChart(width) {
  const f = data.forecast;
  const start = Date.parse(`${f.startDate}T00:00:00Z`);
  const days = 28;
  const expected = [];
  const low = [];
  const high = [];
  for (let k = 0; k <= days; k += 1) {
    const p = forecastAt(f, start + k * DAY_MS);
    expected.push(p.mean); low.push(p.low); high.push(p.high);
  }
  const actual = Array(days + 1).fill(null);
  for (const point of f.path || []) {
    const k = Math.round((Date.parse(`${point.d}T00:00:00Z`) - start) / 86_400_000);
    if (k >= 0 && k <= days) actual[k] = point.c;
  }
  const lastK = actual.reduce((acc, v, k) => (ok(v) ? k : acc), 0);
  // 每周的 1 周预测（红色）：从当周起点价走到下周一目标价，到期日画大概率区间
  const red = palette().up;
  const weekLines = [];
  const ranges = [];
  for (const w of weeklyItems()) {
    const k0 = Math.round((dayTime(w.startDate) - start) / DAY_MS);
    const k1 = Math.round((dayTime(w.targetDate) - start) / DAY_MS);
    if (k1 <= k0 || k0 < 0 || k1 > days) continue;
    const values = Array(days + 1).fill(null);
    for (let k = k0; k <= k1; k += 1) values[k] = Math.exp(Math.log(w.startPrice) + (Math.log(w.mean) - Math.log(w.startPrice)) * ((k - k0) / (k1 - k0)));
    weekLines.push({ values, color: red, width: 1.4 });
    ranges.push({ i: k1, low: w.low, high: w.high, v: w.mean, color: red });
  }
  return lineChart({
    width,
    height: 190,
    lines: [{ values: expected, color: GOLD, dash: true }, ...weekLines, { values: actual, color: "ink", connect: true, width: 1.8 }],
    ranges,
    band: { low, high },
    notes: [{ i: lastK, v: actual[lastK], text: `实际 ${fmt(actual[lastK], 0)}`, color: "ink", below: actual[lastK] < expected[lastK] }],
    labels: [`${md(f.startDate)} 收盘`, `${md(f.targetDate)} 目标日`]
  });
}
// 近期趋势对照：红色专指每周的 1 周预测，本卡不再用红绿表示涨跌（2026-12-03）
const weeklyItems = () => data.weekly?.items || [];
function weeklyMarkup() {
  const items = weeklyItems();
  if (!items.length) return '<p class="gd-line gd-muted">每周预测：每周一收盘后固化一份，看到下周一；本期从下一周开始。</p>';
  const rows = items.map((w) => `<tr>
      <td>${md(w.startDate)}→${md(w.targetDate)}</td>
      <td>${fmt(w.startPrice, 0)}→<b class="gd-week">${fmt(w.mean, 0)}</b></td>
      <td>${fmt(w.actual, 0)}${w.matured ? "" : "<small>最新</small>"}</td>
      <td>${signed(w.deviationPct)}</td>
      <td>${w.matured ? (w.hit ? "命中" : "未中") : "进行中"}</td></tr>`).join("");
  const weekly = data.weekly || {};
  const rate = ok(weekly.hitRate) && weekly.samples ? `每周预测方向命中 ${pct(weekly.hitRate)}（${weekly.samples} 次）`
    : ok(weekly.backtestHitRate) ? `每周预测历史回测方向命中 ${pct(weekly.backtestHitRate)}` : "";
  return `<table class="gd-weeks"><thead><tr><th>周期</th><th>起点→一周目标</th><th>实际</th><th>偏移</th><th>方向</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="gd-line gd-muted">偏移：到期的按目标日收盘对比一周目标；进行中的按最新价对比当天预测路径。${rate ? rate + "。" : ""}</p>`;
}
function trackMarkup(width) {
  const f = data.forecast;
  if (!f) return '<div class="empty">本期预测尚未生成</div>';
  return `<div class="gd-chart">${trackChart(width)}</div>
    <div class="gd-legend"><span><i class="gd-l-price"></i>实际金价</span><span><i class="gd-l-mean"></i>4 周预测</span><span><i class="gd-l-band"></i>大概率区间</span><span><i class="gd-l-week"></i>每周预测</span></div>
    <div class="gd-kpis">
      <div><span>预测时金价</span><b>${fmt(f.startPrice, 1)}</b></div>
      <div><span>今日实际</span><b>${fmt(f.actual, 1)}</b></div>
      <div><span>偏离 4 周路径</span><b>${signed(f.deviationPct)}</b></div>
    </div>
    <p class="gd-line">4 周判断<b>${esc(f.direction)}</b>（上涨 ${pct(f.pUp)}），已走过 ${Math.round((f.elapsed || 0) * 100)}%，${md(f.targetDate)} 为目标日${hitText() ? `；${hitText()}` : ""}。</p>
    ${weeklyMarkup()}`;
}
// 预测生成时间（北京时间）；旧数据没有生成时间时只显示日期
function forecastTime(f) {
  if (!f.frozenAt) return md(f.startDate);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(f.frozenAt)).map(({ type, value }) => [type, value]));
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
// 过往预测的方向命中：有到期记录用实际记录，否则用回测
function hitText() {
  if (ok(data.liveHitRate) && data.liveSamples) return `过往预测方向命中 ${pct(data.liveHitRate)}（${data.liveSamples} 次）`;
  if (data.model?.ready && ok(data.model.backtestHitRate)) return `历史回测方向命中 ${pct(data.model.backtestHitRate)}`;
  return "";
}
function historyMarkup() {
  return (data.history || []).map((item) => `<li>
      <span>${md(item.startDate)} → ${md(item.targetDate)}<small>判断${esc(item.direction || (item.mean >= item.startPrice ? "上涨" : "下跌"))} · ${fmt(item.startPrice, 0)} → ${fmt(item.actual, 0)}</small></span>
      <strong>${signed((item.actual / item.startPrice - 1) * 100, 1)}</strong>
      <em>${item.hit ? "命中" : "未中"}</em></li>`).join("");
}
function renderTrack() {
  $("gd-hit").textContent = data.forecast ? `预测时间 ${forecastTime(data.forecast)}` : "—";
  $("gd-track").innerHTML = trackMarkup(widthOf("gd-track"));
  $("gd-history").innerHTML = historyMarkup();
}

// ── 内外价差：两地收盘时点不同，单日噪声大，数值与价差线用近 5 日均值 ──
function premiumParts() {
  const rows = data.premium || [];
  const ma = (key) => rows.map((_, i) => {
    const values = rows.slice(Math.max(0, i - 4), i + 1).map((r) => r[key]).filter(ok);
    return values.length ? values.reduce((a, b) => a + Number(b), 0) / values.length : null;
  });
  return { rows, supply: ma("supply"), fxGap: ma("fxGap"), total: ma("total") };
}
function premiumKpis({ supply, fxGap, total }) {
  const kpi = (label, value) => `<div><span>${label}</span><b class="${tone(value)}">${signed(value, 2)}</b></div>`;
  return kpi("总溢价（按在岸）", total.at(-1)) + kpi("黄金供需溢价", supply.at(-1)) + kpi("汇率分歧", fxGap.at(-1));
}
function premiumCharts({ rows, supply, fxGap }, width) {
  const labels = [md(rows[0].d), md(rows.at(-1).d)];
  return {
    price: lineChart({ width, height: 160, lines: [{ values: rows.map((r) => r.comexCny), color: "ink" }, { values: rows.map((r) => r.au), color: GOLD }], labels }),
    spread: lineChart({ width, height: 120, lines: [{ values: supply, color: GOLD }, { values: fxGap, color: "muted" }], labels, zero: true, digits: 1, unit: "%" })
  };
}
function renderPremium() {
  const parts = premiumParts();
  if (!parts.rows.length) { $("gd-premium-kpis").innerHTML = '<div class="empty">暂无数据</div>'; return; }
  $("gd-premium-kpis").innerHTML = premiumKpis(parts);
  const charts = premiumCharts(parts, widthOf("gd-premium-chart"));
  $("gd-premium-chart").innerHTML = charts.price;
  $("gd-spread-chart").innerHTML = charts.spread;
}

// ── 驱动因子 ──
function factorsMarkup() {
  const factors = data.factors || [];
  if (!factors.length) return '<li class="empty">暂无数据</li>';
  return `<li><b></b><span>当前</span><span>近 4 周</span><span>对合理价拉动</span></li>` + factors.map((item) => `<li>
      <b>${esc(item.name)}<small>${item.direction === "参考" ? "仅作参考" : `与金价${esc(item.direction)}`}</small></b>
      <span>${fmt(item.value, 2)}${item.unit === "%" ? "%" : ""}</span>
      <span>${signed(item.change4w, 2, item.changeUnit === "pp" ? "pp" : "%")}</span>
      <span class="${tone(item.impact4w)}">${ok(item.impact4w) ? signed(item.impact4w, 1) : "—"}</span></li>`).join("");
}
const pbocChart = (width) => barChart((data.pboc || []).map((item) => ({ label: item.m.slice(2).replace("-", "/"), value: item.t })), { width, unit: "吨" });

// ── 因子敏感度 ──
const STEP = { bp: 10, "%": 1 };
function sensConclusion(factor) {
  const fit = factor.recent;
  if (!fit) return "近半年样本不足。";
  const step = factor.key === "brent" ? 10 : STEP[factor.unit] || 1;
  const strength = Math.abs(fit.r) >= 0.6 ? "关系强" : Math.abs(fit.r) >= 0.3 ? "关系中等" : "关系弱，近期金价不太跟它走，参考价值低";
  const move = fit.slope * step;
  const year = factor.year ? `；近一年为 ${signed(factor.year.slope * step, 1)}（相关 ${fmt(factor.year.r, 2)}）` : "";
  return `近半年：${esc(factor.name)}每${step > 0 ? "升" : ""} ${step}${factor.unit}，金价平均${move >= 0 ? "涨" : "跌"} ${fmt(Math.abs(move), 1)}%，${strength}（相关 ${fmt(fit.r, 2)}）${year}。`;
}
function sensMarkup(factor, width) {
  if (!factor) return '<div class="empty">暂无数据</div>';
  const cur = factor.current;
  const fit = factor.recent;
  let position = "";
  if (cur && fit) {
    const gap = cur.y - (fit.intercept + fit.slope * cur.x);
    position = Math.abs(gap) < 1 ? "本周落在拟合线附近，金价与该因子的变化大致匹配。" : `本周金价比按该因子推算的${gap > 0 ? "多涨" : "多跌"} ${fmt(Math.abs(gap), 1)} 个百分点${gap > 0 ? "，相对偏贵" : "，相对偏便宜"}。`;
  }
  const scenarios = factor.scenarios || [];
  const table = scenarios.length ? `<table class="gd-scen"><thead><tr><th>${esc(factor.name)}变化</th>${scenarios.map((s) => `<th>${esc(s.shock)}</th>`).join("")}</tr></thead>
      <tbody><tr><td>合理价</td>${scenarios.map((s) => `<td>${fmt(s.fair, 0)}<small class="${tone(s.pct)}">${signed(s.pct, 1)}</small></td>`).join("")}</tr></tbody></table>
      <p class="gd-line gd-muted">情景以当前合理价 ${fmt(data.sensitivity?.fair, 0)} 为基准、其他因子不变，已扣除美元、油价等其他因子的影响，所以可能和上面的单因子关系不同。</p>` : "";
  return `<div class="gd-chart">${scatterChart(factor, width)}</div>
    <div class="gd-legend"><span><i class="gd-dot gd-dot-recent"></i>近半年</span><span><i class="gd-dot"></i>更早</span><span><i class="gd-l-fit"></i>近半年拟合</span><span><i class="gd-dot gd-dot-now"></i>本周</span></div>
    <p class="gd-line">${sensConclusion(factor)}${position}</p>${table}`;
}
function renderSensitivity() {
  const sens = data.sensitivity;
  if (!sens?.factors?.length) { $("gd-sens").innerHTML = '<div class="empty">暂无数据</div>'; $("gd-sens-tabs").innerHTML = ""; return; }
  sensKey ||= sens.defaultKey;
  $("gd-sens-tabs").innerHTML = sens.factors.map((f) => `<button type="button" data-key="${esc(f.key)}" aria-pressed="${f.key === sensKey}">${esc(f.name)}</button>`).join("");
  $("gd-sens").innerHTML = sensMarkup(sens.factors.find((f) => f.key === sensKey), widthOf("gd-sens"));
}
$("gd-sens-tabs").addEventListener("click", (event) => {
  const button = event.target.closest("[data-key]");
  if (!button || !data) return;
  sensKey = button.dataset.key;
  renderSensitivity();
});

function renderFactors() {
  $("gd-factors").innerHTML = factorsMarkup();
  renderSensitivity();
  $("gd-pboc").innerHTML = pbocChart(widthOf("gd-pboc"));
}

function renderAll() {
  renderOverview();
  $("gd-chart").innerHTML = trendChart(widthOf("gd-chart"));
  renderTrack();
  renderPremium();
  renderFactors();
}

async function load() {
  try {
    const response = await fetch("/api/gold", { credentials: "same-origin" });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401 || payload.code === "login_required") return goLogin();
    if (!response.ok) throw new Error(payload.error || "暂时无法读取");
    data = payload;
    renderAll();
    $("gd-export").disabled = false;
  } catch (error) {
    $("gd-date").textContent = "—";
    $("gd-overview").innerHTML = `<div class="empty">${esc(error.message || "暂时无法读取")}</div>`;
  }
}

let resizeTimer = null;
let lastWidth = 0;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const w = widthOf("gd-chart");
    if (data && Math.abs(w - lastWidth) > 8) { lastWidth = w; renderAll(); }
  }, 200);
});

// ── 导出（长图直接分享/下载，小卡先预览）──
// 长图：概览、走势与预测、本期趋势对照、内外价差、驱动因子与因子敏感度；小卡：概览、走势与预测、近期趋势对照、因子敏感度各一张
let exporting = false;
const goldAsof = () => updatedLabel();
const footer = () => exportFooter({ title: "Market Emotion · 金价", line: "按利率、美元、油价推算金价未来 4 周的方向，每天用实际金价检验", note: "仅供研究，不构成投资建议。" });
function exportSection(title, markup) {
  const section = document.createElement("section");
  section.className = "card";
  section.innerHTML = (title ? `<h2 class="card-title">${esc(title)}</h2>` : "") + markup;
  return section;
}
const exportOverview = () => exportSection("今日概览", overviewMarkup() + (data.forecast ? `<p class="gd-line">当前提示：<b>${esc(signalLabel(data.forecast.signal))}</b></p>` : ""));
const exportTrend = () => exportSection("走势与预测", `<div class="gd-chart">${trendChart(EXPORT_WIDTH)}</div><div class="gd-legend"><span><i class="gd-l-price"></i>COMEX 金价</span><span><i class="gd-l-fair"></i>合理价</span><span><i class="gd-l-band"></i>4 周大概率区间</span></div>`);
const exportTrack = () => exportSection("近期趋势对照", `<div class="gd-track">${trackMarkup(EXPORT_WIDTH)}</div>`);
const exportSens = () => {
  const factor = data.sensitivity?.factors?.find((f) => f.key === (sensKey || data.sensitivity.defaultKey));
  return factor ? exportSection(`因子敏感度 · ${factor.name}`, sensMarkup(factor, EXPORT_WIDTH)) : null;
};
function exportPremium() {
  const parts = premiumParts();
  if (!parts.rows.length) return null;
  const charts = premiumCharts(parts, EXPORT_WIDTH);
  return exportSection("内外价差", `<div class="gd-kpis">${premiumKpis(parts)}</div><div class="gd-chart">${charts.price}</div><div class="gd-legend"><span><i class="gd-l-au"></i>Au9999</span><span><i class="gd-l-price"></i>COMEX 折人民币</span></div><div class="gd-chart">${charts.spread}</div><div class="gd-legend"><span><i class="gd-l-supply"></i>黄金供需溢价</span><span><i class="gd-l-fx"></i>汇率分歧</span><span>近 5 日均</span></div>`);
}
const exportFactors = () => exportSection("驱动因子", `<ol class="gd-factors">${factorsMarkup()}</ol><h3 class="gd-sub">中国央行黄金储备变动（月）</h3><div class="gd-chart">${pbocChart(EXPORT_WIDTH)}</div>`);
async function runExport(kind) {
  closeMenu();
  if (exporting || !data) return;
  exporting = true;
  $("gd-export").disabled = true;
  $("gd-export").setAttribute("aria-busy", "true");
  const date = data.meta?.tradeDate || "";
  try {
    toast(kind === "long" ? "正在生成长图…" : "正在生成小卡…");
    await loadImageExporter();
    await withTimeout(prepareExportAssets(), 8000).catch(() => {});
    if (kind === "long") {
      const sections = [exportHeader("金价", goldAsof()), exportOverview(), exportTrend(), data.forecast ? exportTrack() : null, exportPremium(), exportFactors(), exportSens(), footer()].filter(Boolean);
      const blob = await renderImage(sections, { extraClass: "gd-export" });
      await shareOrDownload([{ blob, title: "金价", name: `金价-长图-${date}.png` }], "金价");
      toast("长图已生成");
    } else {
      const cards = [{ title: "今日概览", section: exportOverview() }, { title: "走势与预测", section: exportTrend() }];
      if (data.forecast) cards.push({ title: "近期趋势对照", section: exportTrack() });
      const sens = exportSens();
      if (sens) cards.push({ title: "因子敏感度", section: sens });
      const files = [];
      for (const [i, { title, section }] of cards.entries()) {
        toast(`正在生成小卡 ${i + 1}/${cards.length}…`);
        const heading = section.querySelector(".card-title");
        const name = heading?.textContent || title;
        heading?.remove();
        const blob = await renderImage([exportHeader(`金价 · ${name}`, goldAsof()), section, footer()], { extraClass: "gd-export export-card" });
        files.push({ blob, title, name: `金价-${i + 1}-${title}-${date}.png` });
      }
      showGallery(files, { heading: "分享小卡", shareTitle: "金价", onError: (error) => toast(`保存失败：${error.message}`, true) });
      toast(`已生成 ${files.length} 张小卡`);
    }
  } catch (error) {
    toast(`导出失败：${error.message || String(error)}`, true);
  } finally {
    exporting = false;
    $("gd-export").removeAttribute("aria-busy");
    $("gd-export").disabled = !data;
  }
}
function closeMenu() {
  document.querySelector(".gd-share-wrap .export-menu")?.remove();
  $("gd-export").setAttribute("aria-expanded", "false");
}
$("gd-export").addEventListener("click", (event) => {
  event.stopPropagation();
  if (document.querySelector(".gd-share-wrap .export-menu")) return closeMenu();
  const menu = document.createElement("div");
  menu.className = "export-menu";
  menu.setAttribute("role", "menu");
  menu.innerHTML = '<button type="button" role="menuitem" data-kind="long"><b>导出长图</b><small>概览、走势与预测、趋势对照、内外价差、驱动因子与敏感度，合成一张</small></button><button type="button" role="menuitem" data-kind="card"><b>导出小卡</b><small>概览、走势与预测、趋势对照、因子敏感度各一张</small></button>';
  menu.addEventListener("click", (e) => { const item = e.target.closest("[data-kind]"); if (item) void runExport(item.dataset.kind); });
  $("gd-export").parentElement.append(menu);
  $("gd-export").setAttribute("aria-expanded", "true");
});
document.addEventListener("click", (event) => { if (!event.target.closest(".gd-share-wrap")) closeMenu(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape") { closeMenu(); closeGallery(); } });

load();
