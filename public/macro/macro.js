// 宏观流动性看板 /macro（2026-12-15 改版）：版面照 lfjDashboard「宏观流动性看板-20261215」，视觉用 Market Emotion 设计系统。
// 读 /api/macro（服务端已算好各模块结论，页面不取数）；判断门槛与算法不在页面里。
// 顺序：结论（健康分 + 仓位天花板）→ 周期判断 → 经济指标 → 跨看板提示 → 七个模块（库存、信用、美林、美联储、康波、国内流动性、中美联动）。
import { goLogin, toast } from "/shared/nav-account.js?v=6";
import { failed } from "/shared/skeleton.js";
import { loadImageExporter } from "/shared/export-loader.js?v=3";
import { exportHeader, exportFooter, prepareExportAssets, renderImage, shareOrDownload, showGallery, closeGallery, withTimeout } from "/shared/export-image.js?v=4";

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
const ok = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
const fmt = (value, digits = 1) => (ok(value) ? Number(value).toFixed(digits).replace("-", "−") : "—");
const monthLabel = (m) => (m ? `${String(m).slice(2, 4)}/${String(m).slice(4)}` : "");
// 服务端文案只含 <b>/<em> 标记，其余一律转义
const rich = (text) => esc(text).replace(/&lt;(\/?)b&gt;/g, "<$1b>").replace(/&lt;b data-tone=&quot;([a-z]+)&quot;&gt;/g, '<b data-tone="$1">').replace(/&lt;em data-tone=&quot;([a-z]+)&quot;&gt;/g, '<em data-tone="$1">').replace(/&lt;\/em&gt;/g, "</em>");
const tone = (t) => (t ? ` data-tone="${esc(t)}"` : "");
const EXPORT_WIDTH = 552;

let data = null;

function timeLabel(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(date).map(({ type, value: v }) => [type, v]));
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
const updatedLabel = () => (timeLabel(data?.meta?.generatedAt) ? `更新 ${timeLabel(data.meta.generatedAt)}` : "—");

// ── 折线图：按容器实际宽度绘制，坐标文字 11px；null 的月份跳过并连线（1 月不单独发布的数据） ──
function lineChart({ width, height = 150, months, lines, mark = null }) {
  const css = getComputedStyle(document.documentElement);
  const read = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const c = { muted: read("--chart-axis", "#8a8f98"), grid: read("--chart-grid", "#ececec"), ink: read("--ink", "#121417") };
  const W = Math.max(240, Math.round(width));
  const H = height;
  const pad = { l: 2, r: 44, t: 14, b: 20 };
  const all = [...lines.flatMap((line) => line.values), ...(mark === null ? [] : [mark])].filter(ok).map(Number);
  if (all.length < 2) return '<div class="ds-state">数据待更新</div>';
  let min = Math.min(...all);
  let max = Math.max(...all);
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  min -= span * 0.1;
  max += span * 0.1;
  const n = months.length;
  const x = (i) => pad.l + (i / (n - 1)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);
  let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(lines.map((line) => line.name).join("、"))}走势">`;
  // 取整刻度：2–5 条
  const rough = (max - min) / 2;
  const base = 10 ** Math.floor(Math.log10(rough));
  const step = [5, 2.5, 2, 1].map((k) => k * base).find((k) => k <= rough) || base;
  const places = Math.max(0, Math.min(2, (String(Number(step.toFixed(4))).split(".")[1] || "").length));
  for (let k = Math.ceil(min / step); k * step <= max; k += 1) {
    const v = k * step || 0;
    svg += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${c.grid}"/>`;
    svg += `<text x="${W - pad.r + 6}" y="${(y(v) + 4).toFixed(1)}" font-size="11" fill="${c.muted}">${fmt(v, places)}</text>`;
  }
  if (mark !== null) svg += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(mark).toFixed(1)}" y2="${y(mark).toFixed(1)}" stroke="${c.muted}" stroke-dasharray="4 3"/>`;
  for (const line of lines) {
    const color = read(line.color, c.ink);
    const pts = line.values.map((v, i) => (ok(v) ? [x(i), y(Number(v))] : null)).filter(Boolean);
    if (!pts.length) continue;
    svg += `<path d="${pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`).join("")}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>`;
    const [lx, ly] = pts.at(-1);
    svg += `<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="3" fill="${color}"/>`;
  }
  svg += `<text x="${pad.l}" y="${H - 4}" font-size="11" fill="${c.muted}">${monthLabel(months[0])}</text>`;
  svg += `<text x="${W - pad.r}" y="${H - 4}" font-size="11" fill="${c.muted}" text-anchor="end">${monthLabel(months.at(-1))}</text>`;
  return `${svg}</svg>`;
}

// 迷你走势线
function spark(points, color = "--ink") {
  const v = (points || []).map((p) => p.v).filter(ok);
  if (v.length < 2) return "";
  const W = 120, H = 30;
  let min = Math.min(...v), max = Math.max(...v);
  if (min === max) { min -= 1; max += 1; }
  const d = v.map((x, i) => `${i ? "L" : "M"}${(i / (v.length - 1) * (W - 4) + 2).toFixed(1)},${(H - 3 - (x - min) / (max - min) * (H - 6)).toFixed(1)}`).join("");
  return `<svg class="mc-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" fill="none" stroke="var(${color})" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}
const stageBar = (stages, cls = "") => `<div class="mc-stages ${cls}">${stages.map((s) => `<span${s.on ? ' class="on"' : ""}>${esc(s.t)}</span>`).join("")}</div>`;

// ── 结论 ──
function verdictMarkup() {
  const v = data.verdict;
  return `<div class="mc-verdict"${tone(v.level)}><div class="mc-score tone-ring" style="--score:${Number(v.score) || 0}"><b>${esc(v.score)}</b><small>宏观健康分</small></div>
    <div class="mc-verdict-text"><h2>${rich(v.title)}</h2><p>${rich(v.action)}</p></div></div>`;
}
// ── 周期判断 ──
function cyclesMarkup() {
  return `<div class="mc-cards mc-cards-cycle">${data.cycleCards.map((c) => {
    const visual = c.stages ? stageBar(c.stages, c.gold ? "gold" : "") : c.quad ? stageBar(c.quad, "quad") : spark(c.spark, "--chart-2");
    return `<div class="mc-cardlet"><div class="mc-cardlet-head"><span>${esc(c.name)}</span><i>${esc(c.horizon)}</i></div><b${tone(c.tone)}>${esc(c.value)}</b><small>${esc(c.sub)}</small>${visual}</div>`;
  }).join("")}</div>`;
}
// ── 经济指标 ──
function econMarkup() {
  return `<div class="mc-cards">${data.econCards.map((c) => `<div class="mc-cardlet"><div class="mc-cardlet-head"><span>${esc(c.name)}</span><i>${esc(c.horizon)}</i></div><b${tone(c.tone)}>${esc(c.value)}${c.unit && c.value !== "—" ? `<small>${esc(c.unit)}</small>` : ""}</b><small>${esc(c.sub)}</small>${spark(c.spark)}</div>`).join("")}</div>`;
}
const linksMarkup = () => `<dl class="mc-links">${data.links.map((l) => `<div><dt>${esc(l.name)}</dt><dd>${rich(l.text)}</dd></div>`).join("")}</dl>`;

// ── 模块 ──
const statsMarkup = (stats) => `<div class="mc-stats">${stats.map((s) => `<div><span>${esc(s.label)}</span><b${tone(s.tone)}>${esc(s.value)}</b><small>${esc(s.sub)}</small></div>`).join("")}</div>`;
function chartsMarkup(charts, width) {
  return `<div class="mc-charts">${charts.map((c) => `<div><h3>${esc(c.title)}</h3><div class="mc-chart">${lineChart({ width, height: 140, months: c.points.map((p) => p.m), mark: c.mark ?? null, lines: [{ values: c.points.map((p) => p.v), color: "--ink", name: c.title }] })}</div></div>`).join("")}</div>`;
}
function quadMarkup(q) {
  return `<div class="mc-quad" role="img" aria-label="美林时钟四象限，当前${esc(q.zones.find((z) => z.key === q.current)?.nm || "")}">
    ${q.zones.map((z) => `<div class="${z.key === q.current ? "on" : ""}"><b${tone(z.tone)}>${esc(z.nm)}</b><small>${esc(z.ass)}</small></div>`).join("")}
    <span class="ax-t">通胀 ↑</span><span class="ax-b">通胀 ↓</span><span class="ax-l">增长 ↓</span><span class="ax-r">增长 ↑</span></div>`;
}
const kondMarkup = (k) => `<div class="mc-kond">${k.phases.map((p) => `<div${p.key === k.current ? ' class="on"' : ""}><b>${esc(p.nm)}</b><small>${esc(p.yy)}</small></div>`).join("")}</div>`;
const cell = (c) => (typeof c === "string" ? `<td>${esc(c)}</td>` : `<td class="mc-c-${esc(c.c)}">${esc(c.v)}</td>`);
const tableMarkup = (t) => `<div class="mc-table-wrap"><table class="mc-table"><thead><tr>${t.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${t.rows.map((row) => `<tr>${row.map(cell).join("")}</tr>`).join("")}</tbody></table></div>`;
function moduleBody(m, width) {
  let html = "";
  if (m.quad) html += quadMarkup(m.quad);
  if (m.kond) html += kondMarkup(m.kond);
  if (m.groups) html += m.groups.map((g) => `<h3 class="mc-sub">${esc(g.title)}</h3>${statsMarkup(g.stats)}`).join("");
  if (m.checks) html += `<ul class="mc-checks">${m.checks.map((c) => `<li><span>${esc(c.label)}</span><b>${esc(c.value)}</b><em${tone(c.tone)}>${esc(c.verdict)}</em></li>`).join("")}</ul>`;
  if (m.charts) html += chartsMarkup(m.charts, width);
  if (m.stats) html += statsMarkup(m.stats);
  if (m.facts) html += `<p class="mc-facts">${m.facts.map((x) => `<span>${rich(x)}</span>`).join("")}</p>`;
  if (m.callout) html += `<div class="mc-callout">${m.callout.title ? `<h3>${rich(m.callout.title)}</h3>` : ""}<p>${rich(m.callout.text)}${m.callout.act ? `<br>操作含义：<b>${esc(m.callout.act)}</b>` : ""}</p></div>`;
  if (m.table) html += tableMarkup(m.table);
  if (m.note) html += `<p class="mc-note">${rich(m.note)}</p>`;
  return html;
}
const moduleSection = (m, width) => `<section class="card mc-module" id="mc-${esc(m.key)}" aria-labelledby="mc-${esc(m.key)}-title"><div class="card-head"><h2 id="mc-${esc(m.key)}-title" class="card-title">${esc(m.title)}</h2><span class="pill">${esc(m.horizon)}</span></div>${moduleBody(m, width)}</section>`;
// 宽屏两张图并排，窄屏一张一行
const chartWidth = () => {
  const w = $("mc-verdict")?.clientWidth || 340;
  return window.matchMedia("(min-width: 768px)").matches ? (w - 24) / 2 : w;
};

function renderAll() {
  $("mc-date").textContent = updatedLabel();
  $("mc-verdict").innerHTML = verdictMarkup();
  $("mc-cycles").innerHTML = cyclesMarkup();
  $("mc-econ").innerHTML = econMarkup();
  $("mc-links").innerHTML = linksMarkup();
  const width = chartWidth();
  $("mc-modules").innerHTML = data.modules.map((m) => moduleSection(m, width)).join("");
}

async function load() {
  try {
    const response = await fetch("/api/macro", { credentials: "same-origin" });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401 || payload.code === "login_required") return goLogin();
    if (!response.ok) throw new Error(payload.error || "没加载出来");
    data = payload;
    renderAll();
    lastWidth = $("mc-verdict").clientWidth;
    $("mc-export").disabled = false;
  } catch (error) {
    $("mc-date").textContent = "—";
    $("mc-verdict").innerHTML = failed(error.message || "没加载出来");
    for (const id of ["mc-cycles", "mc-econ", "mc-links", "mc-modules"]) $(id).innerHTML = "";
  }
}
$("mc-verdict").addEventListener("click", (event) => { if (event.target.closest('[data-action="retry"]')) load(); });

let resizeTimer = null;
let lastWidth = 0;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const w = $("mc-verdict").clientWidth;
    if (data && Math.abs(w - lastWidth) > 8) { lastWidth = w; renderAll(); }
  }, 200);
});

// ── 导出（长图直接分享 / 下载，小卡先预览）──
let exporting = false;
const footer = () => exportFooter({ title: "Market Emotion · 宏观流动性", line: "周期阶段、外部流动性与宏观仓位天花板", note: "仅供研究，不构成投资建议。" });
function exportSection(title, markup, tone = "") {
  const section = document.createElement("section");
  section.className = `card${tone}`;
  section.innerHTML = `<h2 class="card-title">${esc(title)}</h2>${markup}`;
  return section;
}
const exportVerdict = () => exportSection("宏观结论", verdictMarkup(), " tone-hero");
const exportCycles = () => exportSection("周期判断", cyclesMarkup());
const exportEcon = () => exportSection("经济指标", econMarkup());
const exportModule = (m) => exportSection(m.title, moduleBody({ ...m, note: null }, EXPORT_WIDTH));
async function runExport(kind) {
  closeMenu();
  if (exporting || !data) return;
  exporting = true;
  $("mc-export").disabled = true;
  $("mc-export").setAttribute("aria-busy", "true");
  const date = String(data.meta?.generatedAt || "").slice(0, 10);
  try {
    toast(kind === "long" ? "正在生成长图…" : "正在生成小卡…");
    await loadImageExporter();
    await withTimeout(prepareExportAssets(), 8000).catch(() => {});
    if (kind === "long") {
      const blob = await renderImage([exportHeader("宏观流动性", updatedLabel()), exportVerdict(), exportCycles(), exportEcon(), ...data.modules.map(exportModule), footer()], { extraClass: "mc-export" });
      await shareOrDownload([{ blob, title: "宏观流动性", name: `宏观流动性-长图-${date}.png` }], "宏观流动性");
      toast("长图已生成");
    } else {
      const cards = [["宏观结论", exportVerdict()], ["周期判断", exportCycles()], ["经济指标", exportEcon()]];
      const files = [];
      for (const [i, [title, section]] of cards.entries()) {
        toast(`正在生成小卡 ${i + 1}/${cards.length}…`);
        const blob = await renderImage([exportHeader("宏观流动性", updatedLabel()), section, footer()], { extraClass: "mc-export export-card" });
        files.push({ blob, title, name: `宏观流动性-${i + 1}-${title}-${date}.png` });
      }
      showGallery(files, { heading: "分享小卡", shareTitle: "宏观流动性", onError: (error) => toast(`保存失败：${error.message}`, true) });
      toast(`已生成 ${files.length} 张小卡`);
    }
  } catch (error) {
    toast(`导出失败：${error.message || String(error)}`, true);
  } finally {
    exporting = false;
    $("mc-export").removeAttribute("aria-busy");
    $("mc-export").disabled = !data;
  }
}
function closeMenu() {
  document.querySelector(".mc-share-wrap .export-menu")?.remove();
  $("mc-export").setAttribute("aria-expanded", "false");
}
$("mc-export").addEventListener("click", (event) => {
  event.stopPropagation();
  if (document.querySelector(".mc-share-wrap .export-menu")) return closeMenu();
  const menu = document.createElement("div");
  menu.className = "export-menu";
  menu.setAttribute("role", "menu");
  menu.innerHTML = '<button type="button" role="menuitem" data-kind="long"><b>导出长图</b><small>全部内容合成一张</small></button><button type="button" role="menuitem" data-kind="card"><b>导出小卡</b><small>结论、周期判断、经济指标各一张</small></button>';
  menu.addEventListener("click", (e) => { const item = e.target.closest("[data-kind]"); if (item) void runExport(item.dataset.kind); });
  $("mc-export").parentElement.append(menu);
  $("mc-export").setAttribute("aria-expanded", "true");
});
document.addEventListener("click", (event) => { if (!event.target.closest(".mc-share-wrap")) closeMenu(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape") { closeMenu(); closeGallery(); } });

load();
