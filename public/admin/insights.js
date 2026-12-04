// 管理后台数据页：用户与渠道、模块使用、用户路径、积分收支（接口见 api/_lib/admin-ops.js）。
// 明细只保留 30 天；累计注册由账号建立时间推算，覆盖全部历史。统计排除管理员与不限额账号。
import { miniChart, sparkline, sankey, shortDay, fmt, esc } from "/admin/charts.js?v=1";

export const FEATURE_LABELS = {
  about: "产品介绍", home: "首页", login: "登录", shortemotion: "短线情绪", anomalies: "题材异动", technicalanalysis: "个股分析",
  sectorflow: "资金流向", etfflow: "宽基 ETF", qdii: "QDII 温度计", watchlist: "关注", redemption: "兑换码", limitup: "涨停情绪",
  kandian: "每日看点", article: "看点文章", account: "个人中心", signin: "签到", points: "积分流水", settings: "设置", profile: "个人资料",
  invite: "邀请", legal: "协议与政策", market: "市场", themes: "题材", gold: "金价", events: "事件看板", secondwave: "题材二波",
  marketdata: "每日市场数据", ai: "连接我的 AI", mcp: "MCP Key", buypoints: "积分充值", download: "下载 App", changelog: "更新日志"
};
const SOURCE_LABELS = { direct: "直接访问", invite: "邀请链接", redeem: "兑换码", qr: "分享图二维码", unknown: "未记录（渠道统计上线前）" };
export const featureLabel = (k) => FEATURE_LABELS[k] || k;
const sourceLabel = (k) => SOURCE_LABELS[k] || k;
const pct = (a, b) => (Number(b) > 0 ? `${Math.round((100 * Number(a)) / Number(b))}%` : "—");
const KIND_LABELS = { signup: "注册赠送", signin: "签到", invite_bonus: "邀请奖励", invite_reward: "受邀奖励", admin_grant: "后台发放", admin_revoke: "撤销发放",
  redemption: "兑换码", refresh: "刷新", unlock: "题材异动解锁", refund: "退还", analysis: "个股分析", analysis_refund: "分析退还",
  unlock_limitup: "涨停情绪解锁", unlock_sectorflow: "资金流向解锁", unlock_etfflow: "ETF 解锁", mcp: "MCP 调用", mcp_refund: "MCP 退还", purchase: "积分充值" };

export function initInsights({ api, $, toast }) {
  const loaded = {};

  async function users() {
    const data = await api("action=insights-users");
    const reg = data.registrations || [];
    const total = reg.at(-1)?.total || 0;
    const byDay = new Map(reg.map((r) => [r.day, r]));
    const last30 = (data.active || []).map((a) => a.day);
    const news = last30.map((d) => ({ label: shortDay(d), value: byDay.get(d)?.new || 0 }));
    const sum = (arr) => arr.reduce((t, v) => t + v, 0);
    $("#iu-total").textContent = fmt(total);
    $("#iu-new7").textContent = fmt(sum(news.slice(-7).map((p) => p.value)));
    $("#iu-new30").textContent = fmt(sum(news.map((p) => p.value)));
    const act = data.active || [];
    $("#iu-dau").textContent = fmt(act.at(-1)?.users);
    $("#iu-dau-avg").textContent = act.length ? (sum(act.slice(-7).map((a) => a.users)) / 7).toFixed(1) : "—";
    $("#iu-total-chart").innerHTML = miniChart(reg.map((r) => ({ label: shortDay(r.day), value: r.total, tip: `${r.day} 累计 ${fmt(r.total)} 人（当日 +${fmt(r.new)}）` })), { unit: " 人" });
    $("#iu-new-chart").innerHTML = miniChart(news, { kind: "bar", unit: " 人" });
    $("#iu-dau-chart").innerHTML = miniChart(act.map((a) => ({ label: shortDay(a.day), value: a.users })), { unit: " 人" });
    const ret = (data.retention || []).filter((r) => r.users > 0);
    const r1 = ret.filter((r) => r.d1 != null), r7 = ret.filter((r) => r.d7 != null);
    $("#iu-d1").textContent = pct(sum(r1.map((r) => r.d1)), sum(r1.map((r) => r.users)));
    $("#iu-d7").textContent = pct(sum(r7.map((r) => r.d7)), sum(r7.map((r) => r.users)));
    $("#iu-retention").innerHTML = ret.length ? ret.slice().reverse().map((r) => `<tr><td>${esc(r.day)}</td><td>${fmt(r.users)}</td><td>${r.d1 == null ? "—" : `${fmt(r.d1)}（${pct(r.d1, r.users)}）`}</td><td>${r.d7 == null ? "—" : `${fmt(r.d7)}（${pct(r.d7, r.users)}）`}</td></tr>`).join("")
      : '<tr><td colspan="4" class="admin-empty">近 30 天没有新注册</td></tr>';
    const ch = data.channels || [];
    const maxCh = Math.max(...ch.map((c) => c.recent), 1);
    $("#iu-channels").innerHTML = ch.length ? ch.map((c) => `<tr><td>${esc(sourceLabel(c.source))}</td><td><div class="ch-row-bar"><span style="width:${(100 * c.recent / maxCh).toFixed(0)}%"></span></div>${fmt(c.recent)}</td><td>${fmt(c.total)}</td><td>${c.d1Base ? `${pct(c.d1, c.d1Base)}<small>${fmt(c.d1)}/${fmt(c.d1Base)}</small>` : "—"}</td><td>${c.d7Base ? `${pct(c.d7, c.d7Base)}<small>${fmt(c.d7)}/${fmt(c.d7Base)}</small>` : "—"}</td></tr>`).join("")
      : '<tr><td colspan="5" class="admin-empty">暂无数据</td></tr>';
    $("#iu-source-since").textContent = data.sourceSince ? `渠道从 ${String(data.sourceSince).slice(0, 10)} 开始记录；更早注册的显示为「未记录」。` : "渠道统计刚上线，新注册的用户才会有来源。";
  }

  async function modules() {
    const data = await api("action=insights-modules");
    const rows = data.rows || [];
    $("#im-since").textContent = data.since ? `统计自 ${String(data.since).slice(0, 10)}，明细保留 30 天` : "";
    $("#im-rows").innerHTML = rows.length ? rows.map((r) => `<tr><td>${esc(featureLabel(r.feature))}</td><td>${fmt(r.pvToday)} / ${fmt(r.uvToday)}</td><td>${fmt(r.pv7)} / ${fmt(r.uv7)}</td><td>${fmt(r.pv30)} / ${fmt(r.uv30)}<small>登录 ${fmt(r.users30)}</small></td><td>${sparkline(r.daily || [])}</td></tr>`).join("")
      : '<tr><td colspan="5" class="admin-empty">暂无数据</td></tr>';
  }

  async function paths() {
    const days = $("#ip-days").value, steps = $("#ip-steps").value;
    const data = await api(`action=insights-paths&days=${days}&steps=${steps}`);
    $("#ip-summary").textContent = `近 ${data.days} 天：${fmt(data.sessions)} 次访问（${fmt(data.actors)} 位访客）。连续停留在同一页面只算一步，间隔超过 30 分钟算新的一次访问。`;
    $("#ip-chart").innerHTML = sankey(data, featureLabel);
    $("#ip-entries").innerHTML = (data.entries || []).slice(0, 10).map((e) => `<tr><td>${esc(featureLabel(e.feature))}</td><td>${fmt(e.value)}</td><td>${pct(e.value, data.sessions)}</td></tr>`).join("") || '<tr><td colspan="3" class="admin-empty">暂无数据</td></tr>';
  }

  async function points() {
    const data = await api("action=insights-points");
    const days = data.days || [];
    $("#ipt-circulating").textContent = fmt(data.circulating);
    $("#ipt-issued").textContent = fmt(days.reduce((t, d) => t + d.issued, 0));
    $("#ipt-spent").textContent = fmt(days.reduce((t, d) => t + d.spent, 0));
    $("#ipt-issued-chart").innerHTML = miniChart(days.map((d) => ({ label: shortDay(d.day), value: d.issued })), { kind: "bar", unit: " 分" });
    $("#ipt-spent-chart").innerHTML = miniChart(days.map((d) => ({ label: shortDay(d.day), value: d.spent, accent: true })), { kind: "bar", unit: " 分" });
    $("#ipt-kinds").innerHTML = (data.kinds || []).map((k) => `<tr><td>${esc(KIND_LABELS[k.kind] || k.kind)}</td><td class="plus">${k.issued ? `+${fmt(k.issued)}` : "—"}</td><td class="minus">${k.spent ? `-${fmt(k.spent)}` : "—"}</td><td>${fmt(k.count)}</td><td>${fmt(k.users)}</td></tr>`).join("") || '<tr><td colspan="5" class="admin-empty">近 30 天没有积分变动</td></tr>';
    $("#ipt-mcp").innerHTML = (data.mcp || []).map((m) => `<tr><td><code>${esc(m.method)}</code></td><td>${fmt(m.calls7)}</td><td>${fmt(m.calls)}</td><td>${fmt(m.users)}</td></tr>`).join("") || '<tr><td colspan="4" class="admin-empty">近 30 天还没有 MCP 调用</td></tr>';
  }

  const LOADERS = { users, modules, paths, points };
  async function load(tab, force = false) {
    if (!LOADERS[tab] || (loaded[tab] && !force)) return;
    loaded[tab] = true;
    try { await LOADERS[tab](); }
    catch (error) { loaded[tab] = false; toast(error.message || "读取失败", true); }
  }
  document.querySelectorAll("[data-insights-refresh]").forEach((b) => b.addEventListener("click", () => load(b.dataset.insightsRefresh, true)));
  $("#ip-days")?.addEventListener("change", () => load("paths", true));
  $("#ip-steps")?.addEventListener("change", () => load("paths", true));
  return { load };
}
