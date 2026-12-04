// MCP 接入页共用：调用 /api/auth 的 MCP 接口（保留错误代码与等待秒数）
import { goLogin } from "/account/common.js?v=11";

export const ENDPOINT = location.hostname === "exp.lfjmwl.com" ? "https://exp.lfjmwl.com/mcp" : "https://www.lfjmwl.com/mcp";
export const SITE = new URL(ENDPOINT).origin;
export const SERVER = "market-emotion";
export const MAX_KEYS = 3;

export async function mcpApi(action, { method = "GET", body } = {}) {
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

/** 生成后给用户复制的内容：贴给 Agent 的一段话，以及各客户端的手动设置。 */
export function connectionTexts(key) {
  const header = `Bearer ${key}`;
  return {
    key,
    agent: [
      "请为我接入 Market Emotion（A 股短线情绪与市场分析）：",
      `1. 阅读并按照这份 Skill 操作：${SITE}/ai/market-emotion/SKILL.md`,
      `2. 按 Skill 里的步骤设置名为 ${SERVER} 的 MCP 服务，地址 ${ENDPOINT}，我的 Key 是：${key}`,
      "3. 设置完成后调用 get_account 确认连上，并告诉我剩余积分。",
      "请把 Key 只保存在 MCP 设置或环境变量里，不要写进 Skill 文件，也不要在回复中显示完整 Key。"
    ].join("\n"),
    claude: `claude mcp add --transport http ${SERVER} ${ENDPOINT} --header "Authorization: ${header}"`,
    codex: `[mcp_servers.${SERVER}]\nurl = "${ENDPOINT}"\nhttp_headers = { Authorization = "${header}" }`,
    json: JSON.stringify({ mcpServers: { [SERVER]: { type: "http", url: ENDPOINT, headers: { Authorization: header } } } }, null, 2),
    cursor: `cursor://anysphere.cursor-deeplink/mcp/install?name=${SERVER}&config=${btoa(JSON.stringify({ url: ENDPOINT, headers: { Authorization: header } }))}`,
    vscode: `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: SERVER, type: "http", url: ENDPOINT, headers: { Authorization: header } }))}`
  };
}
