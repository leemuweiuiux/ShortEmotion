// 主动ETF持仓 /activeetf（2026-12-14 先上 Exp）：读 /api/activeetf（已算好的快照，不调用 Wind）。
// 概览、值得留意的调仓（持续加仓 / 单日大幅 / 持续减仓，带风格与信号类型）、风格动向、信号事后表现、
// 各基金调仓明细、共同持有与个股反查；导出长图 / 小卡。页面不展示判断门槛。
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
  const sig = data.signals || {};
  const len = (k) => (sig[k] || []).length;
  return `<div class="ae-tiles">
    <div><span>收录基金</span><b class="ae-num">${data.funds.length}<small>只${quant ? `，其中量化 ${quant}` : ""}</small></b></div>
    <div><span>今日有调仓</span><b class="ae-num">${d1?.active ?? 0}<small>只</small></b></div>
    <div><span>持续加仓的股票</span><b class="ae-num">${len("accumulating") + len("running")}<small>只</small></b></div>
    <div><span>持续减仓的股票</span><b class="ae-num">${len("trimming")}<small>只</small></b></div>
  </div><p class="ae-note">最新持仓清单：${esc(day(data.meta.latest))}，已记录 ${data.meta.dates} 个交易日。目前收录深市上市的主动 ETF，沪市的稍后加入。</p>`;
}

// ── 值得留意的调仓 ──
const GROUP_INFO = {
  accumulating: ["持续加仓 · 股价未启动", "有基金连续几天加码，股价还没明显跑赢大盘。"],
  running: ["持续加仓 · 股价已启动", "有基金连续几天加码，股价已经先走了一段，留意是否追高。"],
  single: ["单日大幅加仓", "今天一次买了不少，之前没有连续买。"],
  trimming: ["持续减仓", "有基金连续几天减码，可能正在撤出。"]
};
const TYPE_HINT = {
  up: { 跨风格: "不同风格的基金都在加，共识较强", 红利: "只有红利型在加，可能与分红预期有关", 价值: "只有价值型在加，可能看中估值偏低", 均衡: "", 成长: "只有成长型在加，可能看好景气", 量化: "只有量化基金在动，多为模型调整，参考性较低", 分歧: "有的风格在加、有的在减，看法不一" },
  down: { 跨风格: "不同风格的基金都在减，共识较强", 红利: "只有红利型在减，可能分红吸引力下降", 价值: "只有价值型在减，可能估值已经到位", 均衡: "", 成长: "只有成长型在减", 量化: "只有量化基金在动，多为模型调整，参考性较低", 分歧: "有的风格在减、有的在加，看法不一" }
};
const TYPE_LABEL = { 跨风格: "跨风格共识", 红利: "红利型", 价值: "价值型", 均衡: "均衡型", 成长: "成长型", 量化: "仅量化", 分歧: "风格分歧" };
const pp = (v) => (v === null || v === undefined ? null : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}`);
const relText = (v, down) => (v === null || v === undefined ? "股价待更新"
  : `${down ? "开始减仓以来" : "开始加仓以来"}${v >= 0 ? "跑赢" : "落后"}大盘 <b class="ae-num">${Math.abs(v * 100).toFixed(1)}%</b>`);
// 参与的基金：公司简称（名称里「ETF」后面的部分），量化基金另外标出
function fundTags(codes) {
  return codes.map((code) => {
    const f = data.funds.find((item) => item.code === code);
    const brand = String(f?.name || code).split("ETF").pop() || code;
    return `<span class="ae-chip">${esc(brand)} · ${esc(f?.style || "")}${f?.method === "量化" ? "量化" : ""}</span>`;
  }).join("");
}
function signalRow(item) {
  const down = item.group === "trimming";
  const word = down ? "减仓" : "加仓";
  const main = item.group === "single" ? (item.newPosition ? "今日新进" : "今日大幅加仓") : `连续 ${item.days} 天${word}`;
  const size = [pp(item.today) !== null ? `今日 <b class="ae-num">${pp(item.today)}</b>` : "",
    pp(item.week) !== null ? `近5日 <b class="ae-num">${pp(item.week)}</b>` : ""].filter(Boolean).join(" · ");
  const meta = [size ? `${word}幅度 ${size} 个百分点` : "", relText(item.rel, down), item.peakToday && item.group !== "single" ? `<span class="ae-flag">今天${down ? "减" : "加"}得最多</span>` : "", item.industry ? esc(item.industry) : ""].filter(Boolean).join(" · ");
  const hint = TYPE_HINT[down ? "down" : "up"][item.type] || "";
  return `<li>
    <div class="ae-sig-head"><span class="ae-stock"${stockAttrs(item.code, item.name)}>${esc(item.name)}<small>${esc(short(item.code))}</small></span>
      <span class="ae-count"><span class="${down ? "ae-down" : "ae-up"}">${main}</span><small>${item.funds.length} 只基金</small></span></div>
    <div class="ae-chips"><span class="ae-chip ae-type ae-type-${esc(item.type)}">${esc(TYPE_LABEL[item.type] || item.type)}</span>${fundTags(item.funds)}</div>
    <p class="ae-meta">${meta}</p>
    ${hint ? `<p class="ae-hint">${esc(hint)}</p>` : ""}
  </li>`;
}
function signalsMarkup(groups = ["accumulating", "running", "single", "trimming"], limit = 5) {
  const sig = data.signals;
  if (!sig) return '<div class="ds-state">数据更新中，稍后再来</div>';
  return groups.map((key) => {
    const [title, desc] = GROUP_INFO[key];
    const list = sig[key] || [];
    return `<div class="ae-group"><h3>${esc(title)}<span class="ae-num">${list.length}</span></h3><p class="ae-group-desc">${esc(desc)}</p>
      ${list.length ? `<ol class="ae-sigs">${list.slice(0, limit).map(signalRow).join("")}</ol>` : '<div class="ae-empty">最近没有</div>'}
      ${list.length > limit ? `<details class="ae-more"><summary>再看 ${list.length - limit} 只</summary><ol class="ae-sigs">${list.slice(limit).map(signalRow).join("")}</ol></details>` : ""}</div>`;
  }).join("");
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
    ${rows.map((r) => `<tr><td>${esc(GROUP_INFO[r.group]?.[0] || r.group)}</td><td class="ae-num">${r.logged}</td><td>${cell(r.t5, r.group === "trimming")}</td><td>${cell(r.t20, r.group === "trimming")}</td></tr>`).join("")}
    </tbody></table><p class="ae-note">持续减仓看的是之后有没有跑输大盘。样本少于 5 次时只记录，不算比例。</p>`;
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
  $("ae-signal-pill").textContent = data.meta.priceDay ? `股价截至 ${day(data.meta.priceDay)}` : "近5日";
  $("ae-signals").innerHTML = signalsMarkup();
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
const exportSignals = () => exportSection("值得留意的调仓", signalsMarkup(undefined, 8));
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
      const blob = await renderImage([exportHeader("主动ETF持仓", updatedLabel()), exportOverview(), exportSignals(), exportFlows(), exportHoldings(), footer()], { extraClass: "ae-export" });
      await shareOrDownload([{ blob, title: "主动ETF持仓", name: `主动ETF持仓-长图-${date}.png` }], "主动ETF持仓");
      toast("长图已生成");
    } else {
      const cards = [["概览", exportOverview()], ["持续加仓", exportSection("持续加仓", signalsMarkup(["accumulating", "running"], 8))], ["单日大幅与持续减仓", exportSection("单日大幅加仓与持续减仓", signalsMarkup(["single", "trimming"], 8))], ["风格动向", exportFlows()]];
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
  menu.innerHTML = '<button type="button" role="menuitem" data-kind="long"><b>导出长图</b><small>概览、调仓信号、风格动向与共同持有合成一张</small></button><button type="button" role="menuitem" data-kind="card"><b>导出小卡</b><small>概览、持续加仓、减仓、风格动向各一张</small></button>';
  menu.addEventListener("click", (e) => { const item = e.target.closest("[data-kind]"); if (item) void runExport(item.dataset.kind); });
  $("ae-export").parentElement.append(menu);
  $("ae-export").setAttribute("aria-expanded", "true");
});
document.addEventListener("click", (event) => { if (!event.target.closest(".ae-share-wrap")) closeMenu(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape") { closeMenu(); closeGallery(); } });

load();
