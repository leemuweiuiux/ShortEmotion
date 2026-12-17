// 公开市场概览：复用现有摘要、每日看点与最近交易日数据。
import { initLanguage, setText, setAttributeText } from "/shared/lang.js?v=20";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

initLanguage();

// ── 个股技术分析入口：去掉多余空白；空白时不提交 ──
const taForm = $(".ta-tile");
taForm?.addEventListener("submit", (event) => {
  const input = taForm.elements.q;
  input.value = input.value.trim();
  if (!input.value) {
    event.preventDefault();
    input.focus();
  }
});

// ── 今日情绪：A股最新分数（公开摘要），与看板「A股短线情绪」卡同款 ──
const tile = $(".live-tile");
const validScore = (score) => Number.isFinite(score) && score >= 0 && score <= 100;
async function loadLive(tile) {
  const market = tile.dataset.market;
  try {
    const response = await fetch(`/api/short-emotion?market=${market}&resource=summary`, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(String(response.status));
    const payload = await response.json();
    const score = Math.round(Number(payload.score));
    if (payload.score == null || payload.score === "" || !validScore(score)) throw new Error("no score");
    const quote = String(payload.quoteTime || "").match(/^(\d{4})(\d{2})(\d{2})\s+(\d{2}:\d{2})/);
    const day = quote && quote.slice(1, 4).join("-");
    setText($(".live-time", tile), quote ? `行情时间 ${quote[2]}-${quote[3]} ${quote[4]}` : "行情时间待更新");
    $(".live-ring", tile).style.setProperty("--score", score);
    setText($(".live-score", tile), String(score));
    setText($(".live-phase", tile), payload.regime?.phase || "—");
    setText($(".live-summary", tile), payload.regime?.summary || "");
    if (payload.regime?.posture) {
      const posture = $(".live-posture");
      setText(posture, `姿态 · ${payload.regime.posture}`);
      posture.hidden = false;
    }
    $$(".live-dim").forEach((item) => {
      const value = payload.dimensions?.[item.dataset.key];
      if (!validScore(value)) return;
      $("i", item).style.width = `${value}%`;
      $("b", item).textContent = String(Math.round(value));
    });
    return { day, score };
  } catch {
    setText($(".live-time", tile), "行情暂不可用");
    setText($(".live-phase", tile), "待更新");
    setText($(".live-summary", tile), "可先查看历史数据和每日看点。");
    $(".dimensions").hidden = true;
    return null;
  }
}

// ── 每日看点：最新三篇（公开，不需要登录）；繁体时链接到 /zh-hant/news ──
const isHant = () => document.documentElement.dataset.lang === "hant";
function syncNewsLinks() {
  $$("a[data-hant-href]").forEach((link) => { link.href = isHant() ? link.dataset.hantHref : link.dataset.hansHref; });
}
new MutationObserver(syncNewsLinks).observe(document.documentElement, { attributes: true, attributeFilter: ["data-lang"] });
syncNewsLinks();
async function loadNews(list) {
  try {
    const response = await fetch("/api/news?view=latest&limit=3", { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(String(response.status));
    const { items = [] } = await response.json();
    if (!items.length) throw new Error("empty");
    const date = (value) => new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit" }).format(new Date(value));
    list.replaceChildren(...items.map((item, index) => {
      const li = document.createElement("li");
      const link = document.createElement("a");
      link.dataset.hansHref = item.url;
      link.dataset.hantHref = item.hantUrl;
      const meta = document.createElement("small");
      const title = document.createElement("span");
      link.append(meta, title);
      li.append(link);
      setText(meta, [date(item.publishedAt), item.sector].filter(Boolean).join(" · "));
      setText(title, item.title);
      if (index === 0 && item.summary) {
        const summary = document.createElement("p");
        summary.className = "card-desc";
        setText(summary, item.summary);
        link.append(summary);
      }
      return li;
    }));
    list.hidden = false;
    syncNewsLinks();
    $(".news-status").hidden = true;
  } catch {
    setText($(".news-status"), "最新看点暂不可用，可查看全部看点。");
  }
}
const newsList = $(".news-latest");
if (newsList) loadNews(newsList);

// ── 近期短线情绪：最近 5 个交易日（公开，链到 /market/<日期>） ──
function renderTrend(days) {
  // 最新交易日在右，点与日期共用等宽列；分数始终使用 0–100 固定刻度。
  const trend = $(".trend");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS(svg.namespaceURI, "polyline");
  const points = [];
  svg.append(line);
  trend.replaceChildren(svg);
  days.slice().reverse().forEach((item, index) => {
    const y = 100 - item.score;
    points.push(`${(index + .5) * 100 / days.length},${y}`);
    const link = document.createElement("a");
    link.dataset.hansHref = item.url;
    link.dataset.hantHref = item.hantUrl || item.url;
    link.style.setProperty("--point", `${y * .56}px`);
    const score = document.createElement("b");
    score.textContent = String(item.score);
    const date = document.createElement("span");
    date.textContent = item.date.slice(5).replace("-", "/");
    const phase = document.createElement("span");
    setText(phase, item.phase || "—");
    link.append(score, date, phase);
    const limits = `涨停 ${item.limitUp ?? "—"} 家，跌停 ${item.limitDown ?? "—"} 家`;
    const counts = document.createElement("small");
    counts.textContent = [item.limitUp ?? "—", item.limitDown ?? "—"].join("/");
    link.append(counts);
    link.title = limits;
    setAttributeText(link, "aria-label", `${item.date} ${item.closed ? "" : "盘中"} ${item.score} 分，${item.phase || ""}，${limits}`);
    trend.append(link);
  });
  line.setAttribute("points", points.join(" "));
  syncNewsLinks();
  setText($(".recent-note"), days[0].closed ? "涨停 / 跌停（家）" : "盘中 · 涨停 / 跌停（家）");
  $(".recent-status").hidden = true;
  $(".recent-wrap").hidden = false;
}

async function loadRecent() {
  try {
    const response = await fetch("/api/news?view=market-recent&limit=5", { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(String(response.status));
    const { items = [] } = await response.json();
    const days = items.filter(item => validScore(item?.score) && /^\d{4}-\d{2}-\d{2}$/.test(item.date));
    if (!days.length) throw new Error("empty");
    renderTrend(days);
    return days;
  } catch {
    setText($(".recent-status"), "近期走势暂不可用，可查看历史数据。");
    return [];
  }
}

// 两个接口独立渲染。只有日期匹配才链接当日详情，避免把盘中分数和昨日数据拼接。
Promise.all([loadLive(tile), loadRecent()]).then(([live, days]) => {
  const index = days.findIndex(item => item.date === live?.day);
  if (index < 0) return;
  const current = days[index];
  tile.dataset.hansHref = current.url;
  tile.dataset.hantHref = current.hantUrl || current.url;
  syncNewsLinks();
  setText($(".live-tile .detail-label"), "查看当日数据");
  // 仅在收盘数据对齐时展示涨跌家数，盘中历史接口可能比情绪摘要滞后。
  if (current.closed && current.score === live.score && [current.up, current.down].every(n => Number.isInteger(n) && n >= 0)) {
    const breadth = $(".live-breadth");
    const count = new Intl.NumberFormat("zh-CN");
    setText(breadth, `上涨 ${count.format(current.up)} 家，下跌 ${count.format(current.down)} 家`);
    breadth.hidden = false;
  }
  const previous = days[index + 1];
  if (previous?.closed) {
    const change = live.score - previous.score;
    const date = previous.date.slice(5).replace("-", "/");
    setText($(".live-delta"), `较 ${date} ${change === 0 ? "持平" : (change > 0 ? "+" : "") + change + " 分"}`);
  }
});

// ── 邀请链接 /about?invite=SE…：记下邀请码（7 天，登录页自动填好），显示谁邀请你 ──
const INVITE_PATTERN = /^SE[A-HJKMNP-Z2-9]{6}$/;
const inviteCode = String(new URLSearchParams(location.search).get("invite") || "").replace(/\s+/g, "").toUpperCase();
const accountReady = loadAccount();
if (INVITE_PATTERN.test(inviteCode)) {
  try { localStorage.setItem("se_invite", JSON.stringify({ code: inviteCode, at: Date.now() })); } catch {}
  showInvite(inviteCode);
}

async function showInvite(code) {
  try {
    const response = await fetch(`/api/auth?action=invite-check&code=${encodeURIComponent(code)}`, { headers: { Accept: "application/json" } });
    const result = response.ok ? await response.json() : null;
    if (!result?.valid || (await accountReady)) return; // 邀请码不能用，或已经登录：不显示
    const banner = $(".invite-banner");
    if (result.name) $(".invite-banner-name", banner).textContent = result.name; // 姓名原样显示
    banner.hidden = false;
    setText($(".drawer-copy"), "接受邀请，免费注册");
  } catch {}
}

// ── 底部按钮：未登录「登录」，已登录直接「进入首页」；返回是否已登录 ──
async function loadAccount() {
  try {
    const response = await fetch("/api/auth?action=me", { headers: { Accept: "application/json" }, credentials: "same-origin" });
    if (!response.ok) return;
    const payload = await response.json();
    if (payload.enabled === false) {
      setText($(".drawer-copy"), "免费使用，打开网页就能看");
    } else if (payload.user) {
      setText($(".drawer-copy"), `已登录 ${payload.user.email || ""}`.trim());
    } else return false;
    const cta = $(".drawer-cta");
    cta.href = "/home";
    setText(cta, "进入首页");
    return true;
  } catch {
    return false;
  }
}
