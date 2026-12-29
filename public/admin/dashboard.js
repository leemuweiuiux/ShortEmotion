// 管理后台总览（2026-12-05）：看板更新摘要、增长漏斗、核心数字对比前 7 日、待办、最近注册；以及「看板更新」页与「用户与渠道」的最近注册列表。
// 数据：/api/admin?action=dashboard（数据库 admin_dashboard）与 action=health（数据分支与 GitHub Actions）。
const esc = (value) => String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
const number = (value) => (Number.isFinite(Number(value)) ? Number(value).toLocaleString("zh-CN") : "—");
const pad = (value) => String(value).padStart(2, "0");

export const FEATURE_NAMES = {
  home: "首页", about: "产品介绍", login: "登录", shortemotion: "短线情绪", anomalies: "题材异动", technicalanalysis: "个股分析",
  sectorflow: "资金流向", etfflow: "宽基ETF", qdii: "QDII 温度计", watchlist: "关注", limitup: "涨停情绪", kandian: "每日看点",
  article: "看点文章", market: "市场", themes: "题材", gold: "金价", events: "事件看板", secondwave: "题材二波", macro: "宏观流动性", decision: "A股投资决策", activeetf: "主动ETF持仓", ai: "AI 介绍",
  mcp: "MCP", changelog: "更新日志", invite: "邀请", redemption: "兑换码", buypoints: "积分充值", signin: "签到", account: "个人中心"
};
export const SOURCE_NAMES = { qr: "分享图二维码", invite: "邀请链接", redeem: "兑换码", direct: "直接访问", unknown: "未记录" };
export const STATUS = { incomplete: ["采样不全", "warn"], ok: ["正常", "ok"], late: ["延迟", "warn"], failed: ["失败", "bad"], missing: ["无数据", "bad"], unknown: ["读不到", "warn"] };

/** 相对时间：「3 分钟前」「今天 15:35」「12-04 15:35」。 */
export function whenLabel(value, now = new Date()) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return "—";
  const minutes = Math.round((now - date) / 60000);
  if (minutes >= 0 && minutes < 60) return minutes <= 1 ? "刚刚" : `${minutes} 分钟前`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay ? `今天 ${time}` : `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`;
}

/** 与前 7 日比较：「+3」「-2」「持平」；前 7 日为 0 时只显示新增。 */
export function delta(current, previous) {
  const c = Number(current) || 0;
  const p = Number(previous) || 0;
  const diff = Math.round((c - p) * 10) / 10;
  if (!diff) return { text: "持平", tone: "" };
  return { text: `${diff > 0 ? "+" : ""}${number(diff)}`, tone: diff > 0 ? "up" : "down" };
}
const rate = (part, whole) => (Number(whole) > 0 ? `${Math.round((100 * Number(part)) / Number(whole))}%` : "—");

export const FUNNEL_STEPS = [
  ["about", "产品介绍访客"], ["login", "打开登录页"], ["send", "点发送验证码"], ["signup", "完成注册"], ["returned", "注册后再回来"]
];

export function funnelHtml(windows, range = "week") {
  const cur = windows?.[range] || {};
  const prev = range === "week" ? windows?.prev || {} : null;
  const top = Math.max(1, ...FUNNEL_STEPS.map(([key]) => Number(cur[key]) || 0));
  return FUNNEL_STEPS.map(([key, label], i) => {
    const value = Number(cur[key]) || 0;
    const width = Math.max(2, Math.round((100 * value) / top));
    const conv = i ? `<small>${rate(value, cur[FUNNEL_STEPS[i - 1][0]])}</small>` : "<small>&nbsp;</small>";
    const d = prev ? delta(value, prev[key]) : null;
    return `<div class="funnel-row"><span>${esc(label)}</span><div class="funnel-track"><i style="width:${width}%"></i></div>` +
      `<b>${number(value)}${d ? `<em class="${d.tone}">（${esc(d.text)}）</em>` : ""}</b>${conv}</div>`;
  }).join("");
}

export function kpisHtml(data) {
  const week = data?.windows?.week || {};
  const prev = data?.windows?.prev || {};
  const items = [
    ["累计注册", data?.totalUsers, null],
    ["新注册", week.signup, prev.signup],
    ["活跃用户（去重）", week.active, prev.active],
    ["日均活跃", week.dauAvg, prev.dauAvg],
    ["访客（去重）", week.visitors, prev.visitors],
    ["页面浏览", week.pv, prev.pv]
  ];
  return items.map(([label, value, before]) => {
    const d = before == null ? null : delta(value, before);
    return `<div><span>${esc(label)}</span><strong>${number(value)}</strong>${d ? `<small class="kpi-delta ${d.tone}">较前 7 日 ${esc(d.text)}</small>` : '<small class="kpi-delta">全部历史</small>'}</div>`;
  }).join("");
}

export function todoItems(todo = {}, health = null) {
  const items = [];
  const bad = (health?.boards || []).filter((b) => b.status !== "ok");
  if (bad.length) items.push(["bad", `${bad.length} 个看板更新异常：${bad.map((b) => b.name).join("、")}`, "#health"]);
  const loginBad = loginIssue(health?.login);
  if (loginBad) items.push(["bad", `登录异常：${loginBad}`, "#health"]);
  if (Number(todo.candidates)) items.push(["", `${number(todo.candidates)} 个新闻发现的候选事件待登记`, "#events"]);
  if (Number(todo.bannersEnding)) items.push(["warn", `${number(todo.bannersEnding)} 条 Banner 3 天内到期`, "#banner"]);
  if (Number(todo.codesEnding)) items.push(["warn", `${number(todo.codesEnding)} 个兑换码 3 天内到期`, "#redemption"]);
  if (todo.mailConfigured === false) items.push(["warn", "邮件服务未配置（缺少 RESEND_API_KEY）", "#mail"]);
  const subscribers = Number(todo.mail?.all ?? todo.mail?.subscribers);
  if (todo.mail && Number.isFinite(subscribers) && subscribers === 0) items.push(["", "产品更新邮件还没有订阅者", "#mail"]);
  if (!Number(todo.bannersLive)) items.push(["", "首页与介绍页目前没有生效的 Banner", "#banner"]);
  return items;
}

export function recentRowsHtml(users = [], now = new Date()) {
  if (!users.length) return '<tr><td colspan="7" class="admin-empty">暂无注册用户</td></tr>';
  return users.map((u) => {
    const features = (u.features || []).map((f) => FEATURE_NAMES[f] || f).join("、") || "—";
    const last = u.lastActive ? (u.lastActive === now.toISOString().slice(0, 10) ? "今天" : String(u.lastActive).slice(5)) : "未回访";
    return `<tr><th scope="row"><span class="admin-code">${esc(u.code)}</span></th><td>${esc(whenLabel(u.signedUpAt, now))}</td>` +
      `<td>${esc(SOURCE_NAMES[u.source] || u.source || "未记录")}</td><td>${esc(last)}</td><td>${number(u.activeDays30)}</td>` +
      `<td class="wrap">${esc(features)}</td><td>${number(u.watch)}</td></tr>`;
  }).join("");
}

export function healthRowsHtml(health, now = new Date()) {
  const rows = (health?.boards || []).map((b) => {
    const [label, tone] = STATUS[b.status] || [b.status, ""];
    const runs = b.runs;
    const runText = runs ? `${number(runs.today.success)} 成功${runs.today.failure ? ` · <b class="bad">${number(runs.today.failure)} 失败</b>` : ""}${runs.today.running ? ` · ${number(runs.today.running)} 运行中` : ""}` : '<span class="admin-muted">读不到</span>';
    const fail = runs?.lastFailure ? `<small>最近失败 ${esc(whenLabel(runs.lastFailure.at, now))}${runs.lastFailure.step ? ` · ${esc(runs.lastFailure.step)}` : ""}${runs.lastFailure.url ? ` · <a href="${esc(runs.lastFailure.url)}" target="_blank" rel="noopener">查看</a>` : ""}</small>` : "";
    return `<tr><th scope="row">${esc(b.name)}${b.detail ? `<small>${esc(b.detail)}</small>` : ""}</th>` +
      `<td><span class="health-dot ${tone}">${esc(label)}</span></td>` +
      `<td>${esc(whenLabel(b.lastWrite, now))}${b.status !== "ok" && b.expectedSince ? `<small>应晚于 ${esc(whenLabel(b.expectedSince, now))}</small>` : ""}</td>` +
      `<td><small class="inline">${esc(b.rule || "")}</small></td><td>${runText}${fail}</td></tr>`;
  });
  return rows.join("") || '<tr><td colspan="5" class="admin-empty">暂无数据</td></tr>';
}

// 登录漏斗（2026-12-15）
const LOGIN_ROWS = [
  ["pageView", "打开登录页（人）"], ["sendClick", "点发送验证码（人）"], ["sendOk", "验证码发出"], ["sendFail", "发送失败（服务器）"],
  ["clientTimeout", "网页端超时"], ["clientNetwork", "网页端连不上"], ["clientSlow", "发送很慢（超过 8 秒）"],
  ["verifyOk", "登录成功"], ["verifyFail", "验证失败"], ["notVerified", "发码后 1 小时未登录"]
];
const LOGIN_BAD = new Set(["sendFail", "clientTimeout", "clientNetwork", "clientSlow", "notVerified"]);
/** 近 7 日网页端失败（超时 + 连不上）占点发送人数 20% 以上、或服务器发送失败占 20% 以上，算异常。 */
export function loginIssue(login) {
  const w = login?.d7;
  if (!w) return null;
  const client = (w.clientTimeout || 0) + (w.clientNetwork || 0);
  const tries = Math.max(w.sendClick || 0, (w.sendOk || 0) + (w.sendFail || 0), 1);
  if (client >= 3 && client / tries >= 0.2) return `近 7 日网页端超时或连不上 ${client} 次，占点发送的 ${Math.round(client / tries * 100)}%`;
  if ((w.sendFail || 0) >= 3 && w.sendFail / tries >= 0.2) return `近 7 日验证码发送失败 ${w.sendFail} 次`;
  return null;
}
export function loginRowsHtml(login) {
  if (!login) return '<tr><td colspan="4" class="admin-empty">暂时读不到</td></tr>';
  return LOGIN_ROWS.map(([key, label]) => `<tr><td>${esc(label)}</td>${["today", "d7", "d30"].map((w) => {
    const n = login[w]?.[key] ?? null;
    return `<td class="${LOGIN_BAD.has(key) && n > 0 ? "bad" : ""}">${n === null ? "—" : number(n)}</td>`;
  }).join("")}</tr>`).join("");
}

export function healthSummary(health) {
  if (!health?.boards?.length) return "看板状态暂时读不到";
  const total = health.boards.length;
  const ok = health.boards.filter((b) => b.status === "ok").length;
  const head = ok === total ? `${total} 个看板都已按排程更新` : `${total} 个看板：${ok} 个正常，${total - ok} 个异常`;
  return `${head}${health.closedToday ? "（今天休市）" : ""}`;
}

export function initDashboard({ api, $, toast }) {
  let data = null;
  let health = null;
  let range = "week";
  let loading = null;
  let healthLoading = null;

  function renderTodo() {
    if (!data) return;
    const items = todoItems(data.todo, health);
    $("#dash-todo").innerHTML = items.length
      ? items.map(([tone, text, href]) => `<li class="${tone}"><a href="${href}">${esc(text)}</a></li>`).join("")
      : '<li class="admin-muted">没有待办</li>';
  }
  function render() {
    if (!data) return;
    $("#dash-funnel").innerHTML = funnelHtml(data.windows, range);
    $("#dash-kpis").innerHTML = kpisHtml(data);
    const now = new Date();
    $("#dash-recent").innerHTML = (data.recentUsers || []).slice(0, 6).map((u) =>
      `<li><span class="admin-code">${esc(u.code)}</span><span>${esc(whenLabel(u.signedUpAt, now))} · ${esc(SOURCE_NAMES[u.source] || u.source || "未记录")}</span><b>${u.lastActive ? `活跃 ${number(u.activeDays30)} 天` : "未回访"}</b></li>`).join("")
      || '<li class="admin-muted">暂无注册用户</li>';
    $("#iu-recent").innerHTML = recentRowsHtml(data.recentUsers, now);
    renderTodo();
  }
  function renderHealth() {
    const now = new Date();
    $("#dash-health-summary").textContent = healthSummary(health);
    $("#dash-health").classList.toggle("has-issue", Boolean(health?.boards?.some((b) => b.status !== "ok")));
    const issues = (health?.boards || []).filter((b) => b.status !== "ok");
    $("#dash-health-issues").hidden = !issues.length;
    $("#dash-health-issues").innerHTML = issues.map((b) => `<li class="${(STATUS[b.status] || [])[1] || ""}">${esc(b.name)}：${esc((STATUS[b.status] || [b.status])[0])}，最近更新 ${esc(whenLabel(b.lastWrite, now))}</li>`).join("");
    $("#health-rows").innerHTML = healthRowsHtml(health, now);
    $("#login-funnel-rows").innerHTML = loginRowsHtml(health?.login);
    const loginBad = loginIssue(health?.login);
    $("#login-funnel-alert").textContent = health?.login ? loginBad || "正常" : "—";
    $("#login-funnel-alert").classList.toggle("bad", Boolean(loginBad));
    $("#health-time").textContent = health ? `检查时间 ${whenLabel(health.generatedAt, now)}${health.githubConfigured === false ? " · 未配置 GitHub Token，任务状态读不到" : ""}` : "暂时无法读取";
    const w = health?.lastWind;
    $("#health-wind").textContent = w ? `${whenLabel(w.at, now)}：调用 ${number(w.total)} 次，失败 ${number(w.failed)} 次，接近单次上限 ${number(w.nearLimit)} 次。` : "暂无记录";
    renderTodo();
  }

  async function load() {
    loading ||= api("action=dashboard").then((payload) => { data = payload; render(); }).catch((error) => toast(error.message, true)).finally(() => { loading = null; });
    return loading;
  }
  async function loadHealth(fresh = false) {
    const button = $("#health-refresh");
    if (button) button.disabled = true;
    healthLoading ||= api(`action=health${fresh ? "&fresh=1" : ""}`).then((payload) => { health = payload; renderHealth(); })
      .catch(() => { health = null; renderHealth(); })
      .finally(() => { healthLoading = null; if (button) button.disabled = false; });
    return healthLoading;
  }

  $("#health-refresh")?.addEventListener("click", () => loadHealth(true));
  document.querySelectorAll("[data-funnel]").forEach((button) => button.addEventListener("click", () => {
    range = button.dataset.funnel;
    document.querySelectorAll("[data-funnel]").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
    render();
  }));
  return { load, loadHealth, get data() { return data; } };
}
