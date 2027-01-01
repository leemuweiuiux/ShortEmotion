// 登录授权的同意页面（/oauth/authorize）：ChatGPT、Claude 等客户端把用户带到这里，登录并同意后带着授权码返回。
// 连接请求由服务器检查；10 分钟内没验证过邮箱时，先发验证码再同意（与生成 Key 相同）。
import { $ } from "/account/common.js?v=13";
import { mcpApi } from "/account/mcp-api.js?v=3";

const request = Object.fromEntries(new URLSearchParams(location.search));
let resendTimer = null;

function showError(message) {
  $("#connect-error").textContent = message || "";
  $("#connect-error").hidden = !message;
}
function busy(on) { $("#approve").disabled = on; $("#deny").disabled = on; }

function countdown(seconds) {
  const button = $("#send-code");
  clearInterval(resendTimer);
  let left = seconds;
  const tick = () => {
    button.disabled = left > 0;
    button.textContent = left > 0 ? `重新发送（${left} 秒）` : "重新发送";
    if (left-- <= 0) clearInterval(resendTimer);
  };
  tick();
  resendTimer = setInterval(tick, 1000);
}
function readyForCode() {
  $("#code-field").hidden = false;
  $("#approve").disabled = false;
  $("#code").focus();
}

async function sendCode() {
  $("#send-code").disabled = true;
  showError("");
  try {
    const result = await mcpApi("mcp-otp", { method: "POST", body: {} });
    $("#verify-hint").textContent = `验证码已发送到 ${result.email}，如未收到请检查垃圾邮件。`;
    readyForCode();
    countdown(60);
  } catch (error) {
    $("#send-code").disabled = false;
    if (error.retryAfter) {
      countdown(error.retryAfter);
      readyForCode();
      return showError(`同一邮箱 60 秒内只能发送一次，请 ${error.retryAfter} 秒后再试；刚才的验证码仍然有效。`);
    }
    showError(error.message);
  }
}

async function finish(extra) {
  busy(true);
  showError("");
  try {
    location.replace((await mcpApi("mcp-oauth-approve", { method: "POST", body: { request, ...extra } })).redirect);
  } catch (error) {
    busy(false);
    if (error.code === "reverify_required") {
      $("#verify").hidden = false;
      $("#approve").disabled = true;
      return $("#send-code").focus();
    }
    showError(/expired|otp/i.test(`${error.code} ${error.message}`) ? "验证码不正确或已过期，请检查或重新发送。" : error.message);
  }
}

$("#send-code").addEventListener("click", sendCode);
$("#deny").addEventListener("click", () => finish({ deny: true }));
$("#connect-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if ($("#verify").hidden) return finish({});
  const token = $("#code").value.replace(/\D/g, "");
  if (token.length < 6) { showError("请输入邮件里的完整验证码。"); return $("#code").focus(); }
  finish({ token });
});

mcpApi("mcp-oauth-check", { method: "POST", body: { request } }).then((info) => {
  $("#connect-title").textContent = `允许「${info.client}」连接你的账号？`;
  $("#connect-email").textContent = info.email;
  $("#connect-host").textContent = info.host;
  $("#connect-local").hidden = !info.local;
  $("#connect").hidden = false;
}).catch((error) => {
  $("#connect-title").textContent = "无法连接";
  showError(error.message);
});
