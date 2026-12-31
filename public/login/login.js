// 登录页 /login：邮箱 → 验证码，同一页完成。
// 1. POST /api/auth?action=otp：由我们的服务器向 Supabase 申请验证码（未注册的邮箱自动注册）；
// 2. 填入验证码后 POST /api/auth?action=verify：服务器验证并写入 HttpOnly cookie（90 天），再跳回原本要看的页面。
// 浏览器只连本站：大陆手机网络、微信内置浏览器直连 supabase.co 时常失败（只显示「网络连接失败」）。
// 邀请码（选填）：从邀请链接来的会自动填好（链接 ?invite= 或介绍页记下的 localStorage「se_invite」）；
//   按「发送验证码」时先检查能不能用；登录完成后才上报（POST /api/auth?action=invite-redeem），失败只提示、不影响登录。
import { initLanguage, setText } from "/shared/lang.js?v=20";
import { requestJson, verifyLogin } from "./request.js?v=1";

const $ = (selector) => document.querySelector(selector);
initLanguage();

function safeNext(value) {
  const next = String(value || "");
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || /^\/(?:login|api)(?:\/|\?|$)/.test(next)) return "/home";
  return next;
}
const NEXT = safeNext(new URLSearchParams(location.search).get("next"));
const RESEND_SECONDS = 60;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const emailForm = $("#email-form");
const codeForm = $("#code-form");
const emailInput = $("#email");
const codeInput = $("#code");
const sendButton = $("#send");
const verifyButton = $("#verify");
const resendButton = $("#resend");
const inviteInput = $("#invite");
const inviteNote = $("#invite-note");
let email = "";
let invite = "";
let verifying = false;

// ── 邀请码 ──
const INVITE_KEY = "se_invite";
const INVITE_PATTERN = /^SE[A-HJKMNP-Z2-9]{6}$/;
const INVITE_DAYS = 7;
const cleanInvite = (value) => String(value || "").replace(/\s+/g, "").toUpperCase();

function storedInvite() {
  try {
    const saved = JSON.parse(localStorage.getItem(INVITE_KEY) || "null");
    if (saved && INVITE_PATTERN.test(saved.code) && Date.now() - saved.at < INVITE_DAYS * 86_400_000) return saved.code;
  } catch {}
  return "";
}
function forgetInvite() {
  try { localStorage.removeItem(INVITE_KEY); } catch {}
}

async function checkInvite(code) {
  return requestJson(`/api/auth?action=invite-check&code=${encodeURIComponent(code)}`, { headers: { Accept: "application/json" } }, 6000);
}

/** 邀请码下方的说明：「沉静松柏 邀请你加入……」或不能用的原因。邀请人显示昵称（系统分配），跟随简繁设置。 */
function renderInviteNote(result) {
  inviteNote.textContent = "";
  inviteNote.hidden = !result;
  if (result && !result.valid) inviteInput.setAttribute("aria-invalid", "true");
  else inviteInput.removeAttribute("aria-invalid");
  if (!result) return;
  inviteNote.classList.toggle("bad", !result.valid);
  if (!result.valid) return setText(inviteNote, result.message || "邀请码无效，请检查后再试");
  const who = document.createElement("b");
  if (result.name) setText(who, result.name);
  else setText(who, "好友");
  const parts = [who, document.createElement("span"), document.createElement("em"), document.createElement("span")];
  setText(parts[1], " 邀请你加入：注册并完成第一次签到，双方各得 ");
  parts[2].textContent = "50";
  setText(parts[3], " 积分");
  inviteNote.append(...parts);
}

async function refreshInviteNote() {
  const code = cleanInvite(inviteInput.value);
  if (!code) return renderInviteNote(null);
  if (!INVITE_PATTERN.test(code)) return renderInviteNote({ valid: false, message: "邀请码是 SE 开头加 6 位，请检查后再试" });
  const result = await checkInvite(code).catch(() => null);
  if (!sending && cleanInvite(inviteInput.value) === code) renderInviteNote(result);
}

const fromLink = cleanInvite(new URLSearchParams(location.search).get("invite"));
inviteInput.value = INVITE_PATTERN.test(fromLink) ? fromLink : storedInvite();
if (inviteInput.value) refreshInviteNote(); // 从邀请链接带进来的码：打开时显示一次「谁邀请你」
// 一般输入框（2026-10-23）：打字时不改写、不检查、不连网，只清掉上次的提示；按「发送验证码」时才检查
inviteInput.addEventListener("input", () => { if (!inviteNote.hidden) renderInviteNote(null); });

// 从领取积分页来（next=/redeem?code=…）：显示「登录后领取 N 积分 · 活动名称」，读不到就不显示
(async () => {
  let code = "";
  try { code = new URL(NEXT, location.origin).pathname === "/redeem" ? new URL(NEXT, location.origin).searchParams.get("code") || "" : ""; } catch {}
  if (!/^[A-Za-z0-9-]{6,40}$/.test(code)) return;
  try {
    const gift = await requestJson(`/api/auth?action=redemption-preview&code=${encodeURIComponent(code)}`, { headers: { Accept: "application/json" } }, 6000);
    if (!gift?.ok || gift.status !== "active") return;
    const note = $("#gift-note");
    note.textContent = "";
    const lead = document.createElement("span");
    const amount = document.createElement("em");
    const tail = document.createElement("span");
    const name = document.createElement("small");
    setText(lead, "登录后领取");
    amount.textContent = String(gift.amount);
    setText(tail, "积分");
    setText(name, `· ${gift.name}`);
    note.append(lead, amount, tail, name);
    note.hidden = false;
  } catch {}
})();

for (const input of [emailInput, inviteInput, codeInput]) {
  input?.addEventListener("input", () => {
    if (input.getAttribute("aria-describedby") === "login-error") showError("");
  });
}

function showError(message, field) {
  for (const input of [emailInput, inviteInput, codeInput]) {
    if (input?.getAttribute("aria-describedby") !== "login-error") continue;
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
  }
  if (field && message) {
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", "login-error");
  }
  const element = $("#login-error");
  if (!message) {
    element.hidden = true;
    return;
  }
  setText(element, message);
  element.hidden = false;
}

function busy(button, text, label) {
  button.disabled = Boolean(text);
  setText(button, text || label);
}

/** 调用本站的登录接口（otp / verify）；失败时带上状态码与错误代码，交给 friendly() 翻成提示。 */
async function authPost(action, body) {
  // otp / verify 自己检查登录配置，避免每步都串行等待一次 config。
  return requestJson(`/api/auth?action=${action}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body)
  });
}

function friendly(error, step) {
  const code = String(error.code || "");
  if (code === "session_missing") return "登录状态未保存，请允许本站 Cookie，或用系统浏览器打开后重新登录。";
  if (code === "request_timeout") return step === "send" ? "请求超时，请先检查邮箱是否收到验证码，再手动重试。" : "登录结果暂未确认，请稍后手动重试；如果验证码已使用，请重新获取。";
  if (step === "send" && error.retryAfter > 0) return `同一个邮箱 60 秒内只能发送一次，请 ${error.retryAfter} 秒后再试；刚才的验证码仍然有效。`;
  if (step === "send" && code === "over_email_send_rate_limit") return "现在申请验证码的人比较多，请过几分钟再试。";
  if (error.status === 429 || /rate_limit/.test(code)) return step === "send" ? "发送太频繁了，请稍等一分钟再试。" : "尝试次数太多，请稍后再试。";
  if (step === "verify" && code === "validation_failed") return "请输入邮件里的完整验证码。";
  if (code === "email_address_invalid" || code === "validation_failed") return "邮箱格式不正确，请检查后再试。";
  if (code === "auth_disabled" || code === "auth_unavailable") return step === "send" ? "验证码暂时发不出去，请稍后再试。" : "登录服务暂时不可用，请稍后再试。";
  if (code === "signup_disabled") return "暂时不开放新用户注册。";
  if (code === "otp_expired" || /expired|invalid/i.test(error.message)) return "验证码不正确或已过期，请检查或重新发送。";
  if (error instanceof TypeError) return "网络连接失败，请检查网络后再试。";
  return step === "send" ? "验证码发送失败，请稍后再试。" : "登录失败，请稍后再试。";
}

// ── 验证码倒数：同一个邮箱 60 秒只能发送一次（Supabase 也这样限制）──
// 记在这台设备（localStorage「se_otp_sent」：邮箱 → 可以再发的时间）；换一个邮箱再回来、或重新整理页面，倒数都接着走。
// 倒数期间按「发送验证码」直接去输入验证码（刚才那封仍然有效），不会再发一次；换别的邮箱不用等。
const SENT_KEY = "se_otp_sent";
const memorySent = {};
let sending = false;

function readSent() {
  try { return { ...memorySent, ...(JSON.parse(localStorage.getItem(SENT_KEY) || "{}") || {}) }; } catch { return { ...memorySent }; }
}

function markSent(address, seconds = RESEND_SECONDS) {
  const now = Date.now();
  const sent = readSent();
  for (const [key, until] of Object.entries(sent)) if (!(Number(until) > now)) delete sent[key];
  sent[address] = now + seconds * 1000;
  memorySent[address] = sent[address];
  try { localStorage.setItem(SENT_KEY, JSON.stringify(sent)); } catch {}
  refreshCountdown();
}

function waitLeft(address) {
  const until = Number(readSent()[address]);
  return until > Date.now() ? Math.ceil((until - Date.now()) / 1000) : 0;
}

const labels = new WeakMap();
function label(button, text) {
  if (labels.get(button) === text) return; // 文字没变就不重写（避免每秒重设简繁对照）
  labels.set(button, text);
  setText(button, text);
}

function refreshCountdown() {
  if (sending) return;
  const typed = emailInput.value.trim().toLowerCase();
  const leftHere = EMAIL_PATTERN.test(typed) ? waitLeft(typed) : 0;
  sendButton.disabled = false;
  label(sendButton, leftHere > 0 ? `已发送，去输入验证码（${leftHere} 秒后可重发）` : "发送验证码");
  const leftSent = email ? waitLeft(email) : 0;
  resendButton.disabled = verifying || leftSent > 0;
  label(resendButton, leftSent > 0 ? `重新发送（${leftSent} 秒）` : "重新发送");
}
setInterval(refreshCountdown, 1000);
emailInput.addEventListener("input", refreshCountdown);

function showCodeForm(clear) {
  setText($("#sent-email"), email);
  emailForm.hidden = true;
  codeForm.hidden = false;
  if (clear) codeInput.value = "";
  codeInput.focus();
  refreshCountdown();
}

// 登录漏斗监控（2026-12-15）：请求在网络上就断了时，服务器一笔记录都没有。
// 网页端把失败类型（超时 / 断网 / 很慢）先存在本机，交给 /shared/usage.js 补报（这次报不上，下次打开任一页再报）。不存邮箱。
function noteIssue(step, kind) {
  if (document.cookie.split(";").some((item) => item.trim() === "se_consent=necessary")) return;
  try {
    const list = JSON.parse(localStorage.getItem("se_login_issues") || "[]").slice(-9);
    list.push({ id: crypto.randomUUID(), action: `client:${step}_${kind}` });
    localStorage.setItem("se_login_issues", JSON.stringify(list));
  } catch {}
  window.seFlushLoginIssues?.();
}
function noteFailure(step, error) {
  if (error?.code === "request_timeout") noteIssue(step, "timeout");
  else if (!error?.status && error?.name === "TypeError") noteIssue(step, "network"); // fetch 连不上
}

async function sendCode() {
  const started = Date.now();
  try {
    await authPost("otp", { email });
  } catch (error) {
    noteFailure("send", error);
    if (error.retryAfter > 0) markSent(email, error.retryAfter); // 被挡下时接着倒数剩下的秒数
    throw error;
  }
  if (Date.now() - started > 8000) noteIssue("send", "slow");
  markSent(email);
  showCodeForm(true);
}

// 一键同意：协议与隐私政策、境外存储（单独同意）在底部弹层里逐条列明，按一次「同意并发送验证码」完成并直接发送。
let agreedEmail = "";
const agreeSheet = $("#agree-sheet");
function openAgreeSheet() {
  agreeSheet.hidden = false;
  $("#agree-yes").focus();
}
function closeAgreeSheet() {
  agreeSheet.hidden = true;
  sendButton.focus();
}
$("#agree-yes").addEventListener("click", () => {
  agreedEmail = email;
  agreeSheet.hidden = true;
  emailForm.requestSubmit();
});
$("#agree-no").addEventListener("click", closeAgreeSheet);
agreeSheet.addEventListener("click", (event) => { if (event.target === agreeSheet) closeAgreeSheet(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !agreeSheet.hidden) closeAgreeSheet(); });

emailForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (sending || verifying || emailForm.hidden) return;
  showError("");
  const address = emailInput.value.trim().toLowerCase();
  if (address !== email) codeInput.value = "";
  email = address;
  if (!EMAIL_PATTERN.test(email)) {
    showError("请输入正确的邮箱地址。", emailInput);
    emailInput.focus();
    return;
  }
  if (agreedEmail !== email) {
    openAgreeSheet();
    return;
  }
  const code = cleanInvite(inviteInput.value);
  inviteInput.value = code;
  if (code && !INVITE_PATTERN.test(code)) {
    showError("邀请码是 SE 开头加 6 位；没有邀请码可以留空。", inviteInput);
    inviteInput.focus();
    return;
  }
  sending = true;
  emailInput.readOnly = inviteInput.readOnly = true;
  sendButton.disabled = true;
  label(sendButton, "发送中…");
  try {
    if (code) {
      let result = null;
      try { result = await checkInvite(code); } catch {} // 检查不了时不挡登录，登录后再上报
      if (result) renderInviteNote(result);
      if (result && !result.valid) {
        showError(`${result.message}。可以清空邀请码后继续登录。`, inviteInput);
        inviteInput.focus();
        return;
      }
    }
    invite = code;
    if (waitLeft(email) > 0) showCodeForm(false); // 60 秒内发过：刚才那封验证码仍然有效
    else await sendCode();
  } catch (error) {
    showError(friendly(error, "send"));
  } finally {
    emailInput.readOnly = inviteInput.readOnly = false;
    sending = false;
    refreshCountdown();
  }
});

resendButton.addEventListener("click", async () => {
  if (sending || verifying || waitLeft(email) > 0) return;
  showError("");
  sending = true;
  resendButton.disabled = verifyButton.disabled = $("#change-email").disabled = true;
  label(resendButton, "发送中…");
  try {
    await sendCode();
  } catch (error) {
    showError(friendly(error, "send"));
  } finally {
    sending = false;
    verifyButton.disabled = $("#change-email").disabled = false;
    refreshCountdown();
  }
});

$("#change-email").addEventListener("click", () => {
  showError("");
  codeForm.hidden = true;
  emailForm.hidden = false;
  emailInput.focus();
  emailInput.select();
});

codeInput.addEventListener("input", () => {
  codeInput.value = codeInput.value.replace(/\D/g, "").slice(0, 10);
});

/** 登录完成后记下这次的同意（协议、隐私政策、境外处理）。失败时其他页面会再请用户确认。 */
async function recordConsent() {
  const items = [{ kind: "terms", granted: true }, { kind: "privacy", granted: true }, { kind: "cross_border", granted: true }]; // 产品更新邮件改在设置里开启，登录不再询问
  try {
    await requestJson("/api/auth?action=consent", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ items, channel: "login" }) }, 6000);
    try { sessionStorage.setItem("se_policy_ok", "1"); } catch {}
  } catch {}
}

/** 登录完成后上报邀请码；显示结果时返回 true（稍后再跳转）。失败不影响登录。 */
async function redeemInvite(code) {
  let payload = null;
  try {
    payload = await requestJson("/api/auth?action=invite-redeem", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ code })
    }, 6000);
  } catch {}
  if (!payload || (!payload.ok && !payload.reason)) return false;
  forgetInvite();
  const done = $("#login-done");
  done.textContent = "";
  if (payload.ok) {
    const lead = document.createElement("span");
    const who = document.createElement("b");
    const rest = document.createElement("span");
    setText(lead, "已接受 ");
    if (payload.name) setText(who, payload.name);
    else setText(who, "好友");
    setText(rest, ` 的邀请：完成第一次签到，你们各得 ${payload.reward || 50} 积分。`);
    done.append(lead, who, rest);
  } else {
    setText(done, `邀请码未生效：${payload.message || "邀请码无效"}。`);
  }
  done.hidden = false;
  return true;
}

codeForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (sending || verifying || codeForm.hidden) return;
  showError("");
  const token = codeInput.value.replace(/\D/g, "");
  if (token.length < 6) {
    showError("请输入邮件里的完整验证码。", codeInput);
    codeInput.focus();
    return;
  }
  busy(verifyButton, "登录中…", "登录");
  verifying = true;
  resendButton.disabled = true;
  $("#change-email").disabled = true;
  try {
    await verifyLogin(
      () => authPost("verify", { email, token }),
      () => requestJson("/api/auth?action=me", { credentials: "same-origin", cache: "no-store" }, 6000),
      email
    );
    await recordConsent();
    if (invite && await redeemInvite(invite)) {
      setTimeout(() => location.replace(NEXT), 2600); // 留一点时间看邀请结果
      return;
    }
    location.replace(NEXT);
  } catch (error) {
    noteFailure("verify", error);
    showError(friendly(error, "verify"), error.code === "otp_expired" ? codeInput : null);
    busy(verifyButton, "", "登录");
    verifying = false;
    $("#change-email").disabled = false;
    refreshCountdown();
  }
});

refreshCountdown(); // 重新整理后：浏览器自动填回邮箱时，倒数接着显示
emailInput.focus();
