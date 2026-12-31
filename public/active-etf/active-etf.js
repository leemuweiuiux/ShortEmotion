// 主动ETF持仓 /activeetf（2026-12-14 先上 Exp）：读 /api/activeetf（已算好的快照，不调用 Wind）。
// 概览、基金经理在买什么（今日 / 近5日 / 近20日 × 买入 / 卖出，疑似建仓）、风格动向、信号事后表现、
// 各基金调仓明细、共同持有与个股反查；导出长图 / 小卡。页面不展示判断门槛。
import { goLogin, toast } from "/shared/nav-account.js?v=5";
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
let period = "d1";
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
  const quant = data.funds.filter((f) => f.method === "量化").length;
  const c5 = data.buying?.d5?.counts || {};
  const top = data.buying?.d5?.up?.[0];
  return `${top ? `<div class="tone-lead"><span>近5日买得最一致</span><h2 class="tone-title">${esc(top.name)}</h2></div>` : ""}<div class="ae-tiles">
    <div><span>收录基金</span><b class="ae-num">${data.funds.length}<small>只${quant ? `，其中量化 ${quant}` : ""}</small></b></div>
    <div><span>今日有调仓</span><b class="ae-num">${d1?.active ?? 0}<small>只</small></b></div>
    <div><span>近5日多只基金在买</span><b class="ae-num">${c5.multiUp ?? "—"}<small>只股票</small></b></div>
    <div><span>近5日疑似建仓</span><b class="ae-num">${c5.building ?? "—"}<small>只股票</small></b></div>
  </div><p class="ae-note">最新持仓清单：${esc(day(data.meta.latest))}，已记录 ${data.meta.dates} 个交易日。目前收录深市上市的主动 ETF，沪市的稍后加入。</p>`;
}

// ── 基金经理在买什么 ──
let bp = "d5";
let side = "up";
const signed = (v, digits = 2) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}`;
const STYLE_ORDER = { 红利: 0, 价值: 1, 均衡: 2, 成长: 3 };
const fundOrder = () => [...data.funds].sort((a, b) => (a.method === "量化") - (b.method === "量化") || (STYLE_ORDER[a.style] ?? 9) - (STYLE_ORDER[b.style] ?? 9) || a.code.localeCompare(b.code));
const brand = (f) => `${String(f?.name || "").split("ETF").pop()}·${f?.style || ""}${f?.method === "量化" ? "量化" : ""}`;
function dots(item, dir) {
  const movers = new Set(item.funds), against = new Set(item.opposite || []);
  return `<span class="ae-dots" aria-hidden="true">${fundOrder().map((f) => {
    const state = movers.has(f.code) ? dir : against.has(f.code) ? (dir === "up" ? "down" : "up") : data.holdings.some((h) => h.code === item.code && h.funds.includes(f.code)) ? "hold" : "none";
    return `<i class="ae-dot ae-dot-${state}" title="${esc(brand(f))}"></i>`;
  }).join("")}</span>`;
}
function sizeText(item, dir) {
  if (item.size !== null && item.size !== undefined) return `<b class="ae-num">${signed(item.size)}</b><small>个百分点</small>`;
  if (dir === "up" && item.built && item.subjective === 1) return "<b>新建仓</b>";
  if (dir === "down" && item.exited && item.subjective === 1) return "<b>清仓</b>";
  return `<b class="ae-num">持股 ${signed(item.shares * 100, 0)}%</b>`;
}
function buyRow(item, i, dir, period) {
  const word = dir === "up" ? "买" : "卖";
  const sub = item.funds.length - item.subjective;
  const head = `<b class="${dir === "up" ? "ae-up" : "ae-down"}">${item.subjective} 只在${word}</b>${sub ? `<small>（另有量化 ${sub} 只）</small>` : ""}`;
  const time = period === "d1" ? "" : `累计 ${item.days} 天 · 最长连续 ${item.streak} 天`;
  const tags = [
    item.building ? `<span class="ae-chip ae-type">疑似建仓</span>` : "",
    item.building && item.started === false ? '<span class="ae-chip">股价未启动</span>' : "",
    item.building && item.started === true ? '<span class="ae-chip">股价已启动</span>' : "",
    item.built && item.subjective > 1 ? '<span class="ae-chip">有新建仓</span>' : "",
    item.exited && item.subjective > 1 ? '<span class="ae-chip">有清仓</span>' : "",
    item.opposite?.length ? `<span class="ae-chip">${item.opposite.length} 只在${dir === "up" ? "卖" : "买"}</span>` : ""
  ].filter(Boolean).join("");
  const meta = [item.rel !== null && item.rel !== undefined ? `相对大盘 <b class="ae-num">${signed(item.rel * 100, 1)}%</b>` : "", item.industry ? esc(item.industry) : ""].filter(Boolean).join(" · ");
  return `<li><span class="ae-rank ae-num">${i + 1}</span>
    <div class="ae-focus-main"><span class="ae-stock"${stockAttrs(item.code, item.name)}>${esc(item.name)}<small>${esc(short(item.code))}</small></span>
      <div class="ae-breadth">${dots(item, dir)}<span class="ae-who">${head}</span></div>
      ${time ? `<p class="ae-meta">${time}</p>` : ""}
      ${tags ? `<div class="ae-chips">${tags}</div>` : ""}
      ${meta ? `<p class="ae-meta">${meta}</p>` : ""}</div>
    <span class="ae-size ${dir === "up" ? "ae-up" : "ae-down"}">${sizeText(item, dir)}</span></li>`;
}
function buyingMarkup(period = bp, dir = side, limit = 15) {
  const p = data.buying?.[period];
  if (!p) return '<div class="ds-state">数据更新中，稍后再来</div>';
  const list = p[dir].slice(0, limit);
  const range = `${day(p.from)} → ${day(p.to)}${p.short ? "（上市不足 20 个交易日，按上市以来）" : ""}`;
  if (!list.length) return `<p class="ae-note">${range}</p><div class="ds-state">这段时间没有明显的${dir === "up" ? "买入" : "卖出"}</div>`;
  const priced = list.some((item) => item.size !== null && item.size !== undefined);
  return `<p class="ae-note">${range}</p><ol class="ae-focus">${list.map((item, i) => buyRow(item, i, dir, period)).join("")}</ol>
    <p class="ae-legend"><span><i class="ae-dot ae-dot-up"></i>在买</span><span><i class="ae-dot ae-dot-down"></i>在卖</span><span><i class="ae-dot ae-dot-hold"></i>持有未动</span><span><i class="ae-dot ae-dot-none"></i>未持有</span></p>
    <p class="ae-note">${priced ? "右侧是这几只基金平均买卖的金额占基金资产的百分点。" : "股价数据暂缺，右侧先用持股数量的变化表示幅度。"}只有一只基金参与的，幅度够大才列。</p>`;
}
function renderBuying() {
  for (const button of document.querySelectorAll("[data-bp]")) { const on = button.dataset.bp === bp; button.classList.toggle("active", on); button.setAttribute("aria-pressed", String(on)); }
  for (const button of document.querySelectorAll("[data-side]")) { const on = button.dataset.side === side; button.classList.toggle("active", on); button.setAttribute("aria-pressed", String(on)); }
  $("ae-signals").innerHTML = buyingMarkup();
}

// ── 风格动向 ──
function flowsMarkup() {
  const flows = data.flows;
  if (!flows || !flows.rows?.length) return '<div class="ds-state">行业资料补充中，稍后再来</div>';
  const join = (list) => (list.length ? list.map(esc).join("、") : '<span class="ae-wait">—</span>');
  const lines = [
    flows.commonUp.length ? `<li><b>多种风格都在加</b>${join(flows.commonUp)}</li>` : "",
    flows.commonDown.length ? `<li><b>多种风格都在减</b>${join(flows.commonDown)}</li>` : "",
    flows.split.length ? `<li><b>风格之间有分歧</b>${join(flows.split)}</li>` : ""
  ].filter(Boolean).join("");
  return `${lines ? `<ul class="ae-consensus">${lines}</ul>` : ""}
    <table class="ae-flow-table"><thead><tr><th>风格</th><th>在加</th><th>在减</th></tr></thead><tbody>
    ${flows.rows.map((r) => `<tr><td>${esc(r.key)}<small>${r.funds} 只</small></td><td class="ae-up">${join(r.up)}</td><td class="ae-down">${join(r.down)}</td></tr>`).join("")}
    </tbody></table>${flows.coverage < 0.8 ? '<p class="ae-note">部分股票的行业资料还在补充，结果会逐日完整。</p>' : ""}`;
}

// ── 信号事后表现 ──
function trackMarkup() {
  const rows = data.tracking || [];
  const cell = (stat, down) => (stat.n < 5 ? `<span class="ae-wait">记录中${stat.n ? `（${stat.n}）` : ""}</span>`
    : `<b class="ae-num">${Math.round(stat.hit * 100)}%</b><small>${down ? "跑输" : "跑赢"} · 平均超额 ${stat.avg >= 0 ? "+" : "−"}${Math.abs(stat.avg * 100).toFixed(1)}%</small>`);
  return `<table class="ae-track-table"><thead><tr><th>信号</th><th>已记录</th><th>5 日后</th><th>20 日后</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${esc(({ build: "疑似建仓", buy: "多只基金买入", sell: "多只基金卖出" })[r.group] || r.group)}</td><td class="ae-num">${r.logged}</td><td>${cell(r.t5, r.group === "sell")}</td><td>${cell(r.t20, r.group === "sell")}</td></tr>`).join("")}
    </tbody></table><p class="ae-note">多只基金卖出看的是之后有没有跑输大盘。不到 5 次时只记录，先不算比例。</p>`;
}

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
    return `<details class="ae-fund"><summary><b>${esc(info.name || f.code)}<small>${esc(short(f.code))} · ${esc(info.style || "")}${info.method === "量化" ? " · 量化" : ""} · 持股 ${info.count ?? "—"} 只</small></b>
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
  $("ae-funds-pill").textContent = p.from ? `${day(p.from)} → ${day(p.to)} · ${p.active} 只有调仓` : "—";
  $("ae-funds").innerHTML = fundsMarkup(p);
}
function renderAll() {
  $("ae-date").textContent = updatedLabel();
  $("ae-overview").innerHTML = overviewMarkup();
  $("ae-signal-pill").textContent = data.meta.priceDay ? `股价截至 ${day(data.meta.priceDay)}` : `持仓 ${day(data.meta.latest)}`;
  renderBuying();
  $("ae-flows").innerHTML = flowsMarkup();
  $("ae-track").innerHTML = trackMarkup();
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
    for (const id of ["ae-date", "ae-signal-pill", "ae-funds-pill"]) $(id).textContent = "—";
    $("ae-overview").innerHTML = failed(error.message || "没加载出来");
    for (const id of ["ae-signals", "ae-flows", "ae-track", "ae-funds", "ae-holdings"]) $(id).innerHTML = "";
  }
}

document.querySelector(".ae-sides").addEventListener("click", (event) => {
  const button = event.target.closest("[data-side]");
  if (!button || !data) return;
  side = button.dataset.side;
  renderBuying();
});
document.querySelector(".ae-bperiods").addEventListener("click", (event) => {
  const button = event.target.closest("[data-bp]");
  if (!button || !data) return;
  bp = button.dataset.bp;
  renderBuying();
});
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
function exportSection(title, markup, tone = "") {
  const section = document.createElement("section");
  section.className = `card${tone}`;
  section.innerHTML = `<h2 class="card-title">${esc(title)}</h2>${markup}`;
  return section;
}
const exportOverview = () => exportSection("主动ETF持仓", overviewMarkup(), " tone-hero");
const exportSignals = () => exportSection(`基金经理在买什么 · ${data.buying?.[bp]?.label || ""}`, buyingMarkup(bp, "up", 10));
const exportCuts = () => exportSection(`基金经理在卖什么 · ${data.buying?.[bp]?.label || ""}`, buyingMarkup(bp, "down", 10));
const exportFlows = () => exportSection("风格动向 · 近5日", flowsMarkup());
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
      const blob = await renderImage([exportHeader("主动ETF持仓", updatedLabel()), exportOverview(), exportSignals(), exportCuts(), exportFlows(), exportHoldings(), footer()], { extraClass: "ae-export" });
      await shareOrDownload([{ blob, title: "主动ETF持仓", name: `主动ETF持仓-长图-${date}.png` }], "主动ETF持仓");
      toast("长图已生成");
    } else {
      const cards = [["概览", exportOverview()], ["在买什么", exportSignals()], ["在卖什么", exportCuts()], ["风格动向", exportFlows()]];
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
  menu.innerHTML = '<button type="button" role="menuitem" data-kind="long"><b>导出长图</b><small>概览、在买 / 在卖什么、风格动向与共同持有合成一张</small></button><button type="button" role="menuitem" data-kind="card"><b>导出小卡</b><small>概览、在买、在卖、风格动向各一张</small></button>';
  menu.addEventListener("click", (e) => { const item = e.target.closest("[data-kind]"); if (item) void runExport(item.dataset.kind); });
  $("ae-export").parentElement.append(menu);
  $("ae-export").setAttribute("aria-expanded", "true");
});
document.addEventListener("click", (event) => { if (!event.target.closest(".ae-share-wrap")) closeMenu(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape") { closeMenu(); closeGallery(); } });

load();
