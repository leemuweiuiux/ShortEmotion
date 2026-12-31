// Market Emotion MCP Key（见 supabase/migrations/20261204090000_mcp_keys.sql）
//   个人中心：列出 / 生成 / 撤销自己的 Key（用登录用户自己的凭证调用 mcp_key_* 函数）；
//   MCP 端点：每次请求用 Publishable key 调用 mcp_authorize，Key 本身就是凭证，不需要 secret key。

export const KEY_PATTERN = /^me_[0-9a-f]{48}$/;
export const MCP_KEYS_PATH = "/account/mcp";

async function rpc(config, token, name, args = {}, timeout = 6_000) {
  if (!config) throw Object.assign(new Error("MCP 服务暂时不可用，请稍后再试"), { code: "mcp_unavailable", statusCode: 503 });
  let response;
  try {
    response = await fetch(`${config.url}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: { apikey: config.key, Authorization: `Bearer ${token || config.key}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(timeout)
    });
  } catch (error) {
    throw Object.assign(new Error("MCP 服务暂时不可用，请稍后再试"), { code: "mcp_unavailable", statusCode: 503, cause: error });
  }
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    console.error(`short-emotion mcp ${name} ${response.status}: ${text.slice(0, 200)}`);
    const denied = response.status === 401 || response.status === 403;
    throw Object.assign(new Error("MCP 服务暂时不可用，请稍后再试"), { code: denied ? "login_required" : "mcp_unavailable", statusCode: denied ? 401 : 503 });
  }
  return response.json();
}

/** 从 Authorization: Bearer me_… 取出 Key；格式不对返回 null。 */
export function bearerKey(header) {
  const match = String(header || "").match(/^Bearer\s+(\S+)\s*$/i);
  return match && KEY_PATTERN.test(match[1]) ? match[1] : null;
}

/** 本次请求要记录的方法名：tools/call 记上工具名。 */
export function rpcMethod(body) {
  const message = Array.isArray(body) ? body[0] : body;
  const method = typeof message?.method === "string" ? message.method.slice(0, 40) : "unknown";
  const tool = method === "tools/call" && typeof message?.params?.name === "string" ? message.params.name.slice(0, 38) : "";
  return tool ? `${method}:${tool}` : method;
}

export const authorizeKey = (config, key, method) => rpc(config, null, method.startsWith("tools/call:") ? "mcp_begin_tool" : "mcp_authorize", { p_key: key, p_method: method }, 4_000);

export const listKeys = (config, token) => rpc(config, token, "mcp_keys_list");
export const createKey = (config, token, name) => rpc(config, token, "mcp_key_create", { p_name: String(name || "").trim().slice(0, 20) || null });
export const approveOauth = (config, token, args) => rpc(config, token, "mcp_oauth_approve", args);
export async function revokeKey(config, token, id) {
  const keyId = Number(id);
  if (!Number.isSafeInteger(keyId) || keyId <= 0) throw Object.assign(new Error("找不到这把 Key"), { code: "not_found", statusCode: 404 });
  return rpc(config, token, "mcp_key_revoke", { p_id: keyId });
}

// 扣积分（20261204100000_mcp_points.sql）：先扣、失败退回；Key 本身证明身份。
export const chargeKey = (config, key, tool, cost) => rpc(config, null, "mcp_charge", { p_key: key, p_tool: tool, p_cost: cost }, 4_000);
export const refundKey = (config, key, ledgerId) => rpc(config, null, "mcp_refund", { p_key: key, p_ledger_id: ledgerId }, 4_000);
export const accountKey = (config, key) => rpc(config, null, "mcp_account", { p_key: key }, 4_000);

// 个股工具的 mcp_analysis_* / mcp_watchlist_* 函数（20261204110000_mcp_stock_tools.sql）；Key 无效时数据库返回 401/403。
export async function mcpRpc(config, name, args) {
  try { return await rpc(config, null, name, args, 8_000); }
  catch (error) { if (error.statusCode === 401) error.code = "invalid_key"; throw error; }
}

export const finishTool = (config, receipt, client, outcome) => rpc(config, null, "mcp_finish_tool", {
  p_receipt: receipt, p_client: client, p_result: outcome
}, 3000);
