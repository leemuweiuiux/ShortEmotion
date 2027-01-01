// 事件看板 /events（2026-12-01 自 lfjDashboard 事件看板20261130 移植，先上 Exp）：
// 读 /api/events（每个交易日盘后的快照，不调用 Wind）。候选事件只在管理后台登记，这里只显示已登记的事件。
// 与原版相比：去掉「刷新」与候选事件区；不显示取数口径说明；个股点名称可加自选 / 个股分析；加长图与小卡导出。
import { goLogin, toast } from "/shared/nav-account.js?v=6";
import { asofLabel, renderAsof } from "/shared/local-time.js?v=3";
import { stockAttrs } from "/shared/stock-actions.js?v=2";
import { loadImageExporter } from "/shared/export-loader.js?v=3";
import { exportHeader, exportFooter, prepareExportAssets, renderImage, shareOrDownload, showGallery, closeGallery, withTimeout } from "/shared/export-image.js?v=4";

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
const ok = (value) => value != null && value !== "" && Number.isFinite(Number(value));
const fmtPct = (value) => (ok(value) ? `${value > 0 ? "+" : ""}${Number(value).toFixed(2)}%` : "—");
const dirClass = (value) => (ok(value) ? (value > 0 ? "up" : value < 0 ? "down" : "") : "");

let data = null;
const evAsof = () => ({ at: data?.generatedAt, day: data?.day, closed: true });

const TABS = [
  { key: "chain", label: "产业链拆解" },
  { key: "stocks", label: "个股地图" },
  { key: "watch", label: "跟踪信号" }
];
// 日历事件有明确会期、产业链事件是持续演绎，时间语义不同，分开看。组内沿用快照的阶段顺序。
const GROUPS = [
  { key: "calendar", title: "日历事件", desc: "有明确会期的政策与会议", match: (card) => Boolean(card.endDate) },
  { key: "chain", title: "产业链事件", desc: "持续演绎的产业主题", match: (card) => !card.endDate }
];
const METRICS = [
  ["total", "跟踪事件", "日历 + 产业链"],
  ["spread", "发酵扩散", "资金正在扩散"],
  ["land", "催化落地", "事件已发生"],
  ["verify", "兑现/证伪", "趋势走弱"]
];

function summaryMarkup() {
  const summary = data.summary || {};
  const byPhase = summary.byPhase || {};
  return METRICS.map(([key, label, note]) => `<article class="ev-metric"><span>${label}</span><strong>${key === "total" ? summary.total ?? "—" : byPhase[key] || 0}</strong><small>${note}</small></article>`).join("");
}

const trackMarkup = (process = []) => `<div class="ev-track">${process.map((node) => `<div class="ev-node ${esc(node.state)}"><div class="ev-node-label">${esc(node.label)}</div></div>`).join("")}</div>`;

function factsMarkup(card) {
  const q = card.quote || {};
  const v = card.valuation || {};
  const quoteNote = q.ok ? `20日 ${fmtPct(q.change20d)} · 回撤 ${fmtPct(q.drawdown)}` : "暂无行情";
  const valValue = v.ok && ok(v.pePercentile) ? `${Number(v.pePercentile).toFixed(0)}%` : "—";
  const valNote = v.ok ? `PE中位 ${v.peMedian ?? "—"} · ${v.level?.label || ""}` : "暂无估值";
  const valClass = v.ok && v.level ? `ev-val-${v.level.key}` : "ev-val-unknown";
  return `<div class="ev-facts">
    <div class="ev-fact"><span>题材指数</span><b class="${dirClass(q.changePct)}">${q.ok ? fmtPct(q.changePct) : "—"}</b><small>${esc(quoteNote)}</small></div>
    <div class="ev-fact"><span>PE 分位</span><b class="${valClass}">${valValue}</b><small>${esc(valNote)}</small></div>
    <div class="ev-fact"><span>阶段把握度</span><b>${Math.round((card.phase?.confidence || 0) * 100)}%</b><small>${esc(card.indexName || "")}</small></div>
  </div>`;
}

// 温度计：0-100 进度条；无数据时不填充并标「待接入」，避免把「没数据」读成「进度为零」
function gauge(progress, tone) {
  const known = progress != null;
  const width = known ? Math.max(2, Math.min(100, progress)) : 0;
  return `<div class="ev-gauge${known ? "" : " ev-gauge-empty"}"><div class="ev-gauge-fill ev-gauge-${esc(tone || "warm")}" style="width:${width}%"></div></div>`;
}
function variableMarkup(variable) {
  const pct = variable.progress != null ? `<b class="ev-var-pct">${variable.progress}%</b>` : '<b class="ev-var-pct ev-var-pct-empty">待接入</b>';
  return `<div class="ev-var"><div class="ev-var-head"><span class="ev-var-name">${esc(variable.name)}</span><span class="ev-var-status ev-status-${esc(variable.status || "pending")}">${esc(variable.statusLabel || "待接入")}</span>${pct}</div>${gauge(variable.progress, variable.status || "warm")}${variable.what ? `<div class="ev-var-what">${esc(variable.what)}</div>` : ""}${variable.directionLabel ? `<div class="ev-var-dir">判读：${esc(variable.directionLabel)}</div>` : ""}</div>`;
}
function chainPane(card, hidden) {
  const chain = (card.chain || []).map((link) => {
    const head = link.progress != null ? `<span class="ev-link-pct">${link.progress}%</span>` : '<span class="ev-link-pct ev-link-pct-empty">待接入</span>';
    return `<div class="ev-link"><div class="ev-link-top"><span class="ev-link-name">${esc(link.name)}</span>${head}</div>${gauge(link.progress, "warm")}<div class="ev-chain-vars">${(link.variables || []).map(variableMarkup).join("")}</div></div>`;
  }).join("");
  return `<div class="ev-pane" data-pane="chain"${hidden}><div class="ev-detail-title">产业链拆解</div><div class="ev-chain">${chain || '<div class="ev-empty">暂未拆解产业链</div>'}</div></div>`;
}
function stocksPane(card, hidden) {
  const block = card.stocks;
  const title = '<div class="ev-detail-title">高相关个股</div>';
  if (!block?.ok || !block.stocks?.length) return `<div class="ev-pane ev-stocks" data-pane="stocks"${hidden}>${title}<div class="ev-stock-empty">个股数据暂缺，数据恢复后自动填充</div></div>`;
  const rows = block.stocks.map((stock) => {
    const change = ok(stock.change5d) ? `<span class="${stock.change5d >= 0 ? "up" : "down"}">${fmtPct(stock.change5d)}</span>` : "—";
    return `<tr><td class="ev-stock-name"${stockAttrs(stock.code, stock.name)}>${esc(stock.name)}<span class="ev-stock-code">${esc(stock.code)}</span></td><td><span class="ev-role ev-role-${esc(stock.role?.key)}">${esc(stock.role?.label || "")}</span></td><td class="num">${esc(stock.last ?? "—")}</td><td class="num">${change}</td></tr>`;
  }).join("");
  return `<div class="ev-pane ev-stocks" data-pane="stocks"${hidden}>${title}<div class="ev-stock-scroll"><table class="ev-stock-table"><thead><tr><th>名称</th><th>角色</th><th>现价</th><th>5日</th></tr></thead><tbody>${rows}</tbody></table></div>${block.partial ? '<div class="ev-stock-note">部分个股行情稍后更新</div>' : ""}</div>`;
}
// 跟踪信号 = 新闻证据 + 下一步验证信号
function watchPane(card, hidden) {
  const news = card.news || {};
  const newsBlock = news.sentences?.length
    ? `<div class="ev-news"><div class="ev-detail-title">新闻证据${news.heat != null ? ` · 热度 ${esc(news.heat)}` : ""}</div>${news.sentences.map((line) => `<div class="ev-news-item">${esc(line)}</div>`).join("")}</div>`
    : "";
  const watch = (card.watch || []).map((item, index) => {
    const name = typeof item === "string" ? item : item.name;
    const metric = typeof item === "string" ? "" : item.metric;
    const current = typeof item === "string" ? "" : item.current;
    return `<div class="ev-watch-item"><i>${index + 1}</i><div class="ev-watch-body"><div class="ev-watch-name">${esc(name)}</div>${metric ? `<div class="ev-watch-metric">${esc(metric)}</div>` : ""}${current ? `<div class="ev-watch-current">当前：${esc(current)}</div>` : ""}</div></div>`;
  }).join("");
  if (!newsBlock && !watch) return `<div class="ev-pane" data-pane="watch"${hidden}><div class="ev-empty">暂无跟踪信号</div></div>`;
  return `<div class="ev-pane" data-pane="watch"${hidden}>${newsBlock}${watch ? `<div class="ev-watch"><div class="ev-detail-title">下一步验证信号</div><div class="ev-watch-list">${watch}</div></div>` : ""}</div>`;
}

// 时间距离：日历事件看「距开幕 / 已闭幕」，产业链事件看「已运行」
function timeDistance(card) {
  const phase = card.phase || {};
  if (card.endDate) {
    if (phase.daysToStart != null && phase.daysToStart > 0) return `距开幕 ${phase.daysToStart} 天`;
    if (phase.daysAfter != null) return `已闭幕 ${phase.daysAfter} 天`;
    return "会期内";
  }
  if (phase.daysElapsed != null && phase.daysElapsed >= 0) return `已运行 ${phase.daysElapsed} 天`;
  return "";
}

/** 单张事件卡。expanded=true（导出）时三块内容全部展开、不画切换按钮。 */
function cardMarkup(card, { expanded = false } = {}) {
  const phase = card.phase || {};
  const reason = phase.reason ? `<div class="ev-reason"><b>${esc(phase.label)}</b> · ${esc(phase.reason)}</div>` : "";
  const dateText = card.endDate ? `${card.startDate} ~ ${card.endDate}` : card.startDate;
  const distance = timeDistance(card);
  const hidden = expanded ? "" : " hidden";
  return `<article class="ev-card" data-id="${esc(card.id)}" style="--ev-color:${esc(card.typeColor)}">
    <div class="ev-card-head"><div class="ev-card-title"><h3><span class="ev-type">${esc(card.typeLabel)}</span>${esc(card.title)}</h3><div class="ev-sub">${esc(card.theme)} · ${esc(card.indexName)} · ${esc(dateText)}</div></div>
      <div class="ev-badges">${distance ? `<span class="ev-distance">${esc(distance)}</span>` : ""}<span class="ev-phase-badge">${esc(phase.label)}</span></div></div>
    ${trackMarkup(card.process)}${factsMarkup(card)}${reason}
    ${expanded ? "" : `<div class="ev-tabs">${TABS.map((tab) => `<button class="ev-tab" type="button" data-tab="${tab.key}" aria-expanded="false">${tab.label}</button>`).join("")}</div>`}
    <div class="ev-detail">${chainPane(card, hidden)}${stocksPane(card, hidden)}${watchPane(card, hidden)}</div>
  </article>`;
}

function groupMarkup(group, cards, options) {
  if (!cards.length) return "";
  return `<div class="ev-group" data-group="${group.key}"><div class="ev-group-head"><h2>${group.title}<span class="ev-group-count">${cards.length}</span></h2><p>${group.desc}</p></div><div class="ev-group-list">${cards.map((card) => cardMarkup(card, options)).join("")}</div></div>`;
}

// 结论区：先说正在发酵的事件；没有时说最近要到来的一件
function renderLead() {
  const cards = data.cards || [];
  const coming = cards.filter((card) => card.phase?.daysToStart > 0).sort((a, b) => a.phase.daysToStart - b.phase.daysToStart)[0];
  const card = cards.find((item) => item.phase?.label === "发酵扩散") || coming;
  $("ev-lead").hidden = !card;
  if (card) $("ev-lead").innerHTML = `<span>${esc(card === coming ? "下一件" : "正在发酵")}</span><h2 class="tone-title">${esc(card.title)}</h2><p>${esc([card.phase?.label, timeDistance(card), card.theme].filter(Boolean).join(" · "))}</p>`;
}

function render() {
  renderAsof($("ev-date"), evAsof());
  $("ev-summary").innerHTML = summaryMarkup();
  renderLead();
  const cards = data.cards || [];
  $("ev-export").disabled = !cards.length;
  $("ev-list").innerHTML = cards.length
    ? GROUPS.map((group) => groupMarkup(group, cards.filter(group.match))).join("")
    : '<div class="ev-empty">暂无事件</div>';
}

// 三个入口：默认收起，点开对应面板，再点同一个收起
$("ev-list").addEventListener("click", (event) => {
  const target = event.target.closest(".ev-tab");
  if (!target) return;
  const card = target.closest(".ev-card");
  const collapse = target.classList.contains("is-active");
  for (const tab of card.querySelectorAll(".ev-tab")) {
    const active = !collapse && tab === target;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-expanded", String(active));
  }
  for (const pane of card.querySelectorAll(".ev-pane")) pane.hidden = collapse || pane.dataset.pane !== target.dataset.tab;
});

async function load() {
  try {
    const response = await fetch("/api/events", { credentials: "same-origin" });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401 || payload.code === "login_required") return goLogin();
    if (!response.ok) throw new Error(payload.error || "暂时无法读取");
    data = payload;
    render();
  } catch (error) {
    $("ev-date").textContent = "—";
    $("ev-list").innerHTML = `<div class="ev-empty">${esc(error.message || "暂时无法读取")}</div>`;
  }
}

// ── 导出（长图直接分享/下载，小卡先预览）──
// 长图：概览 + 全部事件（三块内容展开）；小卡：概览一张，落地 / 发酵中的事件各一张（最多 6 张）
let exporting = false;
const CARD_LIMIT = 6;
const footer = () => exportFooter({ title: "Market Emotion · 事件看板", line: "重大会议、政策与产业链事件的进程跟踪", note: "仅供研究，不构成投资建议。" });
function exportSection(title, markup, tone = "") {
  const section = document.createElement("section");
  section.className = `card${tone}`;
  section.innerHTML = (title ? `<h2 class="card-title">${esc(title)}</h2>` : "") + markup;
  return section;
}
const overviewMarkup = () => `<div class="ev-summary">${summaryMarkup()}</div>`;
const exportCards = () => {
  const cards = data.cards || [];
  const active = cards.filter((card) => card.phase?.key === "spread" || card.phase?.key === "land");
  return (active.length ? active : cards).slice(0, CARD_LIMIT);
};
function buildLong() {
  const cards = data.cards || [];
  return [
    exportHeader("事件看板", `${asofLabel(evAsof())} · ${cards.length} 个事件`),
    exportSection("今日概览", overviewMarkup(), " tone-hero"),
    ...GROUPS.map((group) => {
      const list = cards.filter(group.match);
      return list.length ? exportSection(group.title, `<div class="ev-group-list">${list.map((card) => cardMarkup(card, { expanded: true })).join("")}</div>`) : null;
    }).filter(Boolean),
    footer()
  ];
}
function buildCards() {
  return [
    { title: "今日概览", section: exportSection("", overviewMarkup(), " tone-hero") },
    ...exportCards().map((card) => ({ title: card.title, section: exportSection("", cardMarkup(card, { expanded: true })) }))
  ];
}
async function runExport(kind) {
  closeMenu();
  if (exporting || !data) return;
  exporting = true;
  $("ev-export").disabled = true;
  $("ev-export").setAttribute("aria-busy", "true");
  const date = data.day || "";
  try {
    toast(kind === "long" ? "正在生成长图…" : "正在生成小卡…");
    await loadImageExporter();
    await withTimeout(prepareExportAssets(), 8000).catch(() => {});
    if (kind === "long") {
      const blob = await renderImage(buildLong(), { extraClass: "ev-export" });
      await shareOrDownload([{ blob, title: "事件看板", name: `事件看板-长图-${date}.png` }], "事件看板");
      toast("长图已生成");
    } else {
      const cards = buildCards();
      const files = [];
      for (const [i, { title, section }] of cards.entries()) {
        toast(`正在生成小卡 ${i + 1}/${cards.length}…`);
        const blob = await renderImage([exportHeader(`事件看板 · ${title}`, asofLabel(evAsof())), section, footer()], { extraClass: "ev-export export-card" });
        files.push({ blob, title, name: `事件看板-${i + 1}-${title}-${date}.png` });
      }
      showGallery(files, { heading: "分享小卡", shareTitle: "事件看板", onError: (error) => toast(`保存失败：${error.message}`, true) });
      toast(`已生成 ${files.length} 张小卡`);
    }
  } catch (error) {
    toast(`导出失败：${error.message || String(error)}`, true);
  } finally {
    exporting = false;
    $("ev-export").removeAttribute("aria-busy");
    $("ev-export").disabled = !data?.cards?.length;
  }
}
function closeMenu() {
  document.querySelector(".ev-share-wrap .export-menu")?.remove();
  $("ev-export").setAttribute("aria-expanded", "false");
}
$("ev-export").addEventListener("click", (event) => {
  event.stopPropagation();
  if (document.querySelector(".ev-share-wrap .export-menu")) return closeMenu();
  const menu = document.createElement("div");
  menu.className = "export-menu";
  menu.setAttribute("role", "menu");
  menu.innerHTML = '<button type="button" role="menuitem" data-kind="long"><b>导出长图</b><small>概览与全部事件（含产业链、个股、跟踪信号），合成一张</small></button><button type="button" role="menuitem" data-kind="card"><b>导出小卡</b><small>概览一张，落地 / 发酵中的事件各一张</small></button>';
  menu.addEventListener("click", (e) => { const item = e.target.closest("[data-kind]"); if (item) void runExport(item.dataset.kind); });
  $("ev-export").parentElement.append(menu);
  $("ev-export").setAttribute("aria-expanded", "true");
});
document.addEventListener("click", (event) => { if (!event.target.closest(".ev-share-wrap")) closeMenu(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape") { closeMenu(); closeGallery(); } });

load();
