// 金价看板详情页 /gold（2026-11-30 先上 Exp）：读 /api/gold（每日早上生成的快照，不调用 Wind）。
// 概览（现货金价、1 周与 4 周预测范围及偏移）、走势与预测、近期趋势对照、内外价差、影响因素与情景；导出长图 / 小卡。
// 预测只给范围，不猜方向与目标价（2026-12-11，见 api/_lib/gold/outlook.js）。
// 字号与站内一致：卡片标题 15px、指标数字 17px、正文 12–13px；图表按容器实际宽度绘制，坐标文字 11px 不被缩小。
import { goLogin, toast } from "/shared/nav-account.js?v=5";
import { loadImageExporter } from "/shared/export-loader.js?v=2";
import { exportHeader, exportFooter, prepareExportAssets, renderImage, shareOrDownload, showGallery, closeGallery, withTimeout } from "/shared/export-image.js?v=3";

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
const ok = (value) => value != null && value !== "" && Number.isFinite(Number(value));
const fmt = (value, digits = 1) => (ok(value) ? Number(value).toLocaleString("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "—");
const signed = (value, digits = 2, unit = "%") => (ok(value) ? `${value > 0 ? "+" : ""}${Number(value).toFixed(digits)}${unit}` : "—");
const tone = (value) => (Number(value) > 0 ? "up-text" : Number(value) < 0 ? "down-text" : "");
const pct = (value) => (ok(value) ? `${Math.round(value * 100)}%` : "—");
const md = (day) => String(day || "").slice(5).replace("-", "/");
const GOLD = "#d9a32b";
const EXPORT_WIDTH = 552;
let data = null;
let sensKey = null;

function palette() {
  const style = getComputedStyle(document.documentElement);
  const read = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  return { up: read("--price-up", "#e5483f"), down: read("--price-down", "#2e9e5b"), muted: read("--muted", "#8a93a3"), border: read("--border", "#d9dde3"), ink: read("--ink", "#1c2430"), surface: read("--surface", "#ffffff") };
}
const colorOf = (name, c) => (name === "ink" ? c.ink : name === "muted" ? c.muted : name || c.ink);

// 折线图：按实际像素宽度绘制。lines = [{ values, color, dash, connect }]，band = { low, high }，notes = [{ i, v, text }]
function lineChart({ width, height = 190, lines, band, bands = [], notes = [], labels = [], zero = false, digits = 0, unit = "", xs = null, ranges = [] }) {
  const c = palette();
  const W = Math.max(280, Math.round(width));
  const H = height;
  const pad = { l: 2, r: 46, t: 12, b: 20 };
  const all = [...lines.flatMap((line) => line.values), ...(band ? [...band.low, ...band.high] : []), ...bands.flatMap((b) => [...b.low, ...b.high]), ...ranges.flatMap((r) => [r.low, r.high]), ...(zero ? [0] : [])].filter(ok).map(Number);
  if (!all.length) return '<div class="empty">暂无数据</div>';
  let min = Math.min(...all);
  let max = Math.max(...all);
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  min -= span * 0.08; max += span * 0.08;
  const n = Math.max(...lines.map((line) => line.values.length), band ? band.low.length : 0, ...bands.map((b) => b.low.length));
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
  for (const b of [...(band ? [{ ...band, opacity: 0.18 }] : []), ...bands]) {
    const idx = b.low.map((v, i) => (ok(v) && ok(b.high[i]) ? i : null)).filter((i) => i != null);
    if (idx.length < 2) continue;
    const top = idx.map((i) => `${x(i).toFixed(1)},${y(b.high[i]).toFixed(1)}`);
    const bottom = idx.slice().reverse().map((i) => `${x(i).toFixed(1)},${y(b.low[i]).toFixed(1)}`);
    svg += `<polygon points="${[...top, ...bottom].join(" ")}" fill="${b.color || GOLD}" fill-opacity="${b.opacity || 0.18}"/>`;
  }
  for (const line of lines) {
    svg += `<path d="${path(line.values, line.connect)}" fill="none" stroke="${colorOf(line.color, c)}" stroke-width="${line.width || 1.6}" ${line.dash ? 'stroke-dasharray="4 3"' : ""} stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  // ranges：在某一点画竖线区间（如到期日的预测范围）与目标点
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
  if (pts.length < 8) return '<div class="empty">数据不足，暂不显示</div>';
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

// ── 概览 ──
// 更新时间（北京时间 月-日 时:分）：金价近乎 24 小时交易，不套用 A 股的「盘中 / 已收盘」标签
function timeLabel(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(date).map(({ type, value: v }) => [type, v]));
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
const updatedLabel = () => (timeLabel(data?.meta?.generatedAt) ? `更新 ${timeLabel(data.meta.generatedAt)}` : "—");
const span = (range) => (range ? `${Math.round(range.low)}–${Math.round(range.high)}` : "—");
const STATUS = { inside: "在范围内", above: "高于范围", below: "低于范围" };
// 4 周以核心区为主（2026-12-11）：先看核心区，出了核心区再看可能区
const monthStatus = (month) => (month.inCore ? "在核心区" : month.status === "inside" ? "在可能区" : month.status === "above" ? "高于可能区" : "低于可能区");
const goldName = () => data.outlook?.priceName || data.price?.gold?.name || "现货黄金";
function weekStatus(item) {
  if (item.inCore) return "在核心区";
  if (item.inBand) return "在可能区";
  return item.actual > item.band.high ? "高于可能区" : "低于可能区";
}
function forecastTable(o) {
  const { week, month } = o;
  const rows = [];
  if (week) rows.push([`本周（到 ${md(week.targetDate)}）`, `偏移 <b>${signed(week.offsetPct, 1)}</b>，<b>${weekStatus(week)}</b>（核心区 ±${fmt(week.core.pct, 1)}%，可能区 ±${fmt(week.band.pct, 1)}%）`]);
  rows.push([`4 周（到 ${md(month.targetDate)}）`, month.today ? `偏移 <b>${signed(month.movePct, 1)}</b>，<b>${monthStatus(month)}</b>（走到今天的核心区 ±${fmt(month.todayCore?.pct, 1)}%，可能区 ±${fmt(month.today.pct, 1)}%）` : `剩 ${month.daysLeft} 天`]);
  return `<dl class="gd-fc">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>`;
}
// 本期至今的涨跌：利率与美元能解释多少
function moveLine({ movePct, explainedPct, otherPct }) {
  if (!ok(movePct)) return "";
  return `<p class="gd-line gd-muted">本期至今 ${signed(movePct, 1)}${ok(explainedPct) ? `：利率与美元影响约 ${signed(explainedPct, 1)}，其他因素约 ${signed(otherPct, 1)}` : ""}。</p>`;
}
function overviewMarkup() {
  const p = data.price || {};
  const o = data.outlook;
  // 周末的国内金价取周五夜盘收盘价（周六 02:30），在单位后注明
  const WEEK = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const session = (item) => (item?.session === "night" ? ` · ${WEEK[new Date(`${item.day}T00:00:00Z`).getUTCDay()] || ""}夜盘` : "");
  const quote = (label, item, unit, digits) => `<div><span>${label}</span><b>${fmt(item?.price, digits)}<small class="${tone(item?.chg)}">${signed(item?.chg)}</small></b><em>${unit}${session(item)}</em></div>`;
  const html = `<div class="gd-quotes">${quote(esc(goldName()), p.gold, "美元/盎司", 1)}${quote("上金所 Au9999", p.au9999, "元/克", 2)}${quote("沪金主力", p.shfe, "元/克", 2)}</div>`;
  if (!o) return `${html}<p class="gd-line">预测稍后发布。</p>`;
  return `${html}<div class="gd-kpis">
      <div><span>本周核心区</span><b>${span(o.week?.core)}</b></div>
      <div><span>4 周核心区</span><b>${span(o.month.core)}</b></div>
      <div><span>4 周可能区</span><b>${span(o.month)}</b></div>
    </div>${forecastTable(o)}${moveLine(o.month)}`;
}
function renderOverview() {
  $("gd-date").textContent = updatedLabel();
  $("gd-overview").innerHTML = overviewMarkup();
  const o = data.outlook;
  $("gd-signal").hidden = !o;
  if (o) $("gd-signal").textContent = `4 周${monthStatus(o.month)}`;
}

// ── 走势与预测：近 60 个交易日 + 本期 4 周范围（从起点价张开的扇形，定了就不改）──
const DAY_MS = 86_400_000;
const dayTime = (day) => Date.parse(`${String(day).slice(0, 10)}T00:00:00Z`);
function trendChart(width) {
  const o = data.outlook;
  const rows = o?.daily || [];
  if (rows.length < 2) return '<div class="empty">历史数据不足，暂不显示</div>';
  const { month } = o;
  const points = new Map(rows.map((r) => [dayTime(r.d), { price: r.c }]));
  for (const f of month.fan) points.set(dayTime(f.d), { ...points.get(dayTime(f.d)), low: f.low, high: f.high, coreLow: f.coreLow, coreHigh: f.coreHigh, base: month.startPrice });
  const xs = [...points.keys()].sort((a, b) => a - b);
  const at = xs.map((t) => points.get(t));
  const lastIndex = xs.indexOf(dayTime(rows.at(-1).d));
  return lineChart({
    width,
    height: 220,
    xs,
    lines: [{ values: at.map((v) => v.base ?? null), color: GOLD, dash: true, width: 1.2, connect: true }, { values: at.map((v) => v.price ?? null), color: "ink", connect: true }],
    bands: [{ low: at.map((v) => v.low ?? null), high: at.map((v) => v.high ?? null), opacity: 0.08 }, { low: at.map((v) => v.coreLow ?? null), high: at.map((v) => v.coreHigh ?? null), opacity: 0.24 }],
    notes: [{ i: lastIndex, v: rows.at(-1).c, text: `现 ${fmt(rows.at(-1).c, 0)}`, color: "ink" }],
    labels: [md(rows[0].d), `${md(month.targetDate)} 到期`]
  });
}

// ── 近期趋势对照：4 周预测（金色）里装着每周一份的 1 周预测（红色），对照实际价；一周只算一次 ──
function trackChart(width) {
  const { month, weeks } = data.outlook;
  const actual = new Map(month.path.map((item) => [item.d, item.c]));
  const days = [...new Set([...month.fan.map((f) => f.d), ...month.path.map((item) => item.d), ...weeks.flatMap((w) => w.fan.map((f) => f.d))])].sort();
  const fan = new Map(month.fan.map((f) => [f.d, f]));
  const red = palette().up;
  const lines = [{ values: days.map((d) => (fan.has(d) ? month.startPrice : null)), color: GOLD, dash: true, width: 1.2, connect: true }];
  const bands = [{ low: days.map((d) => fan.get(d)?.low ?? null), high: days.map((d) => fan.get(d)?.high ?? null), opacity: 0.08 }, { low: days.map((d) => fan.get(d)?.coreLow ?? null), high: days.map((d) => fan.get(d)?.coreHigh ?? null), opacity: 0.2 }];
  for (const w of weeks) {
    const own = new Map(w.fan.map((f) => [f.d, f]));
    const pick = (key) => days.map((d) => own.get(d)?.[key] ?? null);
    bands.push({ low: pick("low"), high: pick("high"), color: red, opacity: 0.1 }, { low: pick("coreLow"), high: pick("coreHigh"), color: red, opacity: 0.18 });
    lines.push({ values: days.map((d) => (own.has(d) ? w.startPrice : null)), color: red, width: 1.2, connect: true });
  }
  lines.push({ values: days.map((d) => actual.get(d) ?? null), color: "ink", connect: true, width: 1.8 });
  const last = month.path.at(-1);
  return lineChart({
    width,
    height: 220,
    xs: days.map(dayTime),
    lines,
    bands,
    notes: [{ i: days.indexOf(last.d), v: last.c, text: `现 ${fmt(last.c, 0)}`, color: "ink" }],
    labels: [`${md(month.startDate)} 收盘`, `${md(month.targetDate)} 到期`]
  });
}
function weeksTable() {
  const { weeks, record } = data.outlook;
  if (!weeks.length) return "";
  const rows = weeks.slice().reverse().map((w) => `<tr>
      <td>${md(w.startDate)}→${md(w.targetDate)}</td>
      <td>${span(w.core)}</td>
      <td>${Math.round(w.actual)}${w.matured ? "" : "<small>最新</small>"}</td>
      <td>${signed(w.offsetPct, 1)}</td>
      <td>${w.inCore ? "核心区" : w.inBand ? "可能区" : "区外"}</td></tr>`).join("");
  return `<table class="gd-weeks"><thead><tr><th>1 周预测</th><th>核心区</th><th>实际</th><th>偏移</th><th>结果</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="gd-line gd-muted">偏移：实际价比预测中线高或低多少。${record.weeks ? `已到期 ${record.weeks} 周，${record.inBand} 周落在可能区，其中 ${record.inCore} 周落在核心区。` : ""}</p>`;
}
function trackMarkup(width) {
  const o = data.outlook;
  if (!o) return '<div class="empty">本期预测尚未生成</div>';
  return `<div class="gd-chart">${trackChart(width)}</div>
    <div class="gd-legend"><span><i class="gd-l-price"></i>实际金价</span><span><i class="gd-l-core"></i>4 周核心区</span><span><i class="gd-l-band"></i>4 周可能区</span><span><i class="gd-l-wcore"></i>1 周核心区</span><span><i class="gd-l-wband"></i>1 周可能区</span></div>
    <div class="gd-kpis">
      <div><span>4 周中线</span><b>${Math.round(o.month.startPrice)}</b></div>
      <div><span>4 周偏移</span><b>${signed(o.month.movePct, 1)}</b></div>
      <div><span>1 周偏移</span><b>${signed(o.week?.offsetPct, 1)}</b></div>
    </div>
    ${weeksTable()}`;
}
function historyMarkup() {
  return (data.outlook?.history || []).map((item) => `<li>
      <span>${md(item.startDate)} → ${md(item.targetDate)}<small>4 周核心区 ${span(item.core)} · 可能区 ${span(item)}</small></span>
      <strong>${fmt(item.actual, 0)}</strong>
      <em>${item.inCore ? "在核心区" : item.inBand ? "在可能区" : "在范围外"}</em></li>`).join("");
}
function renderTrack() {
  const month = data.outlook?.month;
  $("gd-hit").textContent = month ? `${md(month.startDate)} → ${md(month.targetDate)}` : "—";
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
  return `<li><b></b><span>当前</span><span>近 4 周</span><span>对金价影响</span></li>` + factors.map((item) => `<li>
      <b>${esc(item.name)}<small>${item.direction === "参考" ? "仅作参考" : `与金价${esc(item.direction)}`}</small></b>
      <span>${fmt(item.value, 2)}${item.unit === "%" ? "%" : ""}</span>
      <span>${signed(item.change4w, 2, item.changeUnit === "pp" ? "pp" : "%")}</span>
      <span class="${tone(item.impact4w)}">${ok(item.impact4w) ? signed(item.impact4w, 1) : "—"}</span></li>`).join("");
}
const pbocChart = (width) => barChart((data.pboc || []).map((item) => ({ label: item.m.slice(2).replace("-", "/"), value: item.t })), { width, unit: "吨" });

// ── 因子敏感度 ──
function sensConclusion(factor) {
  const fit = factor.recent;
  if (!fit) return "近半年数据不足。";
  const strength = Math.abs(fit.r) >= 0.6 ? "关系较强" : Math.abs(fit.r) >= 0.3 ? "关系中等" : "关系较弱，参考价值低";
  return `近半年，金价与${esc(factor.name)}${fit.r < 0 ? "反向" : "同向"}，${strength}。`;
}
function sensMarkup(factor, width) {
  if (!factor) return '<div class="empty">暂无数据</div>';
  const scenarios = factor.scenarios || [];
  const table = scenarios.length ? `<h3 class="gd-sub gd-scen-title">如果${esc(factor.name)}变化</h3><table class="gd-scen"><thead><tr><th>变化</th>${scenarios.map((s) => `<th>${esc(s.shock)}</th>`).join("")}</tr></thead>
      <tbody><tr><td>金价约</td>${scenarios.map((s) => `<td>${fmt(s.price, 0)}<small class="${tone(s.pct)}">${signed(s.pct, 1)}</small></td>`).join("")}</tr></tbody></table>
      <p class="gd-line gd-muted">其他因素不变时的估算。</p>` : "";
  return `<div class="gd-chart">${scatterChart(factor, width)}</div>
    <div class="gd-legend"><span><i class="gd-dot gd-dot-recent"></i>近半年</span><span><i class="gd-dot"></i>更早</span><span><i class="gd-l-fit"></i>近半年拟合</span><span><i class="gd-dot gd-dot-now"></i>本周</span></div>
    <p class="gd-line">${sensConclusion(factor)}</p>${table}`;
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
// 长图：概览、走势与预测、本周预测、内外价差、影响因素；小卡：概览、走势与预测、趋势对照、影响因素各一张
let exporting = false;
const goldAsof = () => updatedLabel();
const footer = () => exportFooter({ title: "Market Emotion · 金价", line: "预测金价未来 1 周与 4 周会落在哪个范围，每天对照实际走势", note: "仅供研究，不构成投资建议。" });
function exportSection(title, markup, tone = "") {
  const section = document.createElement("section");
  section.className = `card${tone}`;
  section.innerHTML = (title ? `<h2 class="card-title">${esc(title)}</h2>` : "") + markup;
  return section;
}
const exportOverview = () => exportSection("今日概览", overviewMarkup(), " tone-hero");
const exportTrend = () => exportSection("走势与预测", `<div class="gd-chart">${trendChart(EXPORT_WIDTH)}</div><div class="gd-legend"><span><i class="gd-l-price"></i>${esc(goldName())}</span><span><i class="gd-l-core"></i>4 周核心区</span><span><i class="gd-l-band"></i>4 周可能区</span></div>`);
const exportTrack = () => exportSection("近期趋势对照", `<div class="gd-track">${trackMarkup(EXPORT_WIDTH)}</div>`);
const exportSens = () => {
  const factor = data.sensitivity?.factors?.find((f) => f.key === (sensKey || data.sensitivity.defaultKey));
  return factor ? exportSection(`影响因素 · ${factor.name}`, sensMarkup(factor, EXPORT_WIDTH)) : null;
};
function exportPremium() {
  const parts = premiumParts();
  if (!parts.rows.length) return null;
  const charts = premiumCharts(parts, EXPORT_WIDTH);
  return exportSection("内外价差", `<div class="gd-kpis">${premiumKpis(parts)}</div><div class="gd-chart">${charts.price}</div><div class="gd-legend"><span><i class="gd-l-au"></i>Au9999</span><span><i class="gd-l-price"></i>现货黄金折人民币</span></div><div class="gd-chart">${charts.spread}</div><div class="gd-legend"><span><i class="gd-l-supply"></i>黄金供需溢价</span><span><i class="gd-l-fx"></i>汇率分歧</span><span>近 5 日均</span></div>`);
}
const exportFactors = () => exportSection("影响因素", `<ol class="gd-factors">${factorsMarkup()}</ol><h3 class="gd-sub">中国央行黄金储备变动（月）</h3><div class="gd-chart">${pbocChart(EXPORT_WIDTH)}</div>`);
async function runExport(kind) {
  closeMenu();
  if (exporting || !data) return;
  exporting = true;
  $("gd-export").disabled = true;
  $("gd-export").setAttribute("aria-busy", "true");
  const date = data.outlook?.day || data.meta?.tradeDate || "";
  try {
    toast(kind === "long" ? "正在生成长图…" : "正在生成小卡…");
    await loadImageExporter();
    await withTimeout(prepareExportAssets(), 8000).catch(() => {});
    if (kind === "long") {
      const sections = [exportHeader("金价", goldAsof()), exportOverview(), exportTrend(), data.outlook ? exportTrack() : null, exportPremium(), exportFactors(), exportSens(), footer()].filter(Boolean);
      const blob = await renderImage(sections, { extraClass: "gd-export" });
      await shareOrDownload([{ blob, title: "金价", name: `金价-长图-${date}.png` }], "金价");
      toast("长图已生成");
    } else {
      const cards = [{ title: "今日概览", section: exportOverview() }, { title: "走势与预测", section: exportTrend() }];
      if (data.outlook) cards.push({ title: "近期趋势对照", section: exportTrack() });
      const sens = exportSens();
      if (sens) cards.push({ title: "影响因素", section: sens });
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
  menu.innerHTML = '<button type="button" role="menuitem" data-kind="long"><b>导出长图</b><small>全部内容合成一张</small></button><button type="button" role="menuitem" data-kind="card"><b>导出小卡</b><small>概览、走势与预测、趋势对照、影响因素各一张</small></button>';
  menu.addEventListener("click", (e) => { const item = e.target.closest("[data-kind]"); if (item) void runExport(item.dataset.kind); });
  $("gd-export").parentElement.append(menu);
  $("gd-export").setAttribute("aria-expanded", "true");
});
document.addEventListener("click", (event) => { if (!event.target.closest(".gd-share-wrap")) closeMenu(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape") { closeMenu(); closeGallery(); } });

load();
