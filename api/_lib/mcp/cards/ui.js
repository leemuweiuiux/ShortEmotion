// 对话卡片的基础组件：数据 → HTML 字符串。纯函数，不碰 DOM，服务端测试与卡片页面共用。
// 所有来自数据的文字都经过 esc()；颜色只作辅助，涨跌一律同时带正负号或文字。

import { flowColor, flowCurvePath, flowProgress, flowTicks } from "../../../../public/shared/fund-flow.js";

export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
export const DASH = "—";
export const isNum = (value) => value !== null && value !== "" && value !== undefined && typeof value !== "boolean" && Number.isFinite(Number(value));
export const arr = (value) => Array.isArray(value) ? value : [];

const mix = (value, max) => isNum(value) && Number(value) ? ` style="background:color-mix(in srgb, var(--price-${Number(value) > 0 ? "up" : "down"}) ${Math.round(8 + Math.min(1, Math.abs(value) / max) * 40)}%, transparent)"` : "";
/** 热力表：颜色深浅按各列相对大小，数字带正负号（看板的每日净流入）。 */
export function heat(caption, names, items) {
  if (!items.length) return empty();
  const max = names.map((_, i) => Math.max(...items.map((row) => Math.abs(Number(row.values[i]) || 0)), 0.01));
  return `<div class="scroll" tabindex="0" role="region" aria-label="${esc(caption)}"><table class="heat"><caption class="sr">${esc(caption)}</caption><thead><tr><th scope="col">日期</th>${names.map((name) => `<th scope="col" class="num">${esc(name)}</th>`).join("")}</tr></thead><tbody>${
    items.map((row) => `<tr><th scope="row">${esc(String(row.day).slice(5))}</th>${names.map((_, i) => `<td class="num"${mix(row.values[i], max[i])}>${isNum(row.values[i]) ? `${row.values[i] > 0 ? "+" : ""}${Number(row.values[i]).toFixed(2)}` : DASH}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

/** 图表外框：线条画在可拉伸的 SVG，刻度文字是 HTML，窄屏也维持 12px。 */
const plot = (cls, label, svg, ys, xs) => `<div class="plot ${cls}" role="img" aria-label="${esc(label)}"><div class="area"><svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">${svg}</svg>${ys.map(([at, value]) => `<span class="y" style="top:${(at / 10).toFixed(1)}%">${value}</span>`).join("")}${xs.map(([at, value, dot]) => dot ? `<i class="dot" style="left:${(at / 10).toFixed(1)}%;top:${(dot / 10).toFixed(1)}%"></i>` : `<span class="x${at <= 0 ? " first" : at >= 1000 ? " last" : ""}" style="left:${(at / 10).toFixed(1)}%">${esc(value)}</span>`).join("")}</div></div>`;
const grid = (y, zero) => `<line x1="0" x2="1000" y1="${y}" y2="${y}"${zero ? ' class="zero"' : ""}/>`;
const legend = (items) => `<ul class="legend plainkey">${items.map(([cls, name]) => `<li><i class="${cls}" aria-hidden="true"></i><span>${name}</span></li>`).join("")}</ul>`;

/** 金价走势 + 预测扇形。 */
export function goldChart({ history, forecast }) {
  const past = arr(history), fan = arr(forecast);
  if (past.length < 2) return "";
  const dates = [...new Set([...past.map(([d]) => d), ...fan.map((p) => p.d)])].sort();
  const values = [...past.map(([, c]) => c), ...fan.flatMap((p) => [p.low, p.high])].filter(isNum), min = Math.min(...values), max = Math.max(...values);
  const x = (d) => +(dates.indexOf(d) / (dates.length - 1) * 1000).toFixed(1), y = (v) => +(30 + (max - v) / (max - min || 1) * 940).toFixed(1);
  const area = (low, high) => [...fan.map((p) => `${x(p.d)},${y(p[high])}`), ...[...fan].reverse().map((p) => `${x(p.d)},${y(p[low])}`)].join(" "), last = past.at(-1), marks = [max, (max + min) / 2, min];
  return plot("gold", `近 ${past.length} 个交易日金价走势与 4 周预测范围，最新 ${fmt(last[1], 0)} 美元`, `${marks.map((v) => grid(y(v))).join("")}${fan.length ? `<polygon class="wide" points="${area("low", "high")}"/><polygon class="mid" points="${area("coreLow", "coreHigh")}"/>` : ""}<polyline points="${past.map(([d, c]) => `${x(d)},${y(c)}`).join(" ")}"/>`,
    marks.map((v) => [y(v), fmt(v, 0)]), [[0, dates[0].slice(5)], [1000, dates.at(-1).slice(5)], [x(last[0]), "", y(last[1])]]) + legend([["k-line", "实际金价"], ["k-mid", "4 周核心区"], ["k-wide", "4 周可能区"]]);
}

/** 数字：千分位，最多 digits 位小数；没有值显示「—」。 */
export const fmt = (value, digits = 2) => isNum(value) ? Number(value).toLocaleString("en-US", { maximumFractionDigits: digits }) : DASH;
export const text = (value) => value === null || value === undefined || value === "" ? DASH : esc(value);
export const ratio = (value) => isNum(value) ? `${Math.round(Number(value) * 100)}%` : DASH;

/** 涨跌：带正负号，红涨绿跌。 */
export function delta(value, unit = "%", digits = 2) {
  if (!isNum(value)) return DASH;
  const v = Number(value);
  return `<span class="${v > 0 ? "up" : v < 0 ? "down" : "flat"}">${v > 0 ? "+" : ""}${fmt(v, digits)}${unit}</span>`;
}

/** 语气：up / down 是涨跌（红 / 绿），ok / warn / danger 是好坏（青 / 黄 / 红），与看板一致。 */
const TONES = { up: "up", down: "down", ok: "ok", warn: "warn", danger: "danger" };
const toneOf = (tone) => TONES[tone] ? ` t-${TONES[tone]}` : "";
export const chip = (label, tone) => label === null || label === undefined || label === "" ? "" : `<span class="chip${toneOf(tone)}">${esc(label)}</span>`;
export const levelText = (level) => ({ ok: "偏正面", warn: "中性", danger: "偏负面" })[level] || "";

/** 指标块：[名称, 数值 HTML, 说明 HTML]。look 为 "tri" 时是灰底三列（金价看板的区间）。 */
export const kpis = (items, look = "") => `<dl class="kpis ${look}">${items.map(([label, value, note, tone]) => `<div class="${toneOf(tone).trim()}"><dt>${esc(label)}</dt><dd><b>${value}</b>${note ? `<small>${note}</small>` : ""}</dd></div>`).join("")}</dl>`;

/** 表格：head 里以「#」开头的列靠右；第一栏是行标题。 */
export function table(caption, head, rows) {
  if (!rows.length) return empty();
  const right = head.map((name) => name.startsWith("#"));
  const cls = (i) => right[i] ? ' class="num"' : "";
  return `<div class="scroll" tabindex="0" role="region" aria-label="${esc(caption)}"><table><caption class="sr">${esc(caption)}</caption><thead><tr>${head.map((name, i) => `<th scope="col"${cls(i)}>${esc(name.replace(/^#/, ""))}</th>`).join("")}</tr></thead><tbody>${
    rows.map((row) => `<tr>${row.map((cell, i) => i ? `<td${cls(i)}>${cell}</td>` : `<th scope="row">${cell}</th>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

/** 股票或板块名称 + 代码。 */
export const named = (name, code) => `${text(name)}${code ? `<small>${esc(code)}</small>` : ""}`;

/** 流入流出条：以中线分左右；数值另有文字。 */
export function flows(items, unit = "亿元") {
  if (!items.length) return empty();
  const max = Math.max(...items.map((item) => Math.abs(Number(item.value) || 0)), 0.0001);
  return `<ul class="flows">${items.map(({ name, value, note }) => {
    const size = (Math.abs(Number(value) || 0) / max * 50).toFixed(1);
    return `<li><span class="name">${text(name)}</span><span class="axis" aria-hidden="true"><i class="${Number(value) < 0 ? "neg" : "pos"}" style="width:${size}%"></i></span><span class="num">${delta(value, "")}<span class="sr"> ${esc(unit)}</span>${note ? `<small>${note}</small>` : ""}</span></li>`;
  }).join("")}</ul>`;
}

/** 评分条：[名称, 数值, 满分, 显示文字]。 */
export const meters = (items) => items.length ? `<ul class="meters">${items.map(([label, value, max = 100, shown]) => `<li><span>${esc(label)}</span><span class="track" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, Number(value) / Number(max) * 100 || 0)).toFixed(1)}%"></i></span><b>${shown ?? fmt(value, 1)}</b></li>`).join("")}</ul>` : empty();

/** 结论列表：{ tone, title, detail }。 */
export const notes = (items) => items.length ? `<ul class="notes">${items.map(({ tone, title, detail, tag }) => `<li class="${toneOf(tone).trim()}"><b>${esc(title)}</b>${chip(tag, tone)}${detail ? `<p>${esc(detail)}</p>` : ""}</li>`).join("")}</ul>` : empty();

/** 分数环：看板的情绪分组件。 */
export const ring = (score, label) => `<div class="ring" style="--score:${isNum(score) ? Math.max(0, Math.min(100, Number(score))) : 0}" role="img" aria-label="${esc(label)} ${fmt(score, 0)}，满分 100"><span aria-hidden="true"><strong>${fmt(score, 0)}</strong><small>/ 100</small></span></div>`;

/** 结论条：左侧大分数、右侧结论，色条表示好坏。 */
export const verdictBar = (score, label, title, detail, tone) => `<div class="verdict${toneOf(tone)}"><p class="big"><b>${fmt(score, 0)}</b><small>${esc(label)}</small></p><div><p class="head">${esc(title)} ${chip(levelText(tone), tone)}</p>${detail ? `<p class="hint">${esc(detail)}</p>` : ""}</div></div>`;

/** 名次行：灰底、右侧大数字（看板的题材与指数列表）。 */
export const rows = (items) => items.length ? `<ol class="rank">${items.map(({ title, note, value, extra }) => `<li><div><b>${title}</b>${note ? `<small>${note}</small>` : ""}${extra || ""}</div><strong>${value}</strong></li>`).join("")}</ol>` : empty();

/** 个股标签：名称 | 说明，描边方框。 */
export const stockTag = (name, note, { lead = false, time = "", code = "" } = {}) => `<span class="stock${lead ? " lead" : ""}">${text(name)}${lead ? ' <b class="up">龙头</b>' : ""}${note ? `<i>${note}</i>` : ""}${time ? `<time>${esc(time)}</time>` : ""}${code ? `<s>${esc(code)}</s>` : ""}</span>`;

/** 当日资金曲线：配色、刻度、曲线画法与看板共用 public/shared/fund-flow.js。lines = [{ code, name, values }]。 */
export function multiLine(times, lines, label) {
  const all = lines.flatMap((item) => item.values).filter(isNum).map(Number);
  if (times.length < 2 || !all.length) return "";
  const { lo, hi, ticks } = flowTicks(all), used = new Set();
  const minute = (time) => { const [h, m] = String(time).split(":").map(Number); return h * 60 + m; };
  const x = (time) => +(flowProgress(minute(time)) / 240 * 1000).toFixed(1), y = (v) => +((hi - v) / (hi - lo) * 1000).toFixed(1);
  const looks = lines.map(({ code, name }) => { const color = flowColor(code || name), dashed = used.has(color); used.add(color); return { color, dashed }; });
  const curves = lines.map((item, i) => {
    const points = item.values.map((v, at) => isNum(v) ? [x(times[at]), y(Number(v))] : null).filter(Boolean);
    if (!points.length) return "";
    const path = flowCurvePath(points).replace(/\d+\.\d+/g, (n) => (+n).toFixed(1)), { color, dashed } = looks[i];
    return `<path d="${path} L${points.at(-1)[0]},${y(0)} L${points[0][0]},${y(0)}Z" style="fill:${color}" opacity=".06"/><path class="curve" d="${path}" style="stroke:${color}"${dashed ? ' stroke-dasharray="5 3"' : ""}/>`;
  });
  return `${plot("flow", label, ticks.map((v) => grid(y(v), v === 0)).join("") + curves.join(""), ticks.map((v) => [y(v), v]), ["09:30", "10:30", "13:00", "14:00", "15:00"].map((time) => [x(time), time]))}<ul class="legend">${
    lines.map((item, i) => { const value = Number(item.values.at(-1)); return `<li><i aria-hidden="true" style="background:${looks[i].color}"></i><span>${text(item.name)}</span><b>${isNum(item.values.at(-1)) ? `${value > 0 ? "+" : ""}${value.toFixed(1)}亿` : DASH}</b></li>`; }).join("")}</ul>`;
}

/** 阶段条：当前阶段用文字和 aria-current 标出。 */
export const steps = (items) => `<ol class="steps">${items.map(({ name, current }) => `<li${current ? ' class="on" aria-current="step"' : ""}>${esc(name)}</li>`).join("")}</ol>`;

/** 折线：points = [{ label, value }]，旧到新。label 有值时作为图片说明，否则视为装饰。 */
export function line(points, { width = 600, height = 120, label = "" } = {}) {
  const data = points.filter((point) => isNum(point.value));
  if (data.length < 2) return "";
  const values = data.map((point) => Number(point.value)), min = Math.min(...values), span = Math.max(...values) - min || 1;
  const xy = values.map((value, i) => [(6 + i / (values.length - 1) * (width - 12)).toFixed(1), (height - 8 - (value - min) / span * (height - 16)).toFixed(1)]);
  const [x, y] = xy.at(-1);
  return `<svg class="line" viewBox="0 0 ${width} ${height}" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'}><polyline points="${xy.map((p) => p.join(",")).join(" ")}"/><circle cx="${x}" cy="${y}" r="3.5"/></svg>`;
}

export const heading = (value) => `<h3>${esc(value)}</h3>`;
export const para = (value) => value ? `<p class="lead">${esc(value)}</p>` : "";
export const empty = (message = "暂无数据") => `<p class="empty">${esc(message)}</p>`;

/** 时间统一显示为北京时间 YYYY-MM-DD HH:mm。 */
export function clock(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const compact = raw.match(/^(\d{4})-?(\d{2})-?(\d{2})[ T](\d{2}:\d{2})/);
  if (/(?:Z|[+-]\d{2}:?\d{2})$/.test(raw) && !Number.isNaN(Date.parse(raw))) return new Date(Date.parse(raw) + 8 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
  return compact ? `${compact[1]}-${compact[2]}-${compact[3]} ${compact[4]}` : raw;
}
