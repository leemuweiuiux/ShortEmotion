// 宏观流动性看板 /macro（2026-12-10 先上 Exp）：读 /api/macro（已算好的快照，不调用 Wind）。
// 概览（整体 + 国内、外部、经济三块）、近两年变化、三块的指标与走势、中美对比；导出长图 / 小卡。
// 页面不展示判断门槛与算法，也不给仓位、胜率。
import { goLogin, toast } from "/shared/nav-account.js?v=4";
import { failed } from "/shared/skeleton.js";
import { loadImageExporter } from "/shared/export-loader.js?v=2";
import { exportHeader, exportFooter, prepareExportAssets, renderImage, shareOrDownload, showGallery, closeGallery, withTimeout } from "/shared/export-image.js?v=3";

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
const ok = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
const fmt = (value, digits = 1) => (ok(value) ? Number(value).toFixed(digits).replace("-", "−") : "—");
const toneOf = (state) => (state === 1 ? "mc-good" : state === -1 ? "mc-bad" : "");
const monthName = (m) => (m ? `${Number(String(m).slice(4))} 月` : "");
const monthLabel = (m) => (m ? `${String(m).slice(2, 4)}/${String(m).slice(4)}` : "");
const UNIT = { pp: "个百分点", "%": "%" };
const EXPORT_WIDTH = 552;
const BLOCK_KEYS = ["domestic", "external", "cycle"];

let data = null;

function timeLabel(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(date).map(({ type, value: v }) => [type, v]));
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
const updatedLabel = () => (timeLabel(data?.meta?.generatedAt) ? `更新 ${timeLabel(data.meta.generatedAt)}` : "—");
const monthsBetween = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(4)) - Number(a.slice(4));
const sinceLabel = (since) => (since && data.meta?.month ? `持续 ${monthsBetween(since, data.meta.month) + 1} 个月` : "");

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

// ── 概览 ──
function overviewMarkup() {
  const { overall, blocks } = data;
  const value = (item) => `<b class="${item.state === null ? "mc-wait" : toneOf(item.state)}">${esc(item.label)}</b>`;
  const tile = (name, item) => `<div><span>${esc(name)}</span>${value(item)}<small>${esc(item.hint || sinceLabel(item.since))}</small></div>`;
  const reason = [["支撑", overall.support], ["压力", overall.pressure]].filter(([, list]) => list?.length)
    .map(([name, list]) => `<div><dt>${name}</dt><dd>${esc(list.join("、"))}</dd></div>`).join("");
  return `<div class="mc-tiles">${tile("整体环境", overall)}${blocks.map((item) => tile(item.name, item)).join("")}</div>${reason ? `<dl class="mc-reason">${reason}</dl>` : ""}`;
}

// ── 近两年变化 ──
function historyMarkup() {
  const rows = data.history || [];
  const name = { 1: "向好", 0: "中性", "-1": "向差" };
  const strip = (label, key) => `<div><span>${esc(label)}</span><div class="mc-cells" role="img" aria-label="${esc(`${label}：${rows.map((row) => `${monthLabel(row.m)} ${row[key] === null ? "待更新" : name[row[key]]}`).join("，")}`)}">${rows.map((row) => `<i data-s="${row[key] ?? ""}" title="${monthLabel(row.m)}"></i>`).join("")}</div></div>`;
  return `<div class="mc-strip">${data.blocks.map((item) => strip(item.name, item.key)).join("")}${strip("整体环境", "overall").replace("<div>", '<div class="mc-all">')}
      <div class="mc-axis"><span></span><p class="mc-months"><span>${monthLabel(rows[0]?.m)}</span><span>${monthLabel(rows[Math.floor(rows.length / 2)]?.m)}</span><span>${monthLabel(rows.at(-1)?.m)}</span></p></div></div>
    <div class="mc-legend"><span><i style="background:var(--mc-good)"></i>宽松 / 回升</span><span><i></i>中性 / 平稳</span><span><i style="background:var(--mc-bad)"></i>偏紧 / 走弱</span></div>`;
}

// ── 三块：指标 + 走势 ──
const CHARTS = {
  domestic: [
    { title: "M1−M2 剪刀差", lines: [["scissor", "--ink", "剪刀差"]], mark: 0 },
    { title: "社融增速（%）", lines: [["sf", "--ink", "社融增速"]] }
  ],
  external: [
    { title: "中美利差（10 年）", lines: [["spread", "--ink", "中美利差"]] },
    { title: "美元兑人民币", lines: [["cny", "--ink", "美元兑人民币"]] }
  ],
  cycle: [
    { title: "制造业 PMI", lines: [["pmi", "--ink", "制造业 PMI"]], mark: 50 },
    { title: "营收与库存增速（%）", lines: [["rev", "--chart-2", "营收"], ["inv", "--chart-3", "库存"]] }
  ]
};
function itemWhen(item) {
  if (!item.m) return "";
  if (item.changed) return `${monthName(item.m)}调整`;
  return `${monthName(item.m)}${item.avg ? "均值" : ""}`;
}
function itemsMarkup(block) {
  return `<ol class="mc-items">${block.items.map((item) => `<li><b>${esc(item.name)}<small>${esc(itemWhen(item))}</small></b><strong>${fmt(item.value, item.digits)}${item.unit && ok(item.value) ? `<small>${esc(UNIT[item.unit] || item.unit)}</small>` : ""}</strong><em class="${item.note ? "" : toneOf(item.dir)}">${esc(item.tag)}</em></li>`).join("")}</ol>`;
}
function chartsMarkup(key, width) {
  return `<div class="mc-charts">${CHARTS[key].map((chart) => {
    const legend = chart.lines.length > 1 ? `<span class="mc-legend">${chart.lines.map(([, color, name]) => `<span><i class="mc-l-line" style="background:var(${color})"></i>${esc(name)}</span>`).join("")}</span>` : "";
    return `<div><h3>${esc(chart.title)}${legend}</h3><div class="mc-chart">${lineChart({ width, months: data.charts.months, mark: chart.mark ?? null, lines: chart.lines.map(([k, color, name]) => ({ values: data.charts[k] || [], color, name })) })}</div></div>`;
  }).join("")}</div>`;
}
// 宽屏两张图并排，窄屏一张一行
const chartWidth = (id) => {
  const w = $(id)?.clientWidth || 340;
  return window.matchMedia("(min-width: 768px)").matches ? (w - 24) / 2 : w;
};
function renderBlocks() {
  for (const key of BLOCK_KEYS) {
    const block = data.blocks.find((item) => item.key === key);
    const pill = $(`mc-${key}-pill`);
    pill.textContent = block.label;
    pill.classList.remove("mc-good", "mc-bad");
    if (toneOf(block.state)) pill.classList.add(toneOf(block.state));
    $(`mc-${key}`).innerHTML = itemsMarkup(block) + chartsMarkup(key, chartWidth(`mc-${key}`));
  }
}

// ── 中美对比 ──
function compareMarkup() {
  const cell = (p, row) => (p ? `${fmt(p.value, row.digits)}${row.unit}<small>${esc(monthName(p.m))}${row.avg ? "均值" : ""}</small>` : "—");
  const rows = data.compare.map((row) => `<tr><td>${esc(row.name)}</td><td>${cell(row.cn, row)}</td><td>${cell(row.us, row)}</td></tr>`).join("");
  const { dxy, term } = data.usd || {};
  const line = [dxy ? `美元指数<b>${fmt(dxy.value, 1)}</b>` : "", term ? `美债 10 年与 2 年利差<b>${fmt(term.value, 2)}</b>个百分点` : ""].filter(Boolean).join("，");
  return `<table class="mc-compare"><thead><tr><th></th><th>中国</th><th>美国</th></tr></thead><tbody>${rows}</tbody></table>${line ? `<p class="mc-line">${line}。</p>` : ""}`;
}

function renderAll() {
  $("mc-date").textContent = updatedLabel();
  $("mc-overview").innerHTML = overviewMarkup();
  $("mc-history").innerHTML = historyMarkup();
  renderBlocks();
  $("mc-compare").innerHTML = compareMarkup();
}

async function load() {
  try {
    const response = await fetch("/api/macro", { credentials: "same-origin" });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401 || payload.code === "login_required") return goLogin();
    if (!response.ok) throw new Error(payload.error || "没加载出来");
    data = payload;
    renderAll();
    lastWidth = $("mc-domestic").clientWidth;
    $("mc-export").disabled = false;
  } catch (error) {
    $("mc-date").textContent = "—";
    $("mc-overview").innerHTML = failed(error.message || "没加载出来");
    for (const key of BLOCK_KEYS) { $(`mc-${key}`).innerHTML = ""; $(`mc-${key}-pill`).textContent = "—"; }
    for (const id of ["mc-history", "mc-compare"]) $(id).innerHTML = "";
  }
}
$("mc-overview").addEventListener("click", (event) => { if (event.target.closest('[data-action="retry"]')) load(); });

let resizeTimer = null;
let lastWidth = 0;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const w = $("mc-domestic").clientWidth;
    if (data && Math.abs(w - lastWidth) > 8) { lastWidth = w; renderAll(); }
  }, 200);
});

// ── 导出（长图直接分享 / 下载，小卡先预览）──
let exporting = false;
const footer = () => exportFooter({ title: "Market Emotion · 宏观流动性", line: "看资金松紧和经济冷暖，了解 A 股所处的大环境", note: "仅供研究，不构成投资建议。" });
function exportSection(title, markup) {
  const section = document.createElement("section");
  section.className = "card";
  section.innerHTML = `<h2 class="card-title">${esc(title)}</h2>${markup}`;
  return section;
}
const exportOverview = () => exportSection("整体环境", overviewMarkup());
const exportHistory = () => exportSection("近两年变化", historyMarkup());
const exportBlock = (key) => {
  const block = data.blocks.find((item) => item.key === key);
  return exportSection(`${block.name} · ${block.label}`, itemsMarkup(block) + chartsMarkup(key, EXPORT_WIDTH));
};
const exportCompare = () => exportSection("中美对比", compareMarkup());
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
      const blob = await renderImage([exportHeader("宏观流动性", updatedLabel()), exportOverview(), exportHistory(), ...BLOCK_KEYS.map(exportBlock), exportCompare(), footer()], { extraClass: "mc-export" });
      await shareOrDownload([{ blob, title: "宏观流动性", name: `宏观流动性-长图-${date}.png` }], "宏观流动性");
      toast("长图已生成");
    } else {
      const overview = exportOverview();
      overview.append(...exportHistory().childNodes);
      const cards = [["整体环境", overview], ...BLOCK_KEYS.map((key) => [data.blocks.find((item) => item.key === key).name, exportBlock(key)])];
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
  menu.innerHTML = '<button type="button" role="menuitem" data-kind="long"><b>导出长图</b><small>全部内容合成一张</small></button><button type="button" role="menuitem" data-kind="card"><b>导出小卡</b><small>整体环境与三块各一张</small></button>';
  menu.addEventListener("click", (e) => { const item = e.target.closest("[data-kind]"); if (item) void runExport(item.dataset.kind); });
  $("mc-export").parentElement.append(menu);
  $("mc-export").setAttribute("aria-expanded", "true");
});
document.addEventListener("click", (event) => { if (!event.target.closest(".mc-share-wrap")) closeMenu(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape") { closeMenu(); closeGallery(); } });

load();
