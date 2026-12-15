// 管理后台接口（只给管理员；不是管理员一律 404）
//
// GET  /api/admin?action=overview                              总览：只有统计数字
// GET  /api/admin?action=dashboard                             总览（2026-12-05）：增长漏斗、核心数字对比上周、待办、最近注册
// GET  /api/admin?action=health[&fresh=1]                      看板更新：各看板最近写入、应更新到、任务成败
// GET  /api/admin?action=ledger&kind=&from=&to=&user=&before=  积分列表：时间、类型、变动、匿名用户代号，每次 50 笔
// GET  /api/admin?action=lookup&email=                         发放前确认对方：打码邮箱、注册日期
// POST /api/admin?action=grant  body { email, amount, reason }  积分发放（上限由数据库决定；原因 recharge / campaign）
// POST /api/admin?action=undo   body { ledgerId }               撤销自己几分钟内的一笔发放
// GET  /api/admin?action=redemption-list|redemption-detail|redemption-stats；POST redemption-create|redemption-disable  兑换码管理
// GET  /api/admin?action=events                                事件看板：已登记事件、新闻发现的候选事件、取数降级明细
// POST /api/admin?action=event-register   body { keyword, indexCode }  登记候选事件（手动运行 events.yml，几分钟后出现在看板）
// POST /api/admin?action=event-unregister body { id }                  取消后台登记的事件
// GET  insights-users|insights-modules|insights-paths|insights-points    数据页：用户与渠道、模块使用、用户路径、积分收支
// GET  banner-list|changelog-list|mail-counts；POST banner-save|banner-delete|media-upload|changelog-save|changelog-delete|mail-test|mail-send  运营
import { adminOverview, adminLedger, adminLookup, adminGrant, adminUndo, adminMessage, adminRpc, ADMIN, isAdmin } from "./_lib/admin.js";
import { readHealth } from "./_lib/admin-health.js";
import { mailConfigured } from "./_lib/mail.js";
import { readEvents } from "./_lib/events/handler.js";
import { cleanKeyword, cleanIndexCode } from "./_lib/events/registry.js";
import { dispatchEventsRegistry } from "./_lib/short-emotion/github.js";
import { adminRedemption } from "./_lib/redemption.js";
import { adminOps, OPS_GET, OPS_POST } from "./_lib/admin-ops.js";
import { cleanEmail } from "./_lib/login.js";
import { authConfig, resolveSession, isSecureNodeRequest } from "./_lib/session.js";

function readJson(body) {
  if (body && typeof body === "object" && !Buffer.isBuffer(body)) return body;
  try { return JSON.parse(String(body || "{}")); } catch { return {}; }
}

/** POST 只接受本站页面发出的请求（浏览器会带 Origin）。 */
function sameOrigin(req) {
  const origin = req.headers?.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers?.host; } catch { return false; }
}

function send(res, status, body, setCookies = []) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex");
  if (setCookies.length) res.setHeader("Set-Cookie", setCookies);
  res.status(status).json(body);
}

const NOT_FOUND = { error: "接口不存在", code: "not_found" };

export default async function handler(req, res) {
  const action = String(req.query?.action || "");
  const route = `${req.method} ${action}`;
  if (!["GET overview", "GET dashboard", "GET health", "GET ledger", "GET lookup", "POST grant", "POST undo", "GET redemption-list", "GET redemption-detail", "GET redemption-stats", "POST redemption-create", "POST redemption-disable", "GET events", "POST event-register", "POST event-unregister", ...OPS_GET.map((a) => `GET ${a}`), ...OPS_POST.map((a) => `POST ${a}`)].includes(route)) return send(res, 404, NOT_FOUND);
  if (req.method === "POST" && !sameOrigin(req)) return send(res, 404, NOT_FOUND);
  const config = authConfig();
  if (!config) return send(res, 404, NOT_FOUND);
  let session;
  try {
    session = await resolveSession(req.headers?.cookie, { config, secure: isSecureNodeRequest(req), clearOnFailure: false });
  } catch {
    return send(res, 404, NOT_FOUND);
  }
  if (!session.user || !session.accessToken) return send(res, 404, NOT_FOUND, session.setCookies || []);
  const token = session.accessToken;
  try {
    if (action === "events" || action.startsWith("event-")) {
      if (!(await isAdmin(config, token))) return send(res, 404, NOT_FOUND, session.setCookies);
      if (action === "events") {
        const data = await readEvents({ fresh: true });
        return send(res, 200, data ? { day: data.day, generatedAt: data.generatedAt, registered: data.registered || [], candidates: data.candidates || [], errors: data.errors || [] } : { day: null, registered: [], candidates: [], errors: [] }, session.setCookies);
      }
      const body = readJson(req.body);
      if (action === "event-register") {
        const keyword = cleanKeyword(body.keyword);
        const indexCode = body.indexCode ? cleanIndexCode(body.indexCode) : "";
        if (!keyword) return send(res, 400, { ok: false, message: "题材名称只能是 20 字以内的中英文或数字" }, session.setCookies);
        if (body.indexCode && !indexCode) return send(res, 400, { ok: false, message: "指数代码格式不对（如 8841246.WI）" }, session.setCookies);
        const result = await dispatchEventsRegistry({ op: "register", keyword, indexCode });
        console.log(`short-emotion admin event-register ${session.user.id} ${keyword} ${indexCode}`);
        return send(res, 200, { ok: true, ...result }, session.setCookies);
      }
      const id = String(body.id || "");
      if (!/^news-[\u4e00-\u9fa5A-Za-z0-9]{1,20}$/.test(id)) return send(res, 400, { ok: false, message: "只能取消后台登记的事件" }, session.setCookies);
      const result = await dispatchEventsRegistry({ op: "unregister", id });
      console.log(`short-emotion admin event-unregister ${session.user.id} ${id}`);
      return send(res, 200, { ok: true, ...result }, session.setCookies);
    }
    if (OPS_GET.includes(action) || OPS_POST.includes(action)) {
      const payload = req.method === "POST" ? readJson(req.body) : req.query || {};
      return send(res, 200, await adminOps(config, token, action, payload, session.user), session.setCookies);
    }
    if (action.startsWith("redemption-")) {
      const payload = req.method === "POST" ? readJson(req.body) : req.query;
      return send(res, 200, await adminRedemption(config, token, action.slice(11), payload), session.setCookies);
    }
    if (action === "overview") return send(res, 200, await adminOverview(config, token), session.setCookies);
    if (action === "dashboard") {
      const [data, events, mail] = await Promise.all([
        adminRpc(config, token, "admin_dashboard"),
        readEvents({ fresh: false }).catch(() => null),
        adminRpc(config, token, "admin_mail_counts").catch(() => null)
      ]);
      return send(res, 200, { ...data, todo: { ...data.todo, candidates: events?.candidates?.length ?? null, mailConfigured: mailConfigured(), mail } }, session.setCookies);
    }
    if (action === "health") {
      if (!(await isAdmin(config, token))) return send(res, 404, NOT_FOUND, session.setCookies);
      // 登录漏斗（2026-12-15）：读不到时不影响看板更新
      const [health, login] = await Promise.all([readHealth({ fresh: req.query?.fresh === "1" }), adminRpc(config, token, "admin_login_funnel").catch(() => null)]);
      return send(res, 200, { ...health, login }, session.setCookies);
    }
    if (action === "ledger") return send(res, 200, { rows: await adminLedger(config, token, req.query || {}) }, session.setCookies);
    if (action === "lookup") {
      const email = cleanEmail(req.query?.email);
      if (!email) return send(res, 400, { found: false, reason: "bad_email", message: "请输入正确的邮箱" }, session.setCookies);
      const who = await adminLookup(config, token, email);
      return send(res, 200, who.found ? who : { ...who, message: adminMessage(who) }, session.setCookies); // 没注册或还没完成验证
    }
    const body = readJson(req.body);
    if (action === "undo") {
      const ledgerId = Number(body.ledgerId);
      if (!Number.isSafeInteger(ledgerId) || ledgerId <= 0) return send(res, 400, { ok: false, reason: "not_found", message: "找不到这笔发放" }, session.setCookies);
      const result = await adminUndo(config, token, ledgerId);
      console.log(`short-emotion admin undo ${session.user.id} ${result.ok ? `ok ${result.amount}` : result.reason}`);
      return send(res, 200, result, session.setCookies);
    }
    const email = cleanEmail(body.email);
    const amount = Number(body.amount);
    if (!email) return send(res, 400, { ok: false, reason: "bad_email", message: "请输入正确的邮箱" }, session.setCookies);
    if (!Number.isInteger(amount) || amount < 1) return send(res, 400, { ok: false, reason: "bad_amount", message: "请输入正整数的积分" }, session.setCookies); // 上限由数据库检查
    if (!Object.hasOwn(ADMIN.reasons, body.reason)) return send(res, 400, { ok: false, reason: "bad_reason", message: "请选择发放原因" }, session.setCookies);
    const result = await adminGrant(config, token, { email, amount, reason: body.reason });
    console.log(`short-emotion admin grant ${session.user.id} ${result.ok ? `ok ${amount} ${body.reason}` : result.reason}`);
    return send(res, 200, result, session.setCookies);
  } catch (error) {
    const status = error.statusCode || 503;
    return send(res, status, status === 404 ? NOT_FOUND : { error: error.message, message: status === 400 ? error.message : undefined, code: error.code || "admin_unavailable" }, session.setCookies);
  }
}
