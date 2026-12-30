// 个人中心 › MCP 接入 › 生成 Key（/account/mcp/new）
// 第一步：名称 + 向自己的邮箱发验证码并填入（10 分钟内验证过邮箱才能生成）；
// 第二步：完整 Key 只显示这一次——主推「复制给我的 Agent」，手动设置收起在下面。按「完成」回到列表。
import { $, toast, askChoice } from "/account/common.js?v=11";
import { mcpApi, connectionTexts, MAX_KEYS } from "/account/mcp-api.js?v=2";

let texts = null;
let copied = false;
let resendTimer = null;

function showError(message) {
  $("#create-error").textContent = message || "";
  $("#create-error").hidden = !message;
}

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
  $("#create-submit").disabled = false;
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

function showDone(key) {
  texts = connectionTexts(key);
  $("#created-key").textContent = key;
  $("#cfg-claude").textContent = texts.claude;
  $("#cfg-codex").textContent = texts.codex;
  $("#cfg-json").textContent = texts.json;
  $("#install-cursor").href = texts.cursor;
  $("#install-vscode").href = texts.vscode;
  $("#step-verify").hidden = true;
  $("#step-done").hidden = false;
  $("#back").href = "/account/mcp";
  window.scrollTo({ top: 0 });
}

async function submit(event) {
  event.preventDefault();
  const token = $("#code").value.replace(/\D/g, "");
  if (token.length < 6) return showError("请输入邮件里的完整验证码。");
  $("#create-submit").disabled = true;
  showError("");
  try {
    const result = await mcpApi("mcp-key-create", { method: "POST", body: { token, name: $("#key-name").value } });
    showDone(result.key);
  } catch (error) {
    $("#create-submit").disabled = false;
    showError(/expired|invalid|otp/i.test(`${error.code} ${error.message}`) ? "验证码不正确或已过期，请检查或重新发送。" : error.message);
  }
}

document.addEventListener("click", async (event) => {
  const kind = event.target.closest("[data-copy]")?.dataset.copy;
  if (!kind || !texts) return;
  try {
    await navigator.clipboard.writeText(texts[kind]);
    copied = true;
    toast(kind === "agent" ? "已复制，贴给你的 Agent 即可" : "已复制");
  } catch { toast("复制失败，请展开「手动设置」长按复制", true); }
});

// 生成后还没复制就离开：提醒一次（完整 Key 不会再显示）
async function confirmLeave(event) {
  if (!texts || copied) return;
  event.preventDefault();
  const choice = await askChoice({ title: "还没有复制 Key，离开后将无法再查看。", actions: [
    { label: "复制给我的 Agent", value: "copy", primary: true }, { label: "仍然离开", value: "leave" }
  ] });
  if (choice === "copy") return document.querySelector('[data-copy="agent"]').click();
  if (choice === "leave") { copied = true; location.href = "/account/mcp"; }
}
$("#done").addEventListener("click", confirmLeave);
$("#back").addEventListener("click", confirmLeave);
window.addEventListener("beforeunload", (event) => { if (texts && !copied) event.preventDefault(); });

$("#send-code").addEventListener("click", sendCode);
$("#create-form").addEventListener("submit", submit);

// 已有 3 把：直接回列表
mcpApi("mcp-keys").then(({ keys }) => { if ((keys || []).filter((key) => !key.oauth).length >= MAX_KEYS) location.replace("/account/mcp"); }).catch(() => {});
