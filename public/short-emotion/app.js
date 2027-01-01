import { renderPicks } from "/shared/tactic-picks.js?v=2";
import { showUnlockSuccess } from "/shared/unlock-toast.js?v=2";
import { stockAttrs } from "/shared/stock-actions.js?v=2";
import { linkageCorrelationLabel } from "/shared/linkage-correlation.js?v=2";
import {loadImageExporter} from '/shared/export-loader.js?v=3';
import { localTimeLabel, asofLabel, renderAsof } from "/shared/local-time.js?v=3";
import { updateNavPoints } from "/shared/nav-points.js?v=5";
import { showPointsShortage } from "/shared/points-shortage.js?v=2";
import { foldList, unfoldForExport } from "/shared/fold-list.js?v=2";
import { prepareTimelineForExport } from "./export-svg.js?v=3";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
let data = null;
let anomalyData = null;
let anomalyFilter = "all";
let requestedTheme = new URLSearchParams(location.search).get("theme");
let timelineMode = "intraday";
let toastTimer = null;

// ── 市场：A股（/shortemotion/cn；旧地址 /cn、/cn-short-emotion 等会跳转过来）──
const MARKET = "cn";
const MARKETS = {
  cn: {
    label: "A股",
    pulseTitle: "A股短线情绪",
    indexLabel: "全A涨跌幅",
    indexPrefix: "全A",
    indexCode: "881001.WI",
    amountLabel: "两市成交额",
    amountNote: "",
    themeTitle: "题材热度排名",
    themePill: "A股概念板块",
    themesTab: "题材异动",
    breadthTitle: "市场广度",
    anomalyTitle: "当日题材异动",
    anomalyDesc: "相似分支先归并为父题材，再按涨停、批量拉升与消息催化筛选高价值方向。",
    emptyThemes: "概念排名暂未更新，交易时段再来看看。",
    // 盘中曲线：09:30–11:30、13:00–15:00（午休压缩掉，11:30 与 13:00 在同一位置）
    sessions: [[570, 690], [780, 900]],
    slotsWide: [[570, "09:30"], [630, "10:30"], [690, "11:30｜13:00"], [840, "14:00"], [900, "15:00"]],
    slotsNarrow: [[570, "09:30"], [690, "11:30｜13:00"], [900, "15:00"]]
  }
};
const CFG = MARKETS[MARKET];

function applyMarketCopy() {
  setText("#pulse-title", CFG.pulseTitle);
  setText("#index-label", CFG.indexLabel);
  setText("#index-level", CFG.indexCode);
  setText("#amount-label", CFG.amountLabel);
  setText("#amount-note", CFG.amountNote);
  setText("#theme-title", CFG.themeTitle);
  setText("#theme-pill", CFG.themePill);
  setText("#themes-tab", CFG.themesTab);
  setText("#breadth-title", CFG.breadthTitle);
  setText("#breadth-tab", CFG.breadthTitle);
  setText("#anomaly-title", CFG.anomalyTitle);
  setText("#anomaly-desc", CFG.anomalyDesc);
}

const isEmbedded = new URLSearchParams(window.location.search).get("embed") === "1";
if (isEmbedded) {
  document.body.classList.add("embed");
  document.documentElement.classList.add("embed-root");
}

function reportEmbedHeight() {
  if (!isEmbedded || window.parent === window) return;
  const height = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
  window.parent.postMessage({ type: "emotion-workbench-height", height }, "*");
}

if (isEmbedded && "ResizeObserver" in window) {
  new ResizeObserver(reportEmbedHeight).observe(document.body);
  window.addEventListener("load", reportEmbedHeight);
}

const dimensionNames = { breadth: "市场广度", limits: "极端反馈", ladder: "连板梯队", profit: "赚钱效应", themes: "题材聚焦", liquidity: "成交环境" };
const statusNames = { direct: "实时", derived: "推算", limited: "部分", error: "暂缺" };

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
}

function formatNumber(value) {
  return value != null && value !== "" && Number.isFinite(Number(value)) ? Number(value).toLocaleString("zh-CN") : "—";
}

function formatPct(value, digits = 2) {
  if (value == null) return "\u2014";
  if (!Number.isFinite(Number(value))) return "—";
  const number = Number(value);
  return `${number > 0 ? "+" : ""}${number.toFixed(digits)}%`;
}

function compactAmount(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  if (Math.abs(number) >= 1e12) return `${(number / 1e12).toFixed(2)}万亿`;
  if (Math.abs(number) >= 1e8) return `${(number / 1e8).toFixed(0)}亿`;
  return number.toLocaleString("zh-CN");
}

function signClass(value) {
  return Number(value) > 0 ? "up-text" : Number(value) < 0 ? "down-text" : "";
}

// 所有数据来自定时任务写入的快照（节奏见 api/_lib/short-emotion/schedule.js），页面不直接调用 Wind。
const API_BASE = "/api/short-emotion";

// fresh=true：刚完成一次刷新，跳过 CDN 与服务端缓存，直接读数据分支最新提交。
let readFresh = false;
// 页面不标注数据供应商：旧快照或新闻来源里残留的「Wind」「万得」字样在显示时去掉。
function plain(text, fallback = "") {
  const output = String(text ?? "")
    .replace(/(?:万得|萬得)\s*/g, "")
    .replace(/Wind\s*(?:MCP|AI Fin Market)?\s*/gi, "")
    .replace(/^[\s·:：、，,（(]+|[\s·:：、，,）)]+$/g, "")
    .trim();
  return output || fallback;
}

async function api(resource, { fresh = readFresh } = {}) {
  const extra = fresh ? `&fresh=1&t=${Date.now()}` : "";
  const response = await fetch(`${API_BASE}?market=${MARKET}&resource=${encodeURIComponent(resource)}${extra}`, { headers: { Accept: "application/json" }, cache: fresh ? "no-store" : "default" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (payload.code === "login_required") goLogin();
    throw Object.assign(new Error(payload.error || `请求失败 (${response.status})`), { code: payload.code });
  }
  return payload;
}

// 登录已失效（例如在别的设备退出、或超过 90 天没打开）：回到登录页，登录后回到这里。
function goLogin() {
  location.replace(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
}


function toast(message, error = false) {
  const element = $("#toast");
  element.textContent = message;
  element.className = `toast show${error ? " error" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.className = "toast"; }, 3200);
}

function setText(selector, value) {
  const element = $(selector);
  if (element) element.textContent = value;
}

function emotionAsof() {
  const closed = Boolean(data.endOfDay || data.offSession || /\s(1[5-9]|2\d):\d{2}/.test(String(data.quoteTime || "")));
  return { at: data.storedAt || data.capturedAt || data.quoteTime, closed, partial: data.partial };
}

function renderHeader() {
  if (refreshRun.active) return; // 更新中由 renderRefreshState 接管状态条
  const info = renderAsof($("#connection"), emotionAsof(), { fallback: "未返回更新时间", plain: true });
  $("#connection-dot").className = info?.live && !data.partial ? "status-dot ok" : "status-dot";
  setText("#quote-time", "");
  reportToolbarState({ connection: $("#connection").textContent, quoteTime: "", partial: data.partial });
}

function reportToolbarState(overrides = {}) {
  if (!isEmbedded || window.parent === window) return;
  window.parent.postMessage({ type: "emotion-toolbar-state", connection: data?.partial ? "部分数据未更新" : "数据已连接", quoteTime: data ? asofLabel(emotionAsof()) : "等待更新", partial: Boolean(data?.partial), ...overrides }, "*");
}

function renderPulse() {
  setText("#score", data.score);
  setText("#phase", data.regime.phase);
  setText("#posture", `姿态 · ${data.regime.posture}`);
  $("#posture").hidden = Boolean(data.tactic); // 有打法时以打法为准，不并列两个说法
  setText("#summary", data.regime.summary);
  $("#score-ring").style.setProperty("--score", data.score);
  const titles = {
    冰點: "先观察风险释放，不急于左侧抢修复",
    修復: "小仓试错，等待修复升级为共振",
    冰点: "先观察风险释放，不急于左侧抢修复",
    退潮: "降低交易频率，回避中高位接力",
    分歧: "聚焦核心，放弃无辨识度后排",
    修复: "小仓试错，等待修复升级为共振",
    启动: "跟随最强主线，控制单日追高",
    主升: "围绕主线核心参与扩散与分歧回流",
    高潮: "去弱留强，防范次日一致转分歧"
  };
  const tactic = data.tactic; // 由服务端给出；读不到时退回阶段提示
  renderPicks($("#action-picks"), tactic);
  setText("#action-title", tactic ? `短线打法：${tactic.name}` : titles[data.regime.phase] || "等待市场结构进一步确认");
  setText("#action-copy", tactic?.copy || "");
  $("#action-copy").hidden = !tactic;
  $("#action-reason").hidden = !tactic;
  setText("#action-reason", tactic?.reason || "");
  $("#action-position").hidden = !tactic?.position;
  if (tactic?.position) {
    setText("#position-range", tactic.position.range);
    setText("#position-date", tactic.position.date.slice(5));
  }
  setText("#confirm-signal", data.score >= 57 ? "核心强势延续、后排不出现批量掉队" : "跌停与大跌收缩、昨日强势股溢价转正");
  setText("#risk-signal", data.score >= 70 ? "炸板上升、昨日涨停溢价快速转负" : "跌停扩散、高位股负反馈加剧");
  const names = dimensionNames;
  $("#dimension-bars").innerHTML = Object.entries(data.dimensions).map(([key, value]) => `<div class="dimension-item" data-level="${Number(value) >= 70 ? "high" : Number(value) >= 40 ? "mid" : "low"}"><span>${escapeHtml(names[key] || key)}</span><div class="dimension-track"><i style="width:${Math.max(2, Number(value))}%"></i></div><b>${formatNumber(value)}</b></div>`).join("");
}

function renderMetrics() {
  setText("#index-change", formatPct(data.market.changePct));
  $("#index-change").className = signClass(data.market.changePct);
  setText("#index-level", Number.isFinite(data.market.index) ? `${CFG.indexPrefix} ${data.market.index.toFixed(2)}` : CFG.indexCode);
  setText("#amount", compactAmount(data.market.amount));
  setText("#premium", formatPct(data.profit.premium));
  $("#premium").className = signClass(data.profit.premium);
  $("#limit-pair").innerHTML = '<span class="up-text">' + formatNumber(data.extremes.limitUp) + '</span><i>/</i><span class="down-text">' + formatNumber(data.extremes.limitDown) + '</span>';
}

function renderBreadth() {
  const up = Number(data.market.up) || 0;
  const down = Number(data.market.down) || 0;
  const flat = Number(data.market.flat) || 0;
  const total = up + down + flat || 1;
  setText("#up-count", formatNumber(data.market.up));
  setText("#down-count", formatNumber(data.market.down));
  setText("#flat-count", formatNumber(data.market.flat));
  setText("#up-ratio", Number.isFinite(data.market.upRatio) ? `上涨占比 ${data.market.upRatio.toFixed(1)}%` : "—");
  $("#breadth-up").style.width = `${up / total * 100}%`;
  $("#breadth-down").style.width = `${down / total * 100}%`;
  $("#breadth-flat").style.width = `${flat / total * 100}%`;
  const ratio = Number(data.market.upRatio);
  const breadthText = !Number.isFinite(ratio) ? "广度数据暂缺。" : ratio >= 70 ? "市场呈现普涨，赚钱效应具备扩散基础。" : ratio >= 50 ? "上涨家数占优，但仍需结合涨停溢价判断强度。" : ratio >= 30 ? "下跌家数占优，当前更接近结构行情。" : "市场广度明显偏弱，指数表现可能掩盖个股风险。";
  setText("#breadth-read", breadthText);
  // 条件选股有返回上限时显示「N+」
  const capped = (value, flag) => `${formatNumber(value)}${flag ? "+" : ""}`;
  setText("#limit-up", capped(data.extremes.limitUp, data.extremes.limitUpCapped));
  setText("#limit-down", capped(data.extremes.limitDown, data.extremes.limitDownCapped));
  setText("#big-up", capped(data.extremes.bigUp, data.extremes.bigUpCapped));
  setText("#big-down", capped(data.extremes.bigDown, data.extremes.bigDownCapped));
  const bigUp = Number(data.extremes.bigUp);
  const bigDown = Number(data.extremes.bigDown);
  const balance = Number.isFinite(bigUp + bigDown) && bigUp + bigDown ? bigUp / (bigUp + bigDown) * 100 : 50;
  $("#tail-balance i").style.left = `${balance}%`;
  setText("#tail-balance span", balance >= 55 ? "大涨股多于大跌股，强势股反馈好" : balance <= 45 ? "大跌股多于大涨股，亏钱效应强" : "大涨与大跌股数接近");
}

function renderThemes() {
  const themes = data.themes || [];
  if (!themes.length) {
    $("#theme-list").innerHTML = `<div class="empty">${CFG.emptyThemes}</div>`;
    return;
  }
  const max = Math.max(...themes.map((item) => Math.abs(Number(item.changePct))), 1);
  $("#theme-list").innerHTML = themes.map((item, index) => `<div class="theme-row"><span class="theme-rank">${String(index + 1).padStart(2, "0")}</span><span class="theme-name"><b>${escapeHtml(item.name)}</b></span><span class="theme-bar"><i style="width:${Math.max(4, Math.abs(item.changePct) / max * 100)}%"></i></span><span class="theme-change ${signClass(item.changePct)}">${formatPct(item.changePct)}</span></div>`).join("");
}

// 个股分层默认收起；记住用户展开过的题材，切换筛选后保持展开。
const openedStockThemes = new Set();
function stockDetailsOpen(name) {
  return openedStockThemes.has(name);
}
document.addEventListener("toggle", (event) => {
  const details = event.target;
  if (!(details instanceof HTMLDetailsElement) || !details.classList.contains("stock-details")) return;
  if (details.open) openedStockThemes.add(details.dataset.theme);
  else openedStockThemes.delete(details.dataset.theme);
}, true);

function renderAnomalies() {
  const summary = anomalyData?.summary || {};
  const sourceItems = anomalyData?.items || [];
  const filterLabels = { all: "全部异动", limit: "涨停点火", news: "消息催化" };
  const filterCounts = {
    all: sourceItems.filter((item) => (item.tabScores?.all ?? item.score) >= 60).length,
    limit: sourceItems.filter((item) => item.signals.includes("limit") && (item.tabScores?.limit ?? item.score) >= 60).length,
    news: sourceItems.filter((item) => item.signals.includes("news") && (item.tabScores?.news ?? item.score) >= 60).length
  };
  $$(".anomaly-filter").forEach((button) => {
    const key = button.dataset.anomalyFilter;
    button.textContent = `${filterLabels[key]} ${filterCounts[key] || 0}`;
    button.setAttribute("aria-pressed", String(key === anomalyFilter));
  });
  const streakRank = (label) => label === "首板" ? 1 : Number.parseInt(label) || 99;
  const streakSummary = Object.entries(anomalyData?.limitData?.streakCounts || {}).sort((a, b) => streakRank(a[0]) - streakRank(b[0])).map(([label, count]) => `<span>${escapeHtml(label)} <b class="anomaly-num">${count}</b></span>`).join("");
  $("#anomaly-summary").innerHTML = `<span>有效题材 <b class="anomaly-num">${summary.total || 0}</b></span><span>涨停数 <b class="anomaly-num">${anomalyData?.limitData?.stockCount || 0}</b></span>${streakSummary}`;
  const sorters = {
    all: (a, b) => (b.tabScores?.all ?? b.score) - (a.tabScores?.all ?? a.score) || (b.scoreBreakdown?.ladderTotalBonus || 0) - (a.scoreBreakdown?.ladderTotalBonus || 0) || (b.sortMetrics?.limitCount || 0) - (a.sortMetrics?.limitCount || 0),
    limit: (a, b) => (b.sortMetrics?.limitCount || b.limitStocks?.length || 0) - (a.sortMetrics?.limitCount || a.limitStocks?.length || 0) || (b.tabScores?.limit ?? b.score) - (a.tabScores?.limit ?? a.score),
    news: (a, b) => (b.sortMetrics?.newsMomentum || 0) - (a.sortMetrics?.newsMomentum || 0) || (b.tabScores?.news ?? b.score) - (a.tabScores?.news ?? a.score)
  };
  const items = sourceItems.filter((item) => (anomalyFilter === "all" || item.signals.includes(anomalyFilter)) && (item.tabScores?.[anomalyFilter] ?? item.score) >= 60).sort(sorters[anomalyFilter] || sorters.all);
  renderAsof($("#anomaly-time"), { at: anomalyData?.storedAt || anomalyData?.items?.[0]?.tradeTime });
  const viewState = items.length ? "" : `<div class="anomaly-view-state"><b>${filterLabels[anomalyFilter]}</b><span>0 个题材</span></div>`;
  if (!items.length) {
    $("#anomaly-list").innerHTML = `${viewState}<div class="anomaly-empty">暂无符合条件的异动，可切换筛选。</div>`;
    return;
  }
  const labels = { limit: "涨停点火", batch: "批量拉升", news: "消息催化" };
  const stockItems = (items, role) => items.length ? items.map((stock) => {
    const streakBadge = role === "ignition" && Number(stock.limitStreak) >= 2 ? `<i class="streak-badge">${escapeHtml(stock.streakLabel || `${stock.limitStreak}连板`)}</i>` : "";
    const roleBadge = stock.roleLabel ? `<i class="role-badge ${stock.role === "龙头" ? "leader" : stock.role === "中军" ? "mid" : stock.role === "领涨" ? "lead" : ""}">${escapeHtml(stock.roleLabel)}</i>` : "";
    const quote = Number.isFinite(Number(stock.changePct)) ? formatPct(stock.changePct) : (role === "ignition" || stock.markLimit) ? "涨停" : "—";
    return `<div class="role-stock"${stockAttrs(stock.code, stock.name)}><span>${roleBadge}<b>${escapeHtml(stock.name)}</b><small>${escapeHtml(stock.code)}</small></span><span class="role-stock-metric"><em class="${signClass(stock.changePct)}">${quote}</em>${streakBadge}</span>${Number.isFinite(Number(stock.candidateScore)) ? `<i>候选分 ${stock.candidateScore}</i>` : ""}</div>`;
  }).join("") : '<div class="role-empty">暂无符合条件的公司</div>';
  $("#anomaly-list").innerHTML = viewState + items.map((item, index) => {
    const activeScore = item.tabScores?.[anomalyFilter] ?? item.score;
    const visibleSignals = anomalyFilter === "all" ? item.signals : [anomalyFilter];
    const chips = visibleSignals.map((signal) => `<span class="anomaly-chip ${signal}">${labels[signal]}</span>`).join("");
    const branchNames = (item.branches || []).map((branch) => branch.name);
    const details = [];
    if (branchNames.length > 1) details.push(`合并分支：${branchNames.join("、")}`);
    if (item.ladder?.maxStreak >= 3) details.push(`最高${item.ladder.maxStreak}板，高度加分 +${item.ladder.highBoardBonus}`);
    if (item.ladder?.contiguousDepth >= 3) details.push(`完整首板至${item.ladder.contiguousDepth}板，梯队加分 +${item.ladder.ladderBonus}`);
    if (!details.length) details.push(`日内涨幅 ${formatPct(item.dayChange)}`);
    const detail = details.join("；");
    const rankingMetric = anomalyFilter === "limit"
      ? `${item.sortMetrics?.limitCount || item.limitStocks?.length || 0}家涨停`
      : anomalyFilter === "news"
        ? `${item.news?.length || 0}条催化`
        : "";
    const showNews = (anomalyFilter === "all" || anomalyFilter === "news") && item.news?.length;
    const newsCards = showNews ? `<div class="catalyst-news-list">${item.news.slice(0, 3).map((article) => `<article class="catalyst-news"><div class="catalyst-news-head"><b>${escapeHtml(plain(article.title, "市场消息"))}</b><span>${escapeHtml(plain(article.source, "财经新闻"))}${article.date ? ` · ${escapeHtml(article.date)}` : ""}</span></div><p><strong>刺激观点</strong>${escapeHtml(article.viewpoint || article.catalyst || "正文观点待补充")}</p><p><strong>可能影响</strong>${escapeHtml(article.impact || article.relation || `需要继续验证该消息对${item.name}基本面预期的实际影响。`)}</p>${article.matchedKeywords?.length ? `<div class="catalyst-keywords">${article.matchedKeywords.map((keyword) => `<i>${escapeHtml(keyword)}</i>`).join("")}${Number.isFinite(Number(article.relevanceScore)) ? `<em>关联度 ${article.relevanceScore}</em>` : ""}</div>` : ""}</article>`).join("")}</div>` : "";
    const displayStatus = anomalyFilter === "limit" ? "涨停点火" : anomalyFilter === "news" ? "消息催化" : item.status;
    const limitChip = (anomalyFilter === "all" || anomalyFilter === "limit") && item.limitStocks?.length ? `<span class="anomaly-chip limit">${item.limitStocks.length}只点火股</span>` : "";
    const highBoardChip = (anomalyFilter === "all" || anomalyFilter === "limit") && item.ladder?.maxStreak >= 3 ? `<span class="anomaly-chip ladder">最高${item.ladder.maxStreak}板 +${item.ladder.highBoardBonus}</span>` : "";
    const fullLadderChip = (anomalyFilter === "all" || anomalyFilter === "limit") && item.ladder?.contiguousDepth >= 3 ? `<span class="anomaly-chip ladder">完整1-${item.ladder.contiguousDepth}板 +${item.ladder.ladderBonus}</span>` : "";
    const coreStocks = [...(item.lead || []), ...(item.leader || []), ...(item.mid || [])];
    const coreCount = coreStocks.length;
    const coreCodes = new Set(coreStocks.map((stock) => String(stock.code).split(".")[0]));
    const ignitionStocks = (item.ignition ?? item.limitStocks ?? []).filter((stock) => !coreCodes.has(String(stock.code).split(".")[0]));
    return `<article class="anomaly-card filter-${anomalyFilter}${index < 3 ? " primary" : ""}"><div class="anomaly-card-head"><div><b>${escapeHtml(item.name)}</b><small>${escapeHtml(item.code || "概念板块")}</small>${rankingMetric ? `<em class="anomaly-rank-metric">${rankingMetric}</em>` : ""}</div><span class="anomaly-score">${activeScore}</span></div><span class="anomaly-status">${escapeHtml(displayStatus)}</span><div class="anomaly-evidence">${chips}${limitChip}${highBoardChip}${fullLadderChip}</div><p class="anomaly-detail" title="${escapeHtml(detail)}">${escapeHtml(detail)}</p>${newsCards}<details class="stock-details" data-theme="${escapeHtml(item.name)}"${stockDetailsOpen(item.name) ? " open" : ""}><summary>个股分层 <small>${coreCount ? `核心 ${coreCount} · ` : ""}点火 ${ignitionStocks.length} · 跟风 ${(item.followers || []).length} · 候选 ${(item.rideable || []).length}</small></summary><div class="stock-layers"><section class="role-section ignition"><h3>点火个股 <small>率先封板</small></h3>${stockItems(ignitionStocks, "ignition")}</section>${coreCount ? `<section class="role-section core"><h3>核心梯队 <small>领涨 · 龙头 · 中军</small></h3>${stockItems(coreStocks, "core")}</section>` : ""}<section class="role-section follower"><h3>跟风个股 <small>同步走强未封板</small></h3>${stockItems(item.followers || [], "follower")}</section><section class="role-section ride"><h3>候选上车 <small>需等待触发</small></h3>${stockItems(item.rideable || [], "ride")}</section></div></details></article>`;
  }).join("");
  // 首页的具体题材进入该题材内容；标题和更多入口仍进入整个模块。
  if (requestedTheme) {
    const target = $$("#anomaly-list .stock-details").find(node => node.dataset.theme === requestedTheme);
    if (target) {
      target.open = true;
      openedStockThemes.add(requestedTheme);
      target.closest(".anomaly-card").scrollIntoView({ block: "start" });
      requestedTheme = null;
    }
  }
}


// ── 题材异动的积分锁：未解锁时服务器只给题材数量；解锁扣 10 积分，12 小时内有效（倒计时到 0 自动重新上锁）──
let pointsBalance = null;
let unlockTimer = null;

function setBalance(value) {
  if (value != null && Number.isFinite(Number(value))) { pointsBalance = Number(value); updateNavPoints({ balance: pointsBalance }); }
}

function countdownText(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const pad = (value) => String(value).padStart(2, "0");
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total % 3600 / 60))}:${pad(total % 60)}`;
}

function renderUnlockCountdown() {
  clearInterval(unlockTimer);
  const pill = $("#anomaly-unlock");
  const until = Date.parse(anomalyData?.unlockUntil || "");
  if (!pill) return;
  if (anomalyData?.unlimited) {
    pill.hidden = false;
    pill.textContent = "不限额";
    return;
  }
  if (!Number.isFinite(until)) {
    pill.hidden = true;
    return;
  }
  const tick = () => {
    const left = until - Date.now();
    if (left <= 0) {
      clearInterval(unlockTimer);
      pill.hidden = true;
      loadAnomalies().catch(() => {});
      return;
    }
    pill.hidden = false;
    pill.textContent = `可查看 ${countdownText(left)}`;
  };
  tick();
  unlockTimer = setInterval(tick, 1000);
}

function renderLockedAnomalies() {
  const panel = $(".anomaly-panel");
  panel?.classList.add("locked");
  const total = Number(anomalyData?.total) || 0;
  const cost = anomalyData?.cost || 10;
  const hours = anomalyData?.hours || 12;
  $("#anomaly-summary").innerHTML = `<span>今日识别到 ${total} 个题材</span>`;
  setText("#anomaly-time", "");
  const skeleton = '<div class="lock-skeleton" aria-hidden="true">' + "<i></i>".repeat(3) + "</div>";
  const balance = pointsBalance != null ? `<small>当前积分 ${pointsBalance}</small>` : "";
  const body = anomalyData?.unavailable
    ? '<p>积分服务暂时不可用，请稍后再试</p>'
    : `<button id="unlock-anomalies" class="pill-btn" type="button">解锁 · ${cost} 积分</button>${balance}${pointsBalance != null && pointsBalance < cost ? '<a class="lock-link" href="/account/signin">去签到</a>' : ""}`;
  $("#anomaly-list").innerHTML = `${skeleton}<div class="anomaly-lock" role="group" aria-label="题材异动已锁定"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg><b>解锁后 ${hours} 小时内可查看</b>${body}</div>`;
  $("#unlock-anomalies")?.addEventListener("click", unlockAnomalies);
}

async function unlockAnomalies(event) {
  const button = event?.currentTarget;
  if (button) { button.disabled = true; button.textContent = "解锁中…"; }
  try {
    const response = await fetch(`${API_BASE}?market=${MARKET}&action=unlock-anomalies`, { method: "POST", headers: { Accept: "application/json" }, credentials: "same-origin" });
    const payload = await response.json().catch(() => ({}));
    if (payload.code === "login_required") return goLogin();
    setBalance(payload.balance);
    if (response.status === 402) {
      showPointsShortage({ balance: payload.balance });
      renderLockedAnomalies();
      return;
    }
    if (!response.ok) throw new Error(payload.error || `请求失败 (${response.status})`);
    showUnlockSuccess(toast, "anomalies", payload);
    await loadAnomalies(true);
  } catch (error) {
    toast(error.message, true);
    if (button) { button.disabled = false; button.textContent = "解锁"; }
  }
}

async function loadAnomalies(force = false) {
  $("#anomaly-list").innerHTML = '<div class="ds-skel ds-skel-list" role="status" aria-label="加载中"><i></i><i></i><i></i></div>';
  anomalyData = await api("anomalies", force ? { fresh: true } : undefined);
  setBalance(anomalyData.balance);
  const locked = Boolean(anomalyData.locked);
  $(".anomaly-panel")?.classList.toggle("locked", locked);
  renderUnlockCountdown();
  if (locked) renderLockedAnomalies();
  else renderAnomalies();
}

function renderDailyTimeline() {
  const allDaily = (data.dailyHistory || []).filter((item) => String(item.tradingDate || "").length === 8 && Number.isFinite(Number(item.score)))
    .sort((a, b) => String(a.tradingDate).localeCompare(String(b.tradingDate)));
  const history = allDaily.slice(-20);
  const versionOf = (item) => Number(item.scoreVersion || 1);
  setText("#history-count", `近 ${history.length} 个交易日均值`);
  if (history.length < 2) {
    $("#timeline-chart").innerHTML = `<div class="empty">${history.length ? "已记录 1 个交易日，再积累一天即可显示走势。" : "每日情绪走势将在积累两个交易日后显示。"}</div>`;
    return;
  }
  const { width, height } = chartSize();
  const pad = 25;
  const xAt = (index) => pad + index / Math.max(1, history.length - 1) * (width - pad * 2);
  const points = history.map((item, index) => ({ ...item, x: xAt(index), y: height - pad - Number(item.score) / 100 * (height - pad * 2) }));
  const lines = `<polyline class="timeline-line" points="${points.map((point) => `${point.x},${point.y}`).join(" ")}"/>`;
  const area = `<polygon class="timeline-area daily" points="${points[0].x},${height - pad} ${points.map((point) => `${point.x},${point.y}`).join(" ")} ${points.at(-1).x},${height - pad}"/>`;
  const grid = [25, 50, 75].map((score) => { const y = height - pad - score / 100 * (height - pad * 2); return `<line class="timeline-grid" x1="${pad}" y1="${y}" x2="${width - pad}" y2="${y}"/><text class="timeline-label" x="0" y="${y + 3}">${score}</text>`; }).join("");
  const dots = points.map((point, index) => `<circle class="timeline-dot" cx="${point.x}" cy="${point.y}" r="${index === points.length - 1 ? 5 : 3}"><title>${escapeHtml(point.tradingDate)} \u00b7 平均 ${Number(point.score).toFixed(1)} \u00b7 ${escapeHtml(point.phase)}</title></circle>`).join("");
  const axisIndexes = [...new Set([0, Math.round((history.length - 1) * .25), Math.round((history.length - 1) * .5), Math.round((history.length - 1) * .75), history.length - 1])];
  const axis = axisIndexes.map((index, slotIndex) => {
    const point = points[index];
    const label = `${point.tradingDate.slice(4, 6)}-${point.tradingDate.slice(6, 8)}`;
    const anchor = slotIndex === 0 ? "start" : slotIndex === axisIndexes.length - 1 ? "end" : "middle";
    return `<line class="timeline-grid timeline-time-grid" x1="${point.x}" y1="${pad}" x2="${point.x}" y2="${height - pad}"/><text class="timeline-label timeline-time-label" text-anchor="${anchor}" x="${point.x}" y="${height - 5}">${label}</text>`;
  }).join("");
  $("#timeline-chart").innerHTML = `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"><defs><linearGradient id="areaGradientDaily" x1="0" y1="0" x2="0" y2="1"><stop class="timeline-stop" offset="0" stop-opacity=".12"/><stop class="timeline-stop" offset="1" stop-opacity="0"/></linearGradient></defs>${grid}${axis}${area}${lines}${dots}</svg>`;
}

// 按容器真实尺寸绘制，避免 viewBox 固定 1000×200 在手机上把文字和圆点横向压扁。
function chartSize() {
  const box = $("#timeline-chart");
  return { width: Math.max(280, Math.round(box?.clientWidth || 1000)), height: Math.max(150, Math.round(box?.clientHeight || 200)) };
}

function renderTimeline() {
  setText("#timeline-title", timelineMode === "daily" ? "每日情绪均值" : "盘中情绪路径");
  if (timelineMode === "daily") {
    renderDailyTimeline();
    return;
  }
  const shanghaiNow = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
  const today = `${shanghaiNow.year}${shanghaiNow.month}${shanghaiNow.day}`;
  const nowMinute = Number(shanghaiNow.hour) * 60 + Number(shanghaiNow.minute);
  const parseSnapshot = (item) => {
    const quote = String(item.quoteTime || "");
    const quoteMatch = quote.match(/(\d{8})\s+(\d{2}):(\d{2})/);
    if (quoteMatch) return { ...item, snapshotDate: quoteMatch[1], minute: Number(quoteMatch[2]) * 60 + Number(quoteMatch[3]), timeLabel: `${quoteMatch[2]}:${quoteMatch[3]}` };
    const captured = new Date(item.capturedAt);
    if (Number.isNaN(captured.getTime())) return null;
    const parts = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(captured).reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
    return { ...item, snapshotDate: `${parts.year}${parts.month}${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute), timeLabel: `${parts.hour}:${parts.minute}` };
  };
  const tradingDate = String(data.tradingDate || today);
  const inSession = (minute) => CFG.sessions.some(([start, end]) => minute >= start && minute <= end);
  const history = (data.history || []).map(parseSnapshot).filter(Boolean)
    .filter((item) => item.snapshotDate === tradingDate)
    .filter((item) => Number(item.scoreVersion || 1) === Number(data.scoreVersion || 1))
    .filter((item) => inSession(item.minute))
    .filter((item) => tradingDate !== today || item.minute <= nowMinute)
    .sort((a, b) => a.minute - b.minute).slice(-60);
  const latestLabel = history.at(-1)?.timeLabel;
  setText("#history-count", latestLabel ? `截至 ${latestLabel}` : `${history.length} 次更新`);
  if (history.length < 2) {
    $("#timeline-chart").innerHTML = '<div class="empty">盘中记录积累到两次后，会显示走势。</div>';
    return;
  }
  const { width, height } = chartSize();
  const pad = 25;
  // 把各交易时段首尾相接（A股去掉午休），算出某分钟在整个交易日中的位置。
  const tradingProgress = (minute) => {
    let elapsed = 0;
    for (const [start, end] of CFG.sessions) {
      if (minute <= end) return elapsed + Math.max(0, minute - start);
      elapsed += end - start;
    }
    return elapsed;
  };
  const totalTradingMinutes = CFG.sessions.reduce((sum, [start, end]) => sum + end - start, 0);
  const xAt = (minute) => pad + tradingProgress(minute) / totalTradingMinutes * (width - pad * 2);
  const points = history.map((item) => ({ x: xAt(item.minute), y: height - pad - Number(item.score) / 100 * (height - pad * 2), ...item }));
  const line = points.map((point) => `${point.x},${point.y}`).join(" ");
  const area = `${points[0].x},${height - pad} ${line} ${points.at(-1).x},${height - pad}`;
  const grid = [25, 50, 75].map((score) => { const y = height - pad - score / 100 * (height - pad * 2); return `<line class="timeline-grid" x1="${pad}" y1="${y}" x2="${width - pad}" y2="${y}"/><text class="timeline-label" x="0" y="${y + 3}">${score}</text>`; }).join("");
  const dots = points.map((point, index) => `<circle class="timeline-dot" cx="${point.x}" cy="${point.y}" r="${index === points.length - 1 ? 5 : 3}"><title>${escapeHtml(point.phase)} · ${point.score} · ${escapeHtml(point.timeLabel)}</title></circle>`).join("");
  const slots = (width < 480 ? CFG.slotsNarrow : CFG.slotsWide).map(([minute, label]) => ({ minute, label }));
  const axis = slots.map((slot, index) => { const x = xAt(slot.minute); const anchor = index === 0 ? "start" : index === slots.length - 1 ? "end" : "middle"; return `<line class="timeline-grid timeline-time-grid" x1="${x}" y1="${pad}" x2="${x}" y2="${height - pad}"/><text class="timeline-label timeline-time-label" text-anchor="${anchor}" x="${x}" y="${height - 5}">${slot.label}</text>`; }).join("");
  $("#timeline-chart").innerHTML = `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"><defs><linearGradient id="areaGradient" x1="0" y1="0" x2="0" y2="1"><stop class="timeline-stop" offset="0" stop-opacity=".12"/><stop class="timeline-stop" offset="1" stop-opacity="0"/></linearGradient></defs>${grid}${axis}<polygon class="timeline-area" points="${area}"/><polyline class="timeline-line" points="${line}"/>${dots}</svg>`;
}

// ── 全球联动：A股核心个股 vs 海外核心个股（按讨论热度排序，相关性仅作参考）──
let globalLinkage = null;
const GL_PREVIEW = 4; // 每个市场先显示排在最前的 4 个主题
const glExpanded = new Set();

// Wind 简称常带英文全称，如「SK海力士(SK HYNIX)」，页面上只留中文名
const glName = (value) => String(value || "").replace(/[(（][^)）]*[)）]/g, "").trim() || String(value || "—");

const glHeatValue = (value) => (Number.isFinite(value) ? value.toFixed(1) : "—");
const glDate = (value) => (value ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : "—");

/** 卡片标题行：主题名 + 一行三段（热度值 → 强度条 → 相关性），不再单列排名徽标与配对热度副行。 */
function glCardHead(theme) {
  const pairs = theme.pairs || [];
  const top = pairs.find((pair) => Number.isFinite(pair.heat?.average));
  const average = Number.isFinite(top?.heat?.average) ? top.heat.average : null;
  const width = average == null ? 0 : Math.max(0, Math.min(100, average));
  const correlation = linkageCorrelationLabel(pairs);
  return `<h3 class="gl-card-name">${escapeHtml(theme.theme)}</h3>
    <div class="gl-card-heat">
      ${average == null ? "" : `<span class="gl-corr-label">热度</span><b class="gl-heat-value">${glHeatValue(average)}</b>
      <span class="gl-heat-track"><i style="width:${width.toFixed(1)}%"></i></span>`}
      <span class="gl-corr">相关性 <b class="gl-corr-value">${correlation}</b></span>
    </div>`;
}

// 产业链关系：每卡一句行业级描述，由快照里该主题各配对原有描述合并改写，只保留既有事实，不逐条点名配对。
const GL_RELATION_COPY = {
  "US|AI算力": "博通供交换芯片与光 DSP，中际旭创供光模块，同属 AI 算力链；服务器整机环节浪潮信息与戴尔直接竞争，同受算力资本开支驱动。",
  "US|新能源车": "宁德时代向特斯拉供动力电池，属下游客户关系；整车环节比亚迪与特斯拉直接竞争，同受电动车需求与价格战驱动。",
  "US|半导体": "Fabless 设计与晶圆代工分工并存，同受 AI 芯片与先进制程需求驱动；设备与存储环节北方华创、兆易创新对标应用材料、美光，国产替代直面全球龙头。",
  "US|消费电子": "立讯精密、歌尔股份为苹果提供组装、零部件与声学器件代工，属下游客户关系，苹果是立讯第一大客户。",
  "US|创新药": "恒瑞医药与礼来在 GLP-1 等赛道部分靶点直接竞争；君实生物与莫德纳同做抗体/mRNA 类创新药，技术路线与融资环境同源。",
  "US|光伏": "隆基绿能、晶科能源与第一太阳能同属光伏组件与电池片制造商，直接竞争，共享装机需求与硅料价格周期，美国市场是共同战场。",
  "US|游戏传媒": "芒果超媒与奈飞同为长视频平台，会员加广告变现模式对标但市场不重叠；完美世界与网易在游戏研发运营上直接竞争。",
  "US|军工": "中航沈飞与洛克希德马丁同为战斗机整机厂，主力机型直接对标；中航西飞做运输机、轰炸机整机，雷神做导弹与航电，同属军工链不同环节。",
  "KR|新能源车": "宁德时代与 LG 新能源同做动力电池，争夺全球装机份额；整车环节比亚迪与现代汽车在电动车与出口市场直接竞争。",
  "KR|半导体": "三星电子兼晶圆代工与存储龙头，与中芯国际在成熟制程直接竞争；兆易创新做利基存储，对标 SK 海力士，共享存储价格周期。",
  "KR|消费电子": "立讯精密、歌尔股份为三星等安卓阵营提供连接器、声学器件与整机代工，属供应链客户关系，三星同时是终端竞争者。",
  "KR|创新药": "三星生物制剂做 CDMO 代工，恒瑞医药为创新药研发方，属上下游订单关系；君实生物与赛尔群同属生物药赛道，部分适应症直接竞争。",
  "KR|游戏传媒": "NAVER 是韩国门户与内容平台，与芒果超媒同属内容加广告变现，模式对标、非直接竞争；完美世界与 NCSOFT 在 MMORPG 研发上直接竞争。"
};

/** 取该卡的产业链关系：优先用合并改写版，新主题兜底为原有描述去重拼接（不加点对点前缀）。 */
function glCardRelation(market, theme) {
  const copy = GL_RELATION_COPY[`${market}|${theme.theme}`];
  if (copy) return copy;
  const seen = new Set();
  const parts = (theme.pairs || []).map((pair) => String(pair.relation || "").trim().replace(/[。；;]+$/, "")).filter((text) => {
    if (!text || seen.has(text)) return false;
    seen.add(text);
    return true;
  });
  return parts.length ? `${parts.join("；")}。` : "";
}

/** 表格一行：名称 + 代码（含侧别、美股数据日期）/ 日收益 / 周收益 / 60日收益。 */
function glStockRow(item, side) {
  const perf = item.perf || {};
  const tradingDate = globalLinkage?.tradingDate;
  // 美股按 T-1 取数，数据日期与快照交易日不同时跟在代码后，避免和 A股混成同一天。
  const lagDate = perf.dayDate && tradingDate && perf.dayDate !== tradingDate
    ? ` · ${perf.dayDate.slice(4, 6)}-${perf.dayDate.slice(6, 8)}`
    : "";
  return `<tr class="gl-stock-row">
            <td class="gl-col-name"><b class="gl-stock-name">${escapeHtml(glName(item.name))}</b><i class="gl-stock-code">${escapeHtml(`${side} · ${item.code}${lagDate}`)}</i></td>
            <td class="${signClass(perf.day)}">${formatPct(perf.day)}</td>
            <td class="${signClass(perf.week)}">${formatPct(perf.week)}</td>
            <td class="${signClass(item.changePct)}">${formatPct(item.changePct)}</td>
          </tr>`;
}

/** 核心映射：一组配对左右并排，先看 60 日涨跌是否同向；日、周收益在下方明细里。 */
function glPair(pair, side) {
  const half = (item, label) => `<span class="gl-half"><small>${label}</small><b>${escapeHtml(glName(item?.name))}</b><em class="${signClass(item?.changePct)}">${formatPct(item?.changePct)}</em></span>`;
  return `<li>${half(pair.cn, "A股")}<i aria-hidden="true">↔</i>${half(pair.peer, side)}</li>`;
}

/** 今日速览：同向配对数与当日波动最大的股票，全部由已取回的收益计算。 */
function glBrief(groups) {
  const pairs = groups.flatMap((group) => group.themes.flatMap((theme) => theme.pairs));
  const known = pairs.filter((pair) => Number.isFinite(pair.cn?.changePct) && Number.isFinite(pair.peer?.changePct));
  const same = known.filter((pair) => Math.sign(pair.cn.changePct) === Math.sign(pair.peer.changePct)).length;
  const top = pairs.flatMap((pair) => [pair.cn, pair.peer]).filter((item) => Number.isFinite(item?.perf?.day))
    .sort((a, b) => Math.abs(b.perf.day) - Math.abs(a.perf.day))[0];
  const rows = [
    known.length ? ["60 日同向", `<b>${same} / ${known.length}</b> 组配对涨跌方向相同`] : null,
    top ? ["日波动最大", `<b>${escapeHtml(glName(top.name))}</b> <span class="${signClass(top.perf.day)}">${formatPct(top.perf.day)}</span>`] : null
  ].filter(Boolean);
  return rows.length ? `<dl class="gl-brief">${rows.map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join("")}</dl>` : "";
}

function renderGlobalLinkage() {
  const root = $("#gl-groups");
  if (!root) return;
  const groups = globalLinkage?.groups || [];
  const shown = groups.filter((group) => group.themes?.length);
  const note = $("#gl-note");
  if (!shown.length) {
    root.innerHTML = `<div class="empty">${globalLinkage?.pending
      ? "联动数据准备中，更新后显示"
      : "联动数据暂不可用，请稍后刷新"}</div>`;
    $("#gl-summary").innerHTML = "";
    if (note) note.textContent = globalLinkage?.pending ? "" : glNoteText();
    return;
  }

  $("#gl-summary").innerHTML = glSummary(shown, globalLinkage.tradingDate);

  root.innerHTML = shown.map((group) => `
    <div class="gl-group" data-market="${escapeHtml(group.market)}">
      <div class="gl-group-head"><h3>${escapeHtml(group.label)}</h3><span class="pill">${group.themes.reduce((sum, theme) => sum + theme.pairs.length, 0)} 组</span></div>
      <div id="gl-list-${escapeHtml(group.market)}" class="gl-list fold-list">
        ${group.themes.map((theme) => {
          const side = group.market === "KR" ? "韩股" : "美股";
          // 同一主题内去重：A股按代码去重，海外按代码去重，不新增股票。
          const cnStocks = [...new Map(theme.pairs.filter((pair) => pair.cn?.code).map((pair) => [pair.cn.code, pair.cn])).values()];
          const peerStocks = [...new Map(theme.pairs.filter((pair) => pair.peer?.code).map((pair) => [pair.peer.code, pair.peer])).values()];
          const relation = glCardRelation(group.market, theme);
          return `<article class="gl-card">
          <header class="gl-card-head">${glCardHead(theme)}</header>
          <p class="gl-pairs-head"><b>核心映射</b><span>近 60 日涨跌</span></p>
          <ul class="gl-pairs">${theme.pairs.map((pair) => glPair(pair, side)).join("")}</ul>
          <p class="gl-relation"><b>产业链关系</b>${escapeHtml(relation || "—")}</p>
          <details class="gl-detail"><summary><b>成分股明细</b><span>A股 ${cnStocks.length} 只 · ${side} ${peerStocks.length} 只</span></summary>
          <table class="gl-table">
            <colgroup><col><col class="gl-col-num"><col class="gl-col-num"><col class="gl-col-num"></colgroup>
            <thead><tr><th class="gl-col-name">名称</th><th>日收益</th><th>周收益</th><th>60日收益</th></tr></thead>
            <tbody>
              <tr class="gl-group-row"><td colspan="4">A股代表 · ${cnStocks.length} 只</td></tr>
              ${cnStocks.map((item) => glStockRow(item, "A股")).join("")}
              <tr class="gl-group-row"><td colspan="4">${side}代表 · ${peerStocks.length} 只</td></tr>
              ${peerStocks.map((item) => glStockRow(item, side)).join("")}
            </tbody>
          </table></details>
        </article>`;
        }).join("")}
      </div>
    </div>`).join("");
  shown.forEach((group) => foldList(document.getElementById(`gl-list-${group.market}`), {
    limit: GL_PREVIEW,
    noun: `${group.label}主题`,
    expanded: glExpanded.has(group.market),
    onToggle: (open) => { if (open) glExpanded.add(group.market); else glExpanded.delete(group.market); }
  }));

  if (note) note.textContent = glNoteText();
}

function glSummary(groups, tradingDate) {
  const pairs = groups.flatMap((group) => group.themes.flatMap((theme) => theme.pairs));
  const missing = pairs.filter((pair) => !Number.isFinite(pair.heat?.average)).length;
  const snapshotDate = tradingDate ? `<i class="gl-sep" aria-hidden="true">·</i>${escapeHtml(glDate(tradingDate))}` : "";
  return `<b>${pairs.length} 组配对</b><i class="gl-sep" aria-hidden="true">·</i>按热度降序${missing ? `<i class="gl-sep" aria-hidden="true">·</i>${missing} 组无热度置底` : ""}${snapshotDate}${glBrief(groups)}`;
}

function glNoteText() {
  if (!globalLinkage) return "";
  const days = globalLinkage.heat?.window || 30;
  return `新闻热度为近 ${days} 个交易日的平均（0–100）。日涨跌为最近交易日，周涨跌为本周至今；联动强弱看两地股价同涨同跌的程度，仅供参考。`;
}

async function loadGlobalLinkage() {
  try {
    globalLinkage = await api("global-linkage");
  } catch {
    // 读取失败时保留已经显示的快照。
  }
  renderGlobalLinkage();
}

function renderAll() {
  renderHeader();
  renderPulse();
  renderMetrics();
  renderBreadth();
  renderThemes();
  renderTimeline();
}

async function loadEmotion(force = false) {
  const button = $("#refresh");
  button.dataset.loading = "1";
  button.disabled = true;
  if (!refreshRun.active) button.textContent = "刷新";
  reportToolbarState({ refreshing: true });
  void loadGlobalLinkage();
  try {
    data = await api("emotion");
    const historyPayload = await api("history").catch(() => null);
    if (historyPayload) {
      data.history = historyPayload.history || data.history || [];
      data.dailyHistory = historyPayload.dailyHistory || data.dailyHistory || [];
    }
    renderAll();
    // 情绪数据一显示就放开「刷新」，不等题材异动（含积分检查）读完
    delete button.dataset.loading;
    updateRefreshButton();
    loadNews();
    await loadAnomalies(force);

  } catch (error) {
    const notReady = error.code === "not_ready";
    $("#connection-dot").className = notReady ? "status-dot" : "status-dot bad";
    setText("#connection", notReady ? "暂无数据" : "没加载出来");
    if (notReady) {
      setText("#phase", "等待开盘");
      setText("#summary", error.message);
      $("#anomaly-list").innerHTML = '<div class="anomaly-empty">开盘后显示。</div>';
    }
    reportToolbarState({ connection: notReady ? "暂无数据" : "没加载出来", error: !notReady });
    toast(error.message, !notReady);
  } finally {
    delete button.dataset.loading;
    updateRefreshButton();
    reportToolbarState({ refreshing: false });
  }
}

/** 原文链接：只接受 http(s) 地址。 */
function newsLink(item) {
  if (!/^https?:\/\//i.test(String(item.url || ""))) return "";
  return `<a class="news-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="查看原文：${escapeHtml(plain(item.title, "市场消息"))}（在新窗口打开）">查看原文</a>`;
}

async function loadNews() {
  $("#news-list").innerHTML = '<div class="ds-skel ds-skel-list" role="status" aria-label="加载中"><i></i><i></i><i></i></div>';
  try {
    const payload = await api("news");
    const items = payload.items || [];
    renderAsof($("#news-asof"), { at: payload.asOf }, { fallback: "待更新" });
    $("#news-list").innerHTML = items.length ? items.slice(0, 5).map((item) => `<article class="news-item"><b>${escapeHtml(plain(item.title, "市场消息"))}</b><span>${escapeHtml(item.date || "")}${Number(item.relevance) > 0 ? ` · 相关度 ${Number(item.relevance).toFixed(2)}` : ""}</span><p>${escapeHtml(String(item.content || "").slice(0, 170))}${String(item.content || "").length > 170 ? "…" : ""}</p>${newsLink(item)}</article>`).join("") : '<div class="empty">暂无相关消息，更新后会在这里显示。</div>';
  } catch (error) {
    $("#news-list").innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
    toast(error.message, true);
  }
}

// ── 导出图片：长图（整页一张）或小卡（每个模块一张），在浏览器内用 html-to-image 生成 ──
const EXPORT_WIDTH = 600;

function exportDay() {
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()).replaceAll("/", "-");
}

function exportBackground() {
  return getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#efefef";
}

/** 克隆一段页面内容，去掉按钮和 id，展开折叠内容。 */
function cloneForExport(node, { openDetails = true } = {}) {
  const clone = node.cloneNode(true);
  clone.removeAttribute("id");
  clone.querySelectorAll("[id]").forEach((item) => item.removeAttribute("id"));
  prepareTimelineForExport(node, clone);
  clone.querySelectorAll("button, .news-link[target]").forEach((item) => item.remove());
  unfoldForExport(clone);
  clone.querySelectorAll("details").forEach((item) => { if (openDetails) item.open = true; else item.remove(); });
  clone.querySelectorAll(".news-list").forEach((item) => { item.style.maxHeight = "none"; item.style.overflow = "visible"; });
  return clone;
}

function exportHeader(subtitle = "") {
  const head = document.createElement("div");
  head.className = "export-head";
  const quote = $("#connection")?.textContent || "";
  head.innerHTML = `<img src="/short-emotion/logo.svg?v=2" alt="Market Emotion"><div><b>${escapeHtml(`短线情绪 · ${CFG.label}`)}${subtitle ? ` · ${escapeHtml(subtitle)}` : ""}</b><small>${escapeHtml(quote)}</small></div>`;
  return head;
}

// 分享图底部：品牌 + 网址 + 二维码（https://lfjmwl.com，已登录进看板，未登录到介绍页）
function exportFooter() {
  const footer = document.createElement("div");
  footer.className = "export-footer";
  footer.innerHTML = `<div class="export-footer-text"><b>Market Emotion · 短线情绪</b><span>扫码查看每日 A股短线情绪</span><small>lfjmwl.com · ${escapeHtml("仅用于研究与情绪观察，不构成投资建议")}</small></div><img class="export-qr" src="/short-emotion/qr-site.svg?v=3" alt="lfjmwl.com">`;
  return footer;
}

async function renderShell(nodes, extraClass = "") {
  const host = document.createElement("div");
  host.className = "export-host";
  const shell = document.createElement("div");
  shell.className = `export-shell ${extraClass}`.trim();
  shell.style.width = `${EXPORT_WIDTH}px`;
  shell.append(...nodes);
  host.append(shell);
  document.body.append(host);
  try {
    await new Promise((resolve) => setTimeout(resolve, 60)); // 等一帧排版（不用 requestAnimationFrame：页面在后台时它不会触发）
    const height = Math.ceil(shell.scrollHeight);
    if (height > 30000) throw new Error("页面过长，请改用「导出小卡」");
    // iOS Safari 单张 canvas 约 1600 万像素上限，按尺寸自动降低倍率。
    // 浏览器 canvas 单边最多约 16384 像素，长图再按高度限制倍率，避免底部被截掉。
    const pixelRatio = Math.max(0.5, Math.min(2, window.devicePixelRatio || 1, Math.sqrt(16_000_000 / (EXPORT_WIDTH * height)), 16_000 / height));
    // skipFonts：不去下载网页字体（大陆网络下 Google 字体请求可能一直挂着），直接用系统字体；每张最多 20 秒
    let timer;
    const blob = await Promise.race([
      window.htmlToImage.toBlob(shell, { width: EXPORT_WIDTH, height, pixelRatio, backgroundColor: exportBackground(), skipFonts: true }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("生成超时，请重试")), 20_000); })
    ]).finally(() => clearTimeout(timer));
    if (!blob) throw new Error("浏览器未能生成图片");
    return blob;
  } finally {
    host.remove();
  }
}

/** 小卡：每个模块一张，标题 + 行情时间 + 模块内容 + 免责声明。 */
function exportCardSources() {
  const title = (node, fallback) => node?.querySelector(".card-title")?.textContent?.trim() || fallback;
  const sources = [];
  const add = (node, name, options) => { if (node && node.offsetParent !== null) sources.push({ node, name: title(node, name), ...options }); };
  add($(".pulse-card"), "情绪与打法");
  const metrics = $(".metric-strip");
  if (metrics) sources.push({ node: metrics, name: "核心指标" });
  $$("#breadth .card").forEach((card) => add(card, "广度"));
  // 异动：取当前筛选下的前 3 个方向，各自一张（不含个股分层明细）
  $$(".anomaly-card").slice(0, 3).forEach((card) => {
    const name = card.querySelector(".anomaly-card-head b")?.textContent?.trim() || "";
    sources.push({ node: card, name: `${$("#anomaly-title")?.textContent || ""} · ${name}`, openDetails: false });
  });
  add($("#theme-ranking"), "热度排名");
  add($(".catalyst-panel"), "事件催化");
  add($(".timeline-panel"), "情绪路径");
  const linkageCard = $("#global-card");
  if (linkageCard && linkageCard.offsetParent !== null) {
    for (const group of globalLinkage?.groups || []) {
      if (!group.themes?.length) continue;
      const clone = cloneForExport(linkageCard);
      const marketGroups = [...clone.querySelectorAll(".gl-group[data-market]")];
      const marketGroup = marketGroups.find((item) => item.dataset.market === group.market);
      if (!marketGroup) continue;
      marketGroups.filter((item) => item !== marketGroup).forEach((item) => item.remove());
      marketGroup.querySelector(".gl-group-head")?.remove();
      clone.querySelector(".card-title").textContent = group.label;
      clone.querySelector(".gl-summary").innerHTML = glSummary([group], globalLinkage.tradingDate);
      clone.querySelector(".gl-note").textContent = glNoteText(group.market);
      sources.push({ clone, name: group.label });
    }
  }
  return sources;
}

async function exportLongImage() {
  const main = document.querySelector("main");
  const clone = cloneForExport(main);
  const active = $(".anomaly-filter.active");
  if (active) {
    const marker = document.createElement("span");
    marker.className = "export-filter-marker";
    marker.textContent = `当前视图：${active.textContent}`;
    clone.querySelector(".anomaly-toolbar")?.prepend(marker);
  }
  clone.querySelectorAll(".status-bar").forEach((item) => item.remove());
  const blob = await renderShell([exportHeader(), clone, exportFooter()]);
  return [{ blob, name: `AI短线情绪-${CFG.label}-${exportDay()}.png`, title: "长图" }];
}

async function exportSmallCards(onProgress) {
  const sources = exportCardSources();
  const files = [];
  for (let index = 0; index < sources.length; index += 1) {
    const source = sources[index];
    onProgress?.(index + 1, sources.length);
    const clone = source.clone || cloneForExport(source.node, { openDetails: source.openDetails !== false });
    const blob = await renderShell([exportHeader(source.name), clone, exportFooter()], "export-card");
    files.push({ blob, name: `AI短线情绪-${CFG.label}-${exportDay()}-${String(index + 1).padStart(2, "0")}.png`, title: source.name });
  }
  return files;
}

function downloadBlob(blob, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 4000);
}

async function shareOrDownload(files) {
  const asFiles = typeof File === "function" ? files.map((item) => new File([item.blob], item.name, { type: "image/png" })) : [];
  if (asFiles.length && window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: asFiles })) {
    await navigator.share({ files: asFiles, title: "AI短线情绪" }).catch((error) => { if (error?.name !== "AbortError") throw error; });
    return;
  }
  for (const item of files) {
    downloadBlob(item.blob, item.name);
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
}

/** 小卡预览：可逐张保存，也可一次全部分享/下载。手机上长按图片也能存到相册。 */
function showGallery(files) {
  closeGallery();
  const urls = files.map((item) => URL.createObjectURL(item.blob));
  const overlay = document.createElement("div");
  overlay.className = "export-gallery";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-label", "导出小卡");
  overlay.innerHTML = `<div class="gallery-sheet"><div class="gallery-head"><b>导出小卡 · ${files.length} 张</b><button class="pill-btn gallery-all" type="button">全部保存</button><button class="nav-btn gallery-close" type="button" aria-label="关闭">✕</button></div><p class="gallery-hint">点单张图片下方的「保存」逐张保存；手机上也可以长按图片存到相册。</p><div class="gallery-grid">${files.map((item, index) => `<figure><img src="${urls[index]}" alt="${escapeHtml(item.title)}"><figcaption><span>${escapeHtml(item.title)}</span><button class="gallery-save" type="button" data-index="${index}">保存</button></figcaption></figure>`).join("")}</div></div>`;
  overlay.addEventListener("click", async (event) => {
    if (event.target === overlay || event.target.closest(".gallery-close")) return closeGallery();
    const save = event.target.closest(".gallery-save");
    if (save) return shareOrDownload([files[Number(save.dataset.index)]]).catch((error) => toast(`保存失败：${error.message}`, true));
    if (event.target.closest(".gallery-all")) return shareOrDownload(files).catch((error) => toast(`保存失败：${error.message}`, true));
  });
  overlay._urls = urls;
  document.body.append(overlay);
  document.body.classList.add("gallery-open");
}

function closeGallery() {
  const overlay = $(".export-gallery");
  if (!overlay) return;
  (overlay._urls || []).forEach((url) => URL.revokeObjectURL(url));
  overlay.remove();
  document.body.classList.remove("gallery-open");
}

let exporting = false;
async function runExport(kind) {
  closeExportMenu();
  if (exporting) return;
  if (!data) return toast("当前没有可导出的短线情绪数据", true);
  const button = $("#export-image");
  exporting = true;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  reportToolbarState({ exporting: true });
  try {
    await loadImageExporter();
    if (kind === "cards") {
      toast("正在生成小卡…");
      const files = await exportSmallCards((current, total) => toast(`正在生成小卡 ${current}/${total}…`));
      showGallery(files);
      toast(`已生成 ${files.length} 张小卡`);
    } else {
      toast("正在生成长图…");
      await shareOrDownload(await exportLongImage());
      toast("长图已生成");
    }
  } catch (error) {
    toast(`导出图片失败：${error instanceof Error ? error.message : String(error)}`, true);
  } finally {
    exporting = false;
    button.disabled = false;
    button.removeAttribute("aria-busy");
    reportToolbarState({ exporting: false });
  }
}

function closeExportMenu() {
  $(".export-menu:not(.account-menu)")?.remove();
  $("#export-image")?.setAttribute("aria-expanded", "false");
}

function toggleExportMenu(event) {
  event.stopPropagation();
  closeAccountMenu();
  if ($(".export-menu:not(.account-menu)")) return closeExportMenu();
  const menu = document.createElement("div");
  menu.className = "export-menu";
  menu.setAttribute("role", "menu");
  menu.innerHTML = '<button type="button" role="menuitem" data-export="long"><b>导出长图</b><small>整页一张，适合存档</small></button><button type="button" role="menuitem" data-export="cards"><b>导出小卡</b><small>每个区块一张，适合分享</small></button>';
  menu.addEventListener("click", (clickEvent) => {
    const item = clickEvent.target.closest("[data-export]");
    if (item) runExport(item.dataset.export);
  });
  $(".tabs-wrap").append(menu); // 导出按钮在分栏右侧，菜单从这里展开
  $("#export-image").setAttribute("aria-expanded", "true");
}

// 账号：顶栏右侧显示登录的邮箱与「退出登录」。按钮一开始就显示（看板只有登录后才进得来），
// 只在登录未开启时移除，避免读到账号后才插入按钮、把导出按钮挤动（顶栏闪烁）。
let accountEmail = "";

async function loadAccount() {
  try {
    const response = await fetch("/api/auth?action=me", { headers: { Accept: "application/json" }, credentials: "same-origin" });
    const payload = await response.json().catch(() => ({}));
    if (payload.enabled === false) return $("#account")?.remove();
    if (!response.ok) return;
    if (!payload.user) return goLogin();
    accountEmail = payload.user.email || "";
  } catch {}
}

function closeAccountMenu() {
  $(".account-menu")?.remove();
  $("#account")?.setAttribute("aria-expanded", "false");
}

function toggleAccountMenu(event) {
  event.stopPropagation();
  closeExportMenu();
  if ($(".account-menu")) return closeAccountMenu();
  const menu = document.createElement("div");
  menu.className = "export-menu account-menu";
  menu.setAttribute("role", "menu");
  // 点邮箱进入个人页面
  const who = document.createElement("a");
  who.className = "account-who";
  who.href = "/account";
  who.setAttribute("role", "menuitem");
  who.innerHTML = "<b></b>";
  who.querySelector("b").textContent = accountEmail || "—";
  const logout = document.createElement("button");
  logout.type = "button";
  logout.setAttribute("role", "menuitem");
  logout.innerHTML = `<b>退出登录</b>`;
  logout.addEventListener("click", async () => {
    logout.disabled = true;
    try { await fetch("/api/auth?action=logout", { method: "POST", credentials: "same-origin" }); } catch {}
    location.replace("/about");
  });
  menu.append(who, logout);
  $(".nav").append(menu);
  $("#account").setAttribute("aria-expanded", "true");
}

document.addEventListener("click", (event) => {
  if (!event.target.closest(".export-menu")) {
    closeExportMenu();
    closeAccountMenu();
  }
});
document.addEventListener("keydown", (event) => { if (event.key === "Escape") { closeExportMenu(); closeAccountMenu(); closeGallery(); } });

// 「刷新」= 真实调用 Wind MCP，每次真正触发更新扣 5 积分（别人正在刷新、10 分钟内刚更新过、非交易时段时不触发也不扣分）。
// 收盘后若当日快照还停在 15:00 之前（定时任务被延迟），也可以刷新补收盘数据。
// 服务端触发 GitHub Actions 数据任务，页面显示「数据更新中」并轮询进度，任务完成后读取新快照。
const REFRESH_TIMEOUT_MS = 6 * 60_000;
const refreshRun = { active: false, step: "", startedAt: 0, requestedAt: null, runId: null, timer: null, ticker: null };

/** 与服务端（api/short-emotion.js refreshAllowed）一致：工作日 09:15–15:05，或收盘后当日快照还早于 15:00。 */
function shanghaiNow(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date).map((part) => [part.type, part.value]));
  return { day: `${parts.year}${parts.month}${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute), weekday: !["Sat", "Sun"].includes(parts.weekday) };
}

function refreshWindowOpen(date = new Date()) {
  const { minute, weekday } = shanghaiNow(date);
  return weekday && minute >= 9 * 60 + 15 && minute <= 15 * 60 + 5;
}

/** 当日快照的行情时间（分钟），不是今天的行情时返回 null。 */
function todayQuoteMinute(date = new Date()) {
  const match = String(data?.quoteTime || "").match(/^(\d{8})\s+(\d{2}):(\d{2})/);
  if (!match || match[1] !== shanghaiNow(date).day) return null;
  return Number(match[2]) * 60 + Number(match[3]);
}

function closeSnapshotMissing(date = new Date()) {
  const { minute, weekday } = shanghaiNow(date);
  const quoteMinute = todayQuoteMinute(date);
  return weekday && minute > 15 * 60 + 5 && quoteMinute != null && quoteMinute < 15 * 60;
}

function refreshAllowed(date = new Date()) {
  return refreshWindowOpen(date) || closeSnapshotMissing(date);
}

/** 不能刷新时的提示：收盘后已有收盘数据，或开盘前 / 周末 / 休市。 */
function closedMessage() {
  const { minute, weekday } = shanghaiNow();
  if (weekday && minute > 15 * 60 + 5 && (todayQuoteMinute() ?? 0) >= 15 * 60) return "已是今日收盘数据，无需刷新";
  return "非交易时段，当前显示最近一次收盘数据";
}

function updateRefreshButton() {
  const button = $("#refresh");
  if (!button) return;
  if (refreshRun.active) {
    button.disabled = true;
    button.textContent = "更新中…";
    button.title = "正在获取最新数据";
    return;
  }
  if (button.dataset.loading === "1") return;
  button.disabled = false;
  button.textContent = "刷新";
  button.title = refreshAllowed() ? (refreshWindowOpen() ? "获取最新数据" : "补取今日收盘数据") : closedMessage();
}

const REFRESH_STEPS = {
  submitted: "已开始更新…",
  queued: "准备更新…",
  in_progress: "正在更新数据…",
  reading: "即将完成…"
};

function renderRefreshState() {
  const bar = $(".status-bar");
  bar?.classList.toggle("updating", refreshRun.active);
  if (refreshRun.active) {
    const seconds = Math.max(0, Math.round((Date.now() - refreshRun.startedAt) / 1000));
    $("#connection-dot").className = "status-dot updating";
    setText("#connection", "数据更新中");
    setText("#quote-time", `${REFRESH_STEPS[refreshRun.step] || REFRESH_STEPS.submitted} 已用时 ${seconds} 秒（约 1–2 分钟）`);
  } else if (data) {
    renderHeader();
  }
  updateRefreshButton();
}

function stopRefresh() {
  refreshRun.active = false;
  clearTimeout(refreshRun.timer);
  clearInterval(refreshRun.ticker);
  refreshRun.timer = null;
  refreshRun.ticker = null;
  renderRefreshState();
}

function beginRefresh({ requestedAt = null, runId = null, step = "submitted", startedAt = Date.now(), poll = true } = {}) {
  Object.assign(refreshRun, { active: true, step, startedAt, requestedAt, runId });
  clearInterval(refreshRun.ticker);
  refreshRun.ticker = setInterval(renderRefreshState, 1000);
  renderRefreshState();
  if (poll) pollRefresh();
}

async function finishRefresh(success) {
  if (!success) {
    stopRefresh();
    toast("暂时没能更新，先显示上一次的数据", true);
    return;
  }
  refreshRun.step = "reading";
  renderRefreshState();
  const before = data?.storedAt || null;
  readFresh = true;
  try {
    stopRefreshKeepingBar();
    await loadEmotion(true);
  } finally {
    readFresh = false;
    stopRefresh();
  }
  const after = data?.storedAt || null;
  const label = localTimeLabel(after);
  if (after && after !== before) {
    toast(`已更新至 ${label}`);
    const stamp = $("#quote-time");
    stamp?.classList.remove("just-updated");
    void stamp?.offsetWidth;
    stamp?.classList.add("just-updated");
  } else {
    toast(label ? `已是最新（${label}）` : "已是最新");
  }
}

// 读取新数据时保留「数据更新中」的显示，直到渲染完成。
function stopRefreshKeepingBar() {
  clearTimeout(refreshRun.timer);
  refreshRun.timer = null;
}

async function pollRefresh() {
  clearTimeout(refreshRun.timer);
  if (!refreshRun.active) return;
  if (Date.now() - refreshRun.startedAt > REFRESH_TIMEOUT_MS) {
    stopRefresh();
    toast("更新时间较长，先显示上一次的数据", true);
    return;
  }
  try {
    const payload = await api("refresh-status", { fresh: true });
    if (showRefund(payload.refund)) return stopRefresh();
    const run = payload.run;
    // 只认这次刷新对应的任务：已知任务 id，或提交之后才创建的任务（避免把上一次已完成的任务当成这次）
    const mine = run && (refreshRun.runId ? run.id === refreshRun.runId : Boolean(refreshRun.requestedAt) && Date.parse(run.createdAt) >= Date.parse(refreshRun.requestedAt) - 30_000);
    if (mine) {
      refreshRun.runId = run.id;
      if (run.status === "completed") return finishRefresh(run.conclusion === "success");
      refreshRun.step = run.status === "in_progress" ? "in_progress" : "queued";
      renderRefreshState();
    }
  } catch {
    // 网络抖动：继续轮询
  }
  refreshRun.timer = setTimeout(pollRefresh, 4000);
}

async function handleManualRefresh() {
  if (refreshRun.active) return;
  if (!refreshAllowed()) {
    toast(closedMessage());
    return;
  }
  beginRefresh({ step: "submitted", poll: false }); // 先显示「数据更新中」，提交成功后再轮询进度
  try {
    const response = await fetch(`${API_BASE}?market=${MARKET}&action=refresh`, { method: "POST", headers: { Accept: "application/json" } });
    const payload = await response.json().catch(() => ({}));
    setBalance(payload.balance);
    if (!response.ok) throw Object.assign(new Error(payload.error || `请求失败 (${response.status})`), { code: payload.code });
    if (payload.reason === "closed" || payload.reason === "fresh") {
      stopRefresh();
      const label = localTimeLabel(payload.storedAt);
      toast(payload.reason === "closed" ? closedMessage() : `数据刚更新${label ? `（${label}）` : ""}，无需刷新`);
      return;
    }
    if (payload.dispatched) {
      refreshRun.requestedAt = payload.requestedAt;
      if (payload.charged > 0) toast(Number.isFinite(Number(payload.balance)) ? `正在获取最新数据，剩余 ${payload.balance} 积分` : "正在获取最新数据");
    } else if (payload.run) {
      // 其他人刚刚发起过刷新：直接跟随那一次的进度
      refreshRun.runId = payload.run.id;
      if (payload.run.status === "completed") return finishRefresh(payload.run.conclusion === "success");
    }
    pollRefresh();
  } catch (error) {
    stopRefresh();
    if (error.code === "login_required") return goLogin();
    if (error.code === "insufficient_points") return showPointsShortage({ balance: error.balance });
    toast(error.code === "not_configured" ? "暂时无法刷新，当前为最近一次更新" : "刷新失败，请稍后再试", true);
  }
}

// 刷新没跑成、服务器已退回积分（见 api/short-emotion.js refresh-status）：更新余额并提示。
function showRefund(refund) {
  if (!refund) return false;
  setBalance(refund.balance);
  toast(Number.isFinite(Number(refund.balance)) ? `本次更新未完成，已退回积分，剩余 ${refund.balance} 积分` : "本次更新未完成，已退回积分", true);
  return true;
}

// 打开页面时如果已有进行中的刷新（例如别人刚点过），同样显示「数据更新中」并等它完成。
async function resumeRunningRefresh() {
  try {
    const payload = await api("refresh-status", { fresh: true });
    if (showRefund(payload.refund)) return;
    const run = payload.run;
    if (run && run.status !== "completed" && Date.now() - Date.parse(run.createdAt) < REFRESH_TIMEOUT_MS) {
      beginRefresh({ runId: run.id, step: run.status === "in_progress" ? "in_progress" : "queued", startedAt: Date.parse(run.createdAt) });
    }
  } catch {}
}

setInterval(updateRefreshButton, 30_000);

let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (data) renderTimeline(); }, 150);
});

function bindEvents() {
  $("#refresh").addEventListener("click", handleManualRefresh);
  $("#export-image").addEventListener("click", toggleExportMenu);
  $("#account").addEventListener("click", toggleAccountMenu);

  $$(".anomaly-filter").forEach((button) => button.addEventListener("click", () => {
    anomalyFilter = button.dataset.anomalyFilter;
    $$(".anomaly-filter").forEach((item) => item.classList.toggle("active", item === button));
    renderAnomalies();
  }));
  $$(".timeline-toggle").forEach((button) => button.addEventListener("click", () => {
    timelineMode = button.dataset.timelineMode;
    $$(".timeline-toggle").forEach((item) => {
      const active = item === button;
      item.classList.toggle("active", active);
      item.setAttribute("aria-pressed", String(active));
    });
    renderTimeline();
  }));
  $$(".tab-btn").forEach((button) => button.addEventListener("click", () => {
    setActiveTab(button.dataset.target);
    const section = document.getElementById(button.dataset.target);
    if (!section) return;
    section.tabIndex = -1;
    section.focus({ preventScroll: true });
    section.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
  }));
  watchSections();
}

function setActiveTab(target) {
  $$(".tab-btn").forEach((item) => {
    const active = item.dataset.target === target;
    if (active) item.setAttribute("aria-current", "location");
    else item.removeAttribute("aria-current");
    item.classList.toggle("active", active);
    // 手机上分栏可横向滚动：只调整分栏自身的横向位置，不触发页面滚动。
    const bar = item.parentElement;
    if (active && bar && (item.offsetLeft < bar.scrollLeft || item.offsetLeft + item.offsetWidth > bar.scrollLeft + bar.clientWidth)) {
      bar.scrollTo({ left: item.offsetLeft - 16, behavior: "smooth" });
    }
  });
}

// 滚动时高亮当前分区（同主站分栏的选中态）。
function watchSections() {
  if (!("IntersectionObserver" in window)) return;
  const visible = new Map();
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => visible.set(entry.target.id, entry.isIntersecting));
    const current = $$(".tab-btn").map((button) => button.dataset.target).find((id) => visible.get(id));
    if (current) setActiveTab(current);
  }, { rootMargin: "-120px 0px -55% 0px" });
  $$(".tab-btn").forEach((button) => { const section = document.getElementById(button.dataset.target); if (section) observer.observe(section); });
}

applyMarketCopy();
bindEvents();
loadAccount();
loadEmotion().then(resumeRunningRefresh);
