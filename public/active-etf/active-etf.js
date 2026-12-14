// 主动ETF持仓 /activeetf（2026-12-14 先上 Exp）：读 /api/activeetf（已算好的快照，不调用 Wind）。
// 概览、几只基金同时加仓 / 减仓、各基金调仓明细、共同持有与个股反查；导出长图 / 小卡。
import { goLogin, toast } from "/shared/nav-account.js?v=4";
import { failed } from "/shared/skeleton.js";
import { stockAttrs } from "/shared/stock-actions.js?v=1";
import { loadImageExporter } from "/shared/export-loader.js?v=2";
import { exportHeader, exportFooter, prepareExportAssets, renderImage, shareOrDownload, showGallery, closeGallery, withTimeout } from "/shared/export-image.js?v=3";

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
const day = (d) => (d ? `${d.slice(4, 6)}-${d.slice(6)}` : "");
const short = (code) => String(code || "").slice(0, 6);
const pct = (v) => (v === null || v === undefined ? "" : `${v > 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(Math.abs(v) < 0.1 ? 1 : 0)}%`);
const KIND = { new: "新进", exit: "清仓", add: "加仓", cut: "减仓" };

let data = null;
let period = "d5";
let query = "";

function timeLabel(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(date).map(({ type, value: v }) => [type, v]));
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
const updatedLabel = () => (timeLabel(data?.meta?.generatedAt) ? `更新 ${timeLabel(data.meta.generatedAt)}` : "—");
const fundName = (code) => data.funds.find((f) => f.code === code)?.name || code;
const current = () => data.periods.find((p) => p.key === period);

// ── 概览 ──
function overviewMarkup() {
  const d1 = data.periods.find((p) => p.key === "d1");
  const half = Math.max(2, Math.ceil(data.funds.length / 2));
  const common = data.holdings.filter((h) => h.funds.length >= half).length;
  return `<div class="ae-tiles">
    <div><span>收录基金</span><b class="ae-num">${data.funds.length}<small>只</small></b></div>
    <div><span>今日有调仓</span><b class="ae-num">${d1?.active ?? 0}<small>只</small></b></div>
    <div><span>半数以上基金都持有</span><b class="ae-num">${common}<small>只股票</small></b></div>
    <div><span>已记录</span><b class="ae-num">${data.meta.dates}<small>个交易日</small></b></div>
  </div><p class="ae-note">最新持仓清单：${esc(day(data.meta.latest))}。目前收录深市上市的主动 ETF，沪市的稍后加入。</p>`;
}

// ── 买卖 ──
function rowsMarkup(list, side) {
  if (!list.length) return '<div class="ds-state">这段时间没有明显动作</div>';
  return `<ol class="ae-rows">${list.map((row, i) => {
    const main = side === "up" ? row.up : row.down;
    const other = side === "up" ? row.down : row.up;
    const word = side === "up" ? "加仓" : "减仓";
    const sub = main.map((item) => (item.kind === "new" ? "新进" : item.kind === "exit" ? "清仓" : pct(item.pct))).join(" · ");
    return `<li><span class="ae-rank ae-num">${i + 1}</span><span class="ae-stock"${stockAttrs(row.code, row.name)}>${esc(row.name)}<small>${esc(short(row.code))}</small></span>
      <span class="ae-count"><span class="${side === "up" ? "ae-up" : "ae-down"}">${main.length} 只${word}</span><small>${other.length ? `${other.length} 只${side === "up" ? "减仓" : "加仓"} · ` : ""}${esc(sub)}</small></span></li>`;
  }).join("")}</ol>`;
}
function flowMarkup(p = current()) {
  return `<div class="ae-flow">
    <div><h3>几只基金同时加仓</h3>${rowsMarkup(p.buying, "up")}</div>
    <div><h3>几只基金同时减仓</h3>${rowsMarkup(p.selling, "down")}</div>
  </div>`;
}
const rangeLabel = (p = current()) => (p.from ? `${day(p.from)} → ${day(p.to)}` : "—");

// ── 各基金 ──
function fundsMarkup(p = current()) {
  return `<div class="ae-funds">${p.funds.map((f) => {
    const info = data.funds.find((item) => item.code === f.code) || {};
    const tags = Object.entries(KIND).map(([k, label]) => (f.counts[k] ? `<span>${label}<em class="ae-num">${f.counts[k]}</em></span>` : "")).join("");
    const groups = Object.entries(KIND).map(([k, label]) => {
      const items = f.changes.filter((c) => c.kind === k);
      if (!items.length) return "";
      return `<dt>${label}</dt><dd>${items.map((c) => `<span${stockAttrs(c.code, c.name)}>${esc(c.name)}${c.pct !== undefined && c.pct !== null ? `<small class="${c.pct > 0 ? "ae-up" : "ae-down"}">${pct(c.pct)}</small>` : ""}</span>`).join("")}</dd>`;
    }).join("");
    return `<details class="ae-fund"><summary><b>${esc(info.name || f.code)}<small>${esc(short(f.code))} · 持股 ${info.count ?? "—"} 只</small></b>
      <span class="ae-tags">${tags || '<span class="ae-none">没有调仓</span>'}</span></summary>
      ${groups ? `<div class="ae-detail"><dl>${groups}</dl></div>` : ""}</details>`;
  }).join("")}</div>`;
}

// ── 共同持有 / 反查 ──
function holdingsMarkup(limit = 15) {
  const n = data.funds.length;
  const q = query.trim().toLowerCase();
  const list = q ? data.holdings.filter((h) => h.name.toLowerCase().includes(q) || h.code.toLowerCase().includes(q)).slice(0, 20) : data.holdings.slice(0, limit);
  if (!list.length) return `<div class="ds-state">${q ? "收录的主动 ETF 都没有持有这只股票" : "暂无数据"}</div>`;
  return `<ul class="ae-hold">${list.map((h) => {
    const held = new Set(h.funds);
    const bar = data.funds.map((f) => `<i class="${held.has(f.code) ? "on" : ""}"></i>`).join("");
    return `<li><span class="ae-stock"${stockAttrs(h.code, h.name)}>${esc(h.name)}<small>${esc(short(h.code))}</small></span>
      <span class="ae-count"><span class="ae-num">${h.funds.length}/${n} 只持有</span><span class="ae-bar" style="--n:${n}" aria-hidden="true">${bar}</span></span>
      ${q ? `<p>${h.funds.map((code) => esc(fundName(code))).join("、")}</p>` : ""}</li>`;
  }).join("")}</ul>`;
}

function renderPeriod() {
  const p = current();
  for (const button of document.querySelectorAll("[data-period]")) {
    const on = button.dataset.period === period;
    button.classList.toggle("active", on);
    button.setAttribute("aria-pressed", String(on));
  }
  $("ae-range").textContent = rangeLabel(p);
  $("ae-funds-pill").textContent = `${p.label} · ${p.active} 只有调仓`;
  $("ae-flow").innerHTML = flowMarkup(p);
  $("ae-funds").innerHTML = fundsMarkup(p);
}
function renderAll() {
  $("ae-date").textContent = updatedLabel();
  $("ae-overview").innerHTML = overviewMarkup();
  renderPeriod();
  $("ae-holdings").innerHTML = holdingsMarkup();
}

async function load() {
  try {
    const response = await fetch("/api/activeetf", { credentials: "same-origin" });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401 || payload.code === "login_required") return goLogin();
    if (!response.ok) throw new Error(payload.error || "没加载出来");
    data = payload;
    renderAll();
    $("ae-export").disabled = false;
  } catch (error) {
    for (const id of ["ae-date", "ae-range", "ae-funds-pill"]) $(id).textContent = "—";
    $("ae-overview").innerHTML = failed(error.message || "没加载出来");
    for (const id of ["ae-flow", "ae-funds", "ae-holdings"]) $(id).innerHTML = "";
  }
}

document.querySelector(".ae-periods").addEventListener("click", (event) => {
  const button = event.target.closest("[data-period]");
  if (!button || !data || button.dataset.period === period) return;
  period = button.dataset.period;
  renderPeriod();
});
$("ae-query").addEventListener("input", (event) => {
  query = event.target.value;
  if (data) $("ae-holdings").innerHTML = holdingsMarkup();
});

// ── 导出（长图直接分享 / 下载，小卡先预览）──
let exporting = false;
const footer = () => exportFooter({ title: "Market Emotion · 主动ETF持仓", line: "看基金经理们每天在买什么、卖什么", note: "仅供研究，不构成投资建议。" });
function exportSection(title, markup) {
  const section = document.createElement("section");
  section.className = "card";
  section.innerHTML = `<h2 class="card-title">${esc(title)}</h2>${markup}`;
  return section;
}
const exportOverview = () => exportSection("主动ETF持仓", overviewMarkup());
const exportFlow = () => exportSection(`基金经理在买卖什么 · ${current().label}（${rangeLabel()}）`, flowMarkup());
const exportHoldings = () => { const q = query; query = ""; const s = exportSection("共同持有", holdingsMarkup(10)); query = q; return s; };
async function runExport(kind) {
  closeMenu();
  if (exporting || !data) return;
  exporting = true;
  $("ae-export").disabled = true;
  $("ae-export").setAttribute("aria-busy", "true");
  const date = data.meta.latest || "";
  try {
    toast(kind === "long" ? "正在生成长图…" : "正在生成小卡…");
    await loadImageExporter();
    await withTimeout(prepareExportAssets(), 8000).catch(() => {});
    if (kind === "long") {
      const blob = await renderImage([exportHeader("主动ETF持仓", updatedLabel()), exportOverview(), exportFlow(), exportHoldings(), footer()], { extraClass: "ae-export" });
      await shareOrDownload([{ blob, title: "主动ETF持仓", name: `主动ETF持仓-长图-${date}.png` }], "主动ETF持仓");
      toast("长图已生成");
    } else {
      const cards = [["概览", exportOverview()], ["买卖", exportFlow()], ["共同持有", exportHoldings()]];
      const files = [];
      for (const [i, [title, section]] of cards.entries()) {
        toast(`正在生成小卡 ${i + 1}/${cards.length}…`);
        const blob = await renderImage([exportHeader("主动ETF持仓", updatedLabel()), section, footer()], { extraClass: "ae-export export-card" });
        files.push({ blob, title, name: `主动ETF持仓-${i + 1}-${title}-${date}.png` });
      }
      showGallery(files, { heading: "分享小卡", shareTitle: "主动ETF持仓", onError: (error) => toast(`保存失败：${error.message}`, true) });
      toast(`已生成 ${files.length} 张小卡`);
    }
  } catch (error) {
    toast(`导出失败：${error.message || String(error)}`, true);
  } finally {
    exporting = false;
    $("ae-export").removeAttribute("aria-busy");
    $("ae-export").disabled = !data;
  }
}
function closeMenu() {
  document.querySelector(".ae-share-wrap .export-menu")?.remove();
  $("ae-export").setAttribute("aria-expanded", "false");
}
$("ae-export").addEventListener("click", (event) => {
  event.stopPropagation();
  if (document.querySelector(".ae-share-wrap .export-menu")) return closeMenu();
  const menu = document.createElement("div");
  menu.className = "export-menu";
  menu.setAttribute("role", "menu");
  menu.innerHTML = '<button type="button" role="menuitem" data-kind="long"><b>导出长图</b><small>概览、买卖与共同持有合成一张</small></button><button type="button" role="menuitem" data-kind="card"><b>导出小卡</b><small>三部分各一张</small></button>';
  menu.addEventListener("click", (e) => { const item = e.target.closest("[data-kind]"); if (item) void runExport(item.dataset.kind); });
  $("ae-export").parentElement.append(menu);
  $("ae-export").setAttribute("aria-expanded", "true");
});
document.addEventListener("click", (event) => { if (!event.target.closest(".ae-share-wrap")) closeMenu(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape") { closeMenu(); closeGallery(); } });

load();
