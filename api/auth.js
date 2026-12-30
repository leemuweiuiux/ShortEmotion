import { withUsage, browserEvent, recordUsage } from "./_lib/usage.js";
import sandboxCheckout from "./_lib/ecpay-sandbox-api.js";
// 登录接口（配合 /login 页面与 api/_lib/session.js）
//
// GET  /api/auth?action=config   Supabase 项目地址与 Publishable key（公开值），页面用来直接申请 / 验证验证码
// GET  /api/auth?action=me       当前登录的邮箱；未登录时 user 为 null
// POST /api/auth?action=otp      body { email }：由服务器向 Supabase 申请邮箱验证码（未注册的邮箱自动注册）
// POST /api/auth?action=verify   body { email, token }：由服务器验证验证码，成功后直接写入 HttpOnly cookie（90 天）
//   （浏览器只连本站：大陆手机网络、微信内置浏览器直连 supabase.co 时常失败）
// POST /api/auth?action=session  body { access_token, refresh_token }：旧版登录页用：浏览器自己验证后，把凭证换成 HttpOnly cookie
// POST /api/auth?action=logout   退出登录：注销这台设备的凭证并清除 cookie
// GET  /api/auth?action=profile  个人资料（昵称、邮箱、电话区号与号码）；POST 同一地址保存电话（不做手机验证码）
// POST /api/auth?action=nickname-candidate  「换一个」：随机候选昵称（不保存）
// POST /api/auth?action=nickname  { nickname }  换成候选昵称（每 30 天一次）
// GET  /api/auth?action=points   积分余额、今天是否已签到、题材异动解锁到何时，以及最近 20 笔流水；带 before=<id> 时只返回更早的流水
// POST /api/auth?action=signin   每日签到 +5，body { timezone }（浏览器所在时区，第一次签到后固定）
// GET  /api/auth?action=signin-calendar  签到日历：签到过的日子（北京时间）、当天获得的积分与各项积分价格（api/_lib/signin-calendar.js）
// GET  /api/auth?action=invite-check&code=SE…  登录前检查邀请码：{ valid, name, reason, message }（不需要登录）
// GET  /api/auth?action=invite   我的邀请：邀请码、姓名、已邀请 / 已完成人数、累计获得积分、好友列表
// POST /api/auth?action=invite-redeem  body { code }：登录完成后绑定邀请人（只限刚注册的账号）
// GET  /api/auth?action=redemption-preview&code=…  兑换码公开预览（不需要登录，落地页 /redeem 用）
// POST /api/auth?action=redemption-info | redeem-points  body { code }：登录后预览 / 领取兑换码
import { redeemPoints, previewRedemption, maskEmail } from "./_lib/redemption.js";
import { pointsStatus, pointsSignin, pointsHistory } from "./_lib/points.js";
import { signinCalendar } from "./_lib/signin-calendar.js";
import { inviteCheck, inviteMine, inviteRedeem } from "./_lib/invite.js";
import { cleanEmail, cleanToken, sendOtp, verifyOtp } from "./_lib/login.js";
import { authConfig, resolveSession, fetchUser, sessionCookies, clearSessionCookies, parseCookies, isSecureNodeRequest, ACCESS_COOKIE, readProfile, saveProfile, nicknameCandidate, changeNickname, PHONE_COUNTRY_CODES } from "./_lib/session.js";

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

// 「换一个」每人每分钟最多 30 次（每次都查一次数据库）
const candidateLimits = new Map();
function permitCandidate(uid) {
  const now = Date.now(), hit = candidateLimits.get(uid);
  if (hit && hit.until > now && hit.count >= 30) throw Object.assign(new Error("换得太快了，请稍后再试"), { code: "rate_limited", statusCode: 429 });
  if (candidateLimits.size > 10000) candidateLimits.clear();
  candidateLimits.set(uid, hit && hit.until > now ? { ...hit, count: hit.count + 1 } : { count: 1, until: now + 60_000 });
}

function send(res, status, body, setCookies = []) {
  res.setHeader("Cache-Control", "no-store");
  if (setCookies.length) res.setHeader("Set-Cookie", setCookies);
  res.status(status).json(body);
}

async function handler(req, res) {
  const action = String(req.query?.action || "");
  if (action === "ecpay-sandbox") return sandboxCheckout(req, res);
  if (action === "mcp-oauth" && ["resource", "server", "register", "token"].includes(req.query.step)) {
    return (await import("./_lib/mcp/oauth.js")).oauthEndpoint(req, res, authConfig(), req.query.step);
  }
  if (action === "watchlist") return (await import("./_lib/watchlist/service.js")).watchlistHandler(req, res);
  const config = authConfig();
  const secure = isSecureNodeRequest(req);

  if (req.method === "POST" && action === "usage") {
    if (!sameOrigin(req)) return send(res, 403, { error: "来源不允许" });
    const event = browserEvent(readJson(req.body));
    if (!event) return send(res, 400, { error: "无效统计事件" });
    const recorded = await recordUsage(req, event);
    return send(res, recorded ? 200 : 503, { ok: recorded });
  }

  if (req.method === "GET" && action === "config") {
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=300");
    res.status(200).json(config ? { enabled: true, supabaseUrl: config.url, supabaseKey: config.key } : { enabled: false });
    return;
  }

  if (req.method === "GET" && action === "me") {
    if (!config) return send(res, 200, { enabled: false, user: null });
    try {
      const session = await resolveSession(req.headers?.cookie, { config, secure, clearOnFailure: false });
      if (!session.user) return send(res, 200, { enabled: true, user: null }, session.setCookies);
      send(res, 200, { enabled: true, user: { email: session.user.email } }, session.setCookies);
    } catch (error) {
      send(res, 503, { error: error.message, code: "auth_unavailable" });
    }
    return;
  }

  // 个人资料：GET 读取，POST 保存电话（昵称、邮箱只读）
  if (action === "profile" && (req.method === "GET" || req.method === "POST")) {
    if (!config) return send(res, 404, { error: "登录未开启", code: "auth_disabled" });
    if (req.method === "POST" && !sameOrigin(req)) return send(res, 403, { error: "来源不允许", code: "forbidden" });
    try {
      const session = await resolveSession(req.headers?.cookie, { config, secure, clearOnFailure: false });
      if (!session.user) return send(res, 401, { error: "请先登录", code: "login_required" }, session.setCookies);
      if (!session.accessToken) return send(res, 503, { error: "登录服务暂时不可用，请稍后再试", code: "auth_unavailable" }, session.setCookies);
      const profile = req.method === "GET"
        ? await readProfile(config, session.accessToken)
        : await saveProfile(config, session.accessToken, readJson(req.body));
      send(res, 200, { profile, phoneCountryCodes: PHONE_COUNTRY_CODES }, session.setCookies);
    } catch (error) {
      send(res, error.statusCode || 503, { error: error.message, code: error.code || "auth_unavailable" });
    }
    return;
  }

  // 换昵称：「换一个」出随机候选（每人每分钟最多 30 次），「保存」换成候选（每 30 天一次，规则在数据库里）
  if ((action === "nickname-candidate" || action === "nickname") && req.method === "POST") {
    if (!config) return send(res, 404, { error: "登录未开启", code: "auth_disabled" });
    if (!sameOrigin(req)) return send(res, 403, { error: "来源不允许", code: "forbidden" });
    try {
      const session = await resolveSession(req.headers?.cookie, { config, secure, clearOnFailure: false });
      if (!session.user) return send(res, 401, { error: "请先登录", code: "login_required" }, session.setCookies);
      if (!session.accessToken) return send(res, 503, { error: "登录服务暂时不可用，请稍后再试", code: "auth_unavailable" }, session.setCookies);
      if (action === "nickname-candidate") {
        permitCandidate(session.user.id);
        return send(res, 200, { nickname: await nicknameCandidate(config, session.accessToken) }, session.setCookies);
      }
      const result = await changeNickname(config, session.accessToken, readJson(req.body).nickname);
      console.log(`short-emotion nickname changed by user ${session.user.id}`);
      send(res, 200, result, session.setCookies);
    } catch (error) {
      send(res, error.statusCode || 503, { error: error.message, code: error.code || "auth_unavailable", ...(error.nextChangeAt ? { nextChangeAt: error.nextChangeAt } : {}) });
    }
    return;
  }

  if (["redemption-info", "redeem-points"].includes(action) && req.method === "POST") {
    if (!config) return send(res, 404, { error: "登录未开启", code: "auth_disabled" });
    if (!sameOrigin(req)) return send(res, 403, { error: "来源不允许", code: "forbidden" });
    try {
      const session = await resolveSession(req.headers?.cookie, { config, secure, clearOnFailure: false });
      if (!session.user) return send(res, 401, { error: "请先登录", code: "login_required" }, session.setCookies);
      const result = await redeemPoints(config, session.accessToken, readJson(req.body).code, action === "redeem-points");
      // 资格不符时带上当前账号（打码），页面提示「当前登录 a***@…」并可切换账号
      const account = !result.ok && ["ineligible", "audience_new", "audience_old"].includes(result.reason) ? maskEmail(session.user.email) : undefined;
      return send(res, 200, account ? { ...result, account } : result, session.setCookies);
    } catch (error) {
      return send(res, error.statusCode || 503, { error: error.message, code: error.code || "points_unavailable" });
    }
  }

  // 积分：GET 余额与流水，GET signin-calendar 签到日历，POST signin 签到
  if ((["points", "signin-calendar"].includes(action) && req.method === "GET") || (action === "signin" && req.method === "POST")) {
    if (!config) return send(res, 404, { error: "登录未开启", code: "auth_disabled" });
    if (req.method === "POST" && !sameOrigin(req)) return send(res, 403, { error: "来源不允许", code: "forbidden" });
    try {
      const session = await resolveSession(req.headers?.cookie, { config, secure, clearOnFailure: false });
      if (!session.user) return send(res, 401, { error: "请先登录", code: "login_required" }, session.setCookies);
      if (!session.accessToken) return send(res, 503, { error: "积分服务暂时不可用，请稍后再试", code: "points_unavailable" }, session.setCookies);
      if (action === "signin") {
        const result = await pointsSignin(config, session.accessToken, readJson(req.body).timezone);
        return send(res, 200, result, session.setCookies);
      }
      if (action === "signin-calendar") {
        return send(res, 200, await signinCalendar(config, session.accessToken), session.setCookies);
      }
      if (req.query?.before) {
        return send(res, 200, { history: await pointsHistory(config, session.accessToken, { before: req.query.before }) }, session.setCookies);
      }
      const [status, history] = await Promise.all([
        pointsStatus(config, session.accessToken, req.query?.tz),
        pointsHistory(config, session.accessToken)
      ]);
      send(res, 200, { ...status, history }, session.setCookies);
    } catch (error) {
      send(res, error.statusCode || 503, { error: error.message, code: error.code || "points_unavailable" });
    }
    return;
  }

  // 邀请：登录前检查邀请码（不需要登录）
  if (action === "redemption-preview" && req.method === "GET") {
    if (!config) return send(res, 404, { error: "登录未开启", code: "auth_disabled" });
    try {
      send(res, 200, await previewRedemption(config, req.query?.code));
    } catch (error) {
      send(res, error.statusCode || 503, { error: error.message, code: error.code || "redemption_unavailable" });
    }
    return;
  }

  if (action === "invite-check" && req.method === "GET") {
    if (!config) return send(res, 404, { error: "登录未开启", code: "auth_disabled" });
    try {
      send(res, 200, await inviteCheck(config, req.query?.code));
    } catch (error) {
      send(res, error.statusCode || 503, { error: error.message, code: error.code || "invite_unavailable" });
    }
    return;
  }

  // 邀请：GET 我的邀请，POST invite-redeem 绑定邀请人
  if ((action === "invite" && req.method === "GET") || (action === "invite-redeem" && req.method === "POST")) {
    if (!config) return send(res, 404, { error: "登录未开启", code: "auth_disabled" });
    if (req.method === "POST" && !sameOrigin(req)) return send(res, 403, { error: "来源不允许", code: "forbidden" });
    try {
      const session = await resolveSession(req.headers?.cookie, { config, secure, clearOnFailure: false });
      if (!session.user) return send(res, 401, { error: "请先登录", code: "login_required" }, session.setCookies);
      if (!session.accessToken) return send(res, 503, { error: "邀请服务暂时不可用，请稍后再试", code: "invite_unavailable" }, session.setCookies);
      const result = action === "invite"
        ? await inviteMine(config, session.accessToken)
        : await inviteRedeem(config, session.accessToken, readJson(req.body).code);
      if (action === "invite-redeem") console.log(`short-emotion invite ${session.user.id} ${result.ok ? "ok" : result.reason}`);
      send(res, 200, result, session.setCookies);
    } catch (error) {
      send(res, error.statusCode || 503, { error: error.message, code: error.code || "invite_unavailable" });
    }
    return;
  }

  // 公开：Banner（GET banner?placement=home|about）与 ChangeLog（GET changelog），短缓存。
  if (req.method === "GET" && (action === "banner" || action === "changelog")) {
    if (!config) return send(res, 200, action === "banner" ? { banner: null } : { entries: [] });
    try {
      const legal = await import("./_lib/account-legal.js");
      res.setHeader("Cache-Control", "public, max-age=0, s-maxage=60, stale-while-revalidate=300");
      if (action === "banner") return res.status(200).json({ banner: await legal.currentBanner(config, String(req.query?.placement || "")) });
      return res.status(200).json({ entries: await legal.publishedChangelog(config) });
    } catch (error) {
      return send(res, 503, { error: error.message, code: "unavailable" });
    }
  }

  // 同意记录：GET consent 读取；POST consent { items:[{kind,granted}], channel } 记录（协议、隐私政策、境外处理、产品更新邮件）。
  // 自助注销：POST delete-otp 向自己的邮箱发验证码；POST delete-account { token } 验证后删除账号。
  if ((action === "consent" && (req.method === "GET" || req.method === "POST")) || (["delete-otp", "delete-account"].includes(action) && req.method === "POST")) {
    if (!config) return send(res, 404, { error: "登录未开启", code: "auth_disabled" });
    if (req.method === "POST" && !sameOrigin(req)) return send(res, 403, { error: "来源不允许", code: "forbidden" });
    try {
      const session = await resolveSession(req.headers?.cookie, { config, secure, clearOnFailure: false });
      if (!session.user) return send(res, req.method === "GET" ? 200 : 401, req.method === "GET" ? { loggedIn: false } : { error: "请先登录", code: "login_required" }, session.setCookies);
      if (!session.accessToken) return send(res, 503, { error: "服务暂时不可用，请稍后再试", code: "auth_unavailable" }, session.setCookies);
      const legal = await import("./_lib/account-legal.js");
      if (action === "consent" && req.method === "GET") return send(res, 200, { loggedIn: true, ...(await legal.readConsents(config, session.accessToken)) }, session.setCookies);
      if (action === "consent") {
        const result = await legal.saveConsents(config, session.accessToken, session.user, readJson(req.body));
        return send(res, result?.ok ? 200 : 400, result?.ok ? result : { ...result, error: result?.reason === "required" ? "需要同意用户协议、隐私政策与境外处理，才能继续使用" : "提交内容不正确" }, session.setCookies);
      }
      const email = cleanEmail(session.user.email);
      if (!email) return send(res, 400, { error: "账号没有可用的邮箱", code: "email_address_invalid" }, session.setCookies);
      if (action === "delete-otp") {
        await sendOtp(config, email);
        return send(res, 200, { ok: true, email }, session.setCookies);
      }
      const token = cleanToken(readJson(req.body).token);
      if (!token) return send(res, 400, { error: "请输入邮件里的完整验证码", code: "validation_failed" }, session.setCookies);
      const fresh = await verifyOtp(config, email, token);
      const result = await legal.deleteAccount(config, fresh.accessToken, session.user);
      if (!result?.ok) return send(res, 409, { error: result?.reason === "admin" ? "管理员账号不能在这里注销" : "注销失败，请稍后再试", code: result?.reason || "delete_failed" }, session.setCookies);
      console.log(`short-emotion account deleted ${session.user.id}`);
      return send(res, 200, { ok: true }, clearSessionCookies({ secure }));
    } catch (error) {
      return send(res, error.statusCode || 503, { error: error.message, code: error.code || "auth_unavailable", ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}) });
    }
  }

  // MCP Key：GET mcp-keys 列表；POST mcp-otp 向自己的邮箱发验证码；POST mcp-key-create { token?, name } 生成（10 分钟内要验证过邮箱）；
  // POST mcp-key-revoke { id } 撤销。规则在数据库里（20261204090000_mcp_keys.sql）。
  // 登录授权的同意页面：POST mcp-oauth-check { request } 检查请求；POST mcp-oauth-approve { request, token?, deny? } 同意或拒绝，返回要跳转的网址。
  if (["mcp-oauth-check", "mcp-oauth-approve"].includes(action) && req.method === "POST") {
    if (!config) return send(res, 404, { error: "登录未开启", code: "auth_disabled" });
    if (!sameOrigin(req)) return send(res, 403, { error: "来源不允许", code: "forbidden" });
    try {
      const session = await resolveSession(req.headers?.cookie, { config, secure, clearOnFailure: false });
      if (!session.user) return send(res, 401, { error: "请先登录", code: "login_required" }, session.setCookies);
      if (!session.accessToken) return send(res, 503, { error: "登录服务暂时不可用，请稍后再试", code: "auth_unavailable" }, session.setCookies);
      const oauth = await import("./_lib/mcp/oauth.js");
      const body = readJson(req.body), origin = oauth.originOf(req);
      const request = oauth.checkRequest(body.request || {}, origin);
      if (action === "mcp-oauth-check") return send(res, 200, { client: request.name, host: request.host, local: request.local, email: session.user.email }, session.setCookies);
      if (body.deny === true) return send(res, 200, { redirect: oauth.redirectTo(request, origin, { error: "access_denied" }) }, session.setCookies);
      let { accessToken, setCookies } = session;
      if (body.token != null) {
        const token = cleanToken(body.token), email = cleanEmail(session.user.email);
        if (!token || !email) return send(res, 400, { error: "请输入邮件里的完整验证码", code: "validation_failed" }, setCookies);
        const fresh = await verifyOtp(config, email, token);
        accessToken = fresh.accessToken;
        setCookies = sessionCookies(fresh, { secure });
      }
      try {
        const code = await oauth.approve(config, accessToken, request);
        return send(res, 200, { redirect: oauth.redirectTo(request, origin, { code }) }, setCookies);
      } catch (error) {
        return send(res, error.statusCode || 503, { error: error.message, code: error.code || "mcp_unavailable" }, setCookies);
      }
    } catch (error) {
      return send(res, error.statusCode || 503, { error: error.message, code: error.oauth || error.code || "mcp_unavailable" });
    }
  }

  if ((action === "mcp-keys" && req.method === "GET") || (["mcp-otp", "mcp-key-create", "mcp-key-revoke"].includes(action) && req.method === "POST")) {
    if (!config) return send(res, 404, { error: "登录未开启", code: "auth_disabled" });
    if (req.method === "POST" && !sameOrigin(req)) return send(res, 403, { error: "来源不允许", code: "forbidden" });
    try {
      const session = await resolveSession(req.headers?.cookie, { config, secure, clearOnFailure: false });
      if (!session.user) return send(res, 401, { error: "请先登录", code: "login_required" }, session.setCookies);
      if (!session.accessToken) return send(res, 503, { error: "MCP 服务暂时不可用，请稍后再试", code: "mcp_unavailable" }, session.setCookies);
      const keys = await import("./_lib/mcp/keys.js");
      if (action === "mcp-keys") return send(res, 200, { keys: await keys.listKeys(config, session.accessToken) }, session.setCookies);
      if (action === "mcp-otp") {
        const email = cleanEmail(session.user.email);
        if (!email) return send(res, 400, { error: "账号没有可用的邮箱", code: "email_address_invalid" }, session.setCookies);
        await sendOtp(config, email);
        return send(res, 200, { ok: true, email }, session.setCookies);
      }
      if (action === "mcp-key-revoke") {
        const result = await keys.revokeKey(config, session.accessToken, readJson(req.body).id);
        return send(res, result.ok ? 200 : 404, result.ok ? result : { error: "找不到这把 Key", code: "not_found" }, session.setCookies);
      }
      const body = readJson(req.body);
      let accessToken = session.accessToken;
      let setCookies = session.setCookies;
      if (body.token != null) {
        const token = cleanToken(body.token);
        const email = cleanEmail(session.user.email);
        if (!token || !email) return send(res, 400, { error: "请输入邮件里的完整验证码", code: "validation_failed" }, session.setCookies);
        const fresh = await verifyOtp(config, email, token);
        accessToken = fresh.accessToken;
        setCookies = sessionCookies(fresh, { secure });
      }
      const result = await keys.createKey(config, accessToken, body.name);
      if (result.ok) {
        console.log(`short-emotion mcp key created ${session.user.id} ${result.prefix}`);
        return send(res, 200, result, setCookies);
      }
      if (result.reason === "limit") return send(res, 409, { error: `最多只能有 ${result.limit} 把 Key，请先撤销不用的`, code: "key_limit" }, setCookies);
      return send(res, 403, { error: "请先验证邮箱", code: "reverify_required" }, setCookies);
    } catch (error) {
      send(res, error.statusCode || 503, { error: error.message, code: error.code || "mcp_unavailable", ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}) });
    }
    return;
  }

  if (req.method !== "POST" || !["otp", "verify", "session", "logout"].includes(action)) {
    res.setHeader("Allow", "GET, POST");
    send(res, 404, { error: "接口不存在" });
    return;
  }
  if (!sameOrigin(req)) return send(res, 403, { error: "来源不允许", code: "forbidden" });
  if (!config) return send(res, 404, { error: "登录未开启", code: "auth_disabled" });

  // 邮箱验证码：发送
  if (action === "otp") {
    const email = cleanEmail(readJson(req.body).email);
    if (!email) return send(res, 400, { error: "邮箱格式不正确，请检查后再试", code: "email_address_invalid" });
    // 记一笔耗时（不记邮箱），排查「发送超时」时看是不是 Supabase 慢（2026-12-15）
    const started = Date.now();
    try {
      send(res, 200, await sendOtp(config, email));
      console.log(`short-emotion otp ok ${Date.now() - started}ms`);
    } catch (error) {
      console.error(`short-emotion otp fail ${error.code || "auth_unavailable"} ${Date.now() - started}ms`);
      send(res, error.statusCode || 503, { error: error.message, code: error.code || "auth_unavailable", ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}) });
    }
    return;
  }

  // 邮箱验证码：验证，成功后写入登录 cookie
  if (action === "verify") {
    const body = readJson(req.body);
    const email = cleanEmail(body.email);
    const token = cleanToken(body.token);
    if (!email || !token) return send(res, 400, { error: "请输入邮件里的完整验证码", code: "validation_failed" });
    try {
      const session = await verifyOtp(config, email, token);
      console.log(`short-emotion login ${session.user.id}`);
      send(res, 200, { user: { email: session.user.email } }, sessionCookies(session, { secure }));
    } catch (error) {
      send(res, error.statusCode || 503, { error: error.message, code: error.code || "auth_unavailable" });
    }
    return;
  }

  if (action === "session") {
    const { access_token: accessToken, refresh_token: refreshToken } = readJson(req.body);
    if (typeof accessToken !== "string" || typeof refreshToken !== "string" || !accessToken || !refreshToken) {
      return send(res, 400, { error: "缺少登录凭证", code: "bad_request" });
    }
    try {
      const user = await fetchUser(accessToken, config);
      if (!user) return send(res, 401, { error: "登录凭证无效，请重新获取验证码", code: "login_required" });
      console.log(`short-emotion login ${user.id}`);
      send(res, 200, { user: { email: user.email } }, sessionCookies({ accessToken, refreshToken }, { secure }));
    } catch (error) {
      send(res, 503, { error: error.message, code: "auth_unavailable" });
    }
    return;
  }

  // logout：尽量让 Supabase 注销这台设备的 refresh token（失败也照样清 cookie）。
  const accessToken = parseCookies(req.headers?.cookie)[ACCESS_COOKIE];
  if (accessToken) {
    try {
      await fetch(`${config.url}/auth/v1/logout?scope=local`, {
        method: "POST",
        headers: { apikey: config.key, Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(5_000)
      });
    } catch {}
  }
  send(res, 200, { ok: true }, clearSessionCookies({ secure }));
}

export default withUsage("auth", handler);
