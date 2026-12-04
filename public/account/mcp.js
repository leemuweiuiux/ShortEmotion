// 个人中心 › MCP 接入（/account/mcp）
// 列出自己的 MCP Key、撤销；生成前要先向自己的邮箱发验证码并填入（10 分钟内验证过邮箱才能生成），
// 生成后完整 Key 只显示这一次，并给出各客户端的接入命令 / 配置。
import { $, toast, goLogin, askChoice } from "/account/common.js?v=11";

const ENDPOINT = location.hostname === "exp.lfjmwl.com" ? "https://exp.lfjmwl.com/mcp" : "https://www.lfjmwl.com/mcp";
const SERVER = "market-emotion";
const MAX_KEYS = 3;

async function api(action, { method = "GET", body } = {}) {
  const response = await fetch(`/api/auth?action=${action}`, {
    method,
    credentials: "same-origin",
    headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const payload = await response.json().catch(() => ({}));
  if (payload.code === "login_required") goLogin();
  if (!response.ok) throw Object.assign(new Error(payload.error || "暂时无法完成，请稍后再试。"), { code: payload.code, retryAfter: payload.retryAfter });
  return payload;
}

const dateLabel = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

// ── Key 列表 ──
let keyCount = 0;
function renderKeys(keys) {
  const list = $("#keys");
  list.textContent = "";
  keyCount = keys.length;
  if (!keys.length) {
    const empty = document.createElement("li");
    empty.className = "mcp-empty";
    empty.textContent = "还没有 Key。";
    list.append(empty);
  }
  for (const key of keys) {
    const item = document.createElement("li");
    item.innerHTML = '<span class="mcp-key-meta"><b></b><code></code><small></small></span><button class="mcp-revoke" type="button">撤销</button>';
    item.querySelector("b").textContent = key.name;
    item.querySelector("code").textContent = `${key.prefix}…`;
    item.querySelector("small").textContent = `创建于 ${dateLabel(key.createdAt)} · ${key.lastUsedAt ? `最近使用 ${dateLabel(key.lastUsedAt)}` : "尚未使用"}`;
    item.querySelector("button").addEventListener("click", () => revoke(key));
    list.append(item);
  }
  $("#new-key").hidden = keys.length >= MAX_KEYS || !$("#create").hidden;
  if (keys.length >= MAX_KEYS) $("#keys-title").textContent = `我的 Key（已达 ${MAX_KEYS} 把上限）`;
  else $("#keys-title").textContent = "我的 Key";
}

async function loadKeys() {
  try { renderKeys((await api("mcp-keys")).keys || []); }
  catch (error) {
    $("#keys").innerHTML = '<li class="mcp-empty"></li>';
    $("#keys .mcp-empty").textContent = error.message;
  }
}

async function revoke(key) {
  const choice = await askChoice({ title: `撤销「${key.name}」？使用这把 Key 的客户端会立即无法连接。`, actions: [
    { label: "撤销", value: "revoke", primary: true }, { label: "取消", value: null }
  ] });
  if (choice !== "revoke") return;
  try {
    await api("mcp-key-revoke", { method: "POST", body: { id: key.id } });
    toast("已撤销");
    loadKeys();
  } catch (error) { toast(error.message, true); }
}

// ── 生成：发验证码 → 填验证码 → 生成 ──
let email = "";
let resendTimer = null;
function showError(message) {
  $("#create-error").textContent = message || "";
  $("#create-error").hidden = !message;
}

function openCreate() {
  $("#create").hidden = false;
  $("#new-key").hidden = true;
  showError("");
  $("#verify-hint").textContent = "为确认是你本人操作，生成前需要验证一次邮箱。";
  $("#key-name").focus();
}

function closeCreate() {
  $("#create").hidden = true;
  $("#create-form").reset();
  $("#code-field").hidden = true;
  $("#create-submit").disabled = true;
  showError("");
  renderKeysButton();
}
const renderKeysButton = () => { $("#new-key").hidden = keyCount >= MAX_KEYS; };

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

async function sendCode() {
  const button = $("#send-code");
  button.disabled = true;
  showError("");
  try {
    const result = await api("mcp-otp", { method: "POST", body: {} });
    email = result.email || email;
    $("#verify-hint").textContent = `验证码已发送到 ${email}，如未收到请检查垃圾邮件。`;
    $("#code-field").hidden = false;
    $("#create-submit").disabled = false;
    $("#code").focus();
    countdown(60);
  } catch (error) {
    button.disabled = false;
    if (error.retryAfter) { countdown(error.retryAfter); $("#code-field").hidden = false; $("#create-submit").disabled = false; }
    showError(error.retryAfter ? `同一邮箱 60 秒内只能发送一次，请 ${error.retryAfter} 秒后再试；刚才的验证码仍然有效。` : error.message);
  }
}

function configs(key) {
  const header = `Bearer ${key}`;
  return {
    key,
    claude: `claude mcp add --transport http ${SERVER} ${ENDPOINT} --header "Authorization: ${header}"`,
    codex: `[mcp_servers.${SERVER}]\nurl = "${ENDPOINT}"\nhttp_headers = { Authorization = "${header}" }`,
    json: JSON.stringify({ mcpServers: { [SERVER]: { type: "http", url: ENDPOINT, headers: { Authorization: header } } } }, null, 2),
    cursor: `cursor://anysphere.cursor-deeplink/mcp/install?name=${SERVER}&config=${btoa(JSON.stringify({ url: ENDPOINT, headers: { Authorization: header } }))}`,
    vscode: `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: SERVER, type: "http", url: ENDPOINT, headers: { Authorization: header } }))}`
  };
}

let current = null;
function showCreated(key) {
  current = configs(key);
  $("#created-key").textContent = key;
  $("#cfg-claude").textContent = current.claude;
  $("#cfg-codex").textContent = current.codex;
  $("#cfg-json").textContent = current.json;
  $("#install-cursor").href = current.cursor;
  $("#install-vscode").href = current.vscode;
  $("#created").hidden = false;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function submit(event) {
  event.preventDefault();
  const token = $("#code").value.replace(/\D/g, "");
  if (token.length < 6) return showError("请输入邮件里的完整验证码。");
  const button = $("#create-submit");
  button.disabled = true;
  showError("");
  try {
    const result = await api("mcp-key-create", { method: "POST", body: { token, name: $("#key-name").value } });
    closeCreate();
    showCreated(result.key);
    loadKeys();
  } catch (error) {
    button.disabled = false;
    showError(/expired|invalid|otp/i.test(`${error.code} ${error.message}`) ? "验证码不正确或已过期，请检查或重新发送。" : error.message);
  }
}

document.addEventListener("click", async (event) => {
  const kind = event.target.closest("[data-copy]")?.dataset.copy;
  if (!kind || !current) return;
  try { await navigator.clipboard.writeText(current[kind]); toast("已复制"); }
  catch { toast("复制失败，请长按手动复制", true); }
});

$("#new-key").addEventListener("click", openCreate);
$("#create-cancel").addEventListener("click", closeCreate);
$("#send-code").addEventListener("click", sendCode);
$("#create-form").addEventListener("submit", submit);
$("#created-done").addEventListener("click", () => {
  $("#created").hidden = true;
  current = null;
  $("#created-key").textContent = "";
  ["#cfg-claude", "#cfg-codex", "#cfg-json"].forEach((id) => { $(id).textContent = ""; });
});
window.addEventListener("beforeunload", (event) => { if (current) event.preventDefault(); });

loadKeys();
