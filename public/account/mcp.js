// 个人中心 › MCP 接入（/account/mcp）：我的 Key 列表、撤销（底部确认框）；生成在 /account/mcp/new。
import { $, toast, askChoice } from "/account/common.js?v=13";
import { mcpApi, MAX_KEYS } from "/account/mcp-api.js?v=3";

const dateLabel = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

function renderKeys(keys) {
  const list = $("#keys");
  list.textContent = "";
  if (!keys.length) {
    const empty = document.createElement("li");
    empty.className = "mcp-empty";
    empty.textContent = "还没有 Key 或连接。生成 Key，或在 ChatGPT、Claude 里添加连接器后，即可在 AI 工具里使用 Market Emotion。";
    list.append(empty);
  }
  for (const key of keys) {
    const item = document.createElement("li");
    item.innerHTML = '<span class="mcp-key-meta"><b></b><code></code><small></small></span><button class="mcp-revoke" type="button">撤销</button>';
    item.querySelector("b").textContent = key.name;
    item.querySelector("code").textContent = key.oauth ? "登录授权" : `${key.prefix}…`;
    item.querySelector("small").textContent = `创建于 ${dateLabel(key.createdAt)} · ${key.lastUsedAt ? `最近使用 ${dateLabel(key.lastUsedAt)}` : "尚未使用"}`;
    item.querySelector("button").addEventListener("click", () => revoke(key));
    list.append(item);
  }
  const own = keys.filter((key) => !key.oauth).length; // 登录授权的连接不占 3 把名额
  $("#new-key").hidden = own >= MAX_KEYS;
  $("#key-limit").hidden = own < MAX_KEYS;
}

async function loadKeys() {
  try { renderKeys((await mcpApi("mcp-keys")).keys || []); }
  catch (error) {
    $("#keys").innerHTML = '<li class="mcp-empty"></li>';
    $("#keys .mcp-empty").textContent = error.message;
  }
}

async function revoke(key) {
  const choice = await askChoice({ title: key.oauth ? `撤销「${key.name}」的连接？它会立即无法使用你的账号。` : `撤销「${key.name}」？使用这把 Key 的 Agent 会立即无法连接。`, actions: [
    { label: "撤销", value: "revoke", primary: true }, { label: "取消", value: null }
  ] });
  if (choice !== "revoke") return;
  try {
    await mcpApi("mcp-key-revoke", { method: "POST", body: { id: key.id } });
    toast("已撤销");
    loadKeys();
  } catch (error) { toast(error.message, true); }
}

loadKeys();
