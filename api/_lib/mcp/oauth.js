// MCP 登录授权（OAuth 2.1 授权码 + PKCE）：ChatGPT、Claude 等客户端引导用户登录并同意后，自动取得连接凭证。
//   GET  /.well-known/oauth-protected-resource[/mcp]   这个 MCP 由谁授权
//   GET  /.well-known/oauth-authorization-server       授权服务的能力与网址
//   POST /oauth/register                               客户端登记（RFC 7591）。不存资料：client_id 就是登记内容本身
//   GET  /oauth/authorize                              同意页面（public/oauth/authorize，需登录）
//   POST /oauth/token                                  授权码换凭证
// 只接受下面名单里的回跳网址：登记谁都能调用，不能让授权码被送到不认识的网站。
// 授权码、凭证的规则在数据库里（supabase/migrations/20261230060000_mcp_oauth.sql）；凭证是一把可随时撤销的 MCP Key。
import { mcpRpc, approveOauth } from "./keys.js";
import { SITE } from "../news/render.js";

const EXP_SITE = "https://exp.lfjmwl.com";
const LOOPBACK = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?\/[\w/.-]*$/;
/** 认识的客户端：回跳网址 → 同意页面上显示的名称。名称不采用客户端自报的内容。 */
const CLIENTS = [
  ["Claude", /^https:\/\/claude\.(?:ai|com)\/api\/mcp\/auth_callback$/],
  ["ChatGPT", /^https:\/\/chatgpt\.com\/(?:connector_platform_oauth_redirect|connector\/oauth\/[\w-]{1,100})$/],
  ["本机 AI 工具", LOOPBACK]
];

export const originOf = (req) => {
  const host = String(req.headers?.host || "");
  if (!process.env.VERCEL && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return `http://${host}`;
  return host === "exp.lfjmwl.com" ? EXP_SITE : SITE;
};
export const resourceMetadataUrl = (origin) => `${origin}/.well-known/oauth-protected-resource/mcp`;
export const clientOf = (uri) => CLIENTS.find(([, pattern]) => pattern.test(String(uri || "")))?.[0] || null;

const encode = (uris) => `mec_${Buffer.from(JSON.stringify(uris)).toString("base64url")}`;
function registered(clientId) {
  const text = String(clientId || "");
  if (!text.startsWith("mec_") || text.length > 2000) return [];
  try { const uris = JSON.parse(Buffer.from(text.slice(4), "base64url").toString("utf8")); return Array.isArray(uris) ? uris.filter(clientOf) : []; } catch { return []; }
}
// 本机回跳的端口每次不同，比对时忽略端口（RFC 8252 7.3）
const withoutPort = (uri) => LOOPBACK.test(uri) ? uri.replace(/^(http:\/\/[^/:]+):\d+/, "$1") : uri;
const fail = (error, description, statusCode = 400) => Object.assign(new Error(description), { oauth: error, statusCode });

export const metadata = {
  resource: (origin) => ({ resource: `${origin}/mcp`, authorization_servers: [origin], bearer_methods_supported: ["header"], resource_name: "Market Emotion", resource_documentation: `${SITE}/ai/docs` }),
  server: (origin) => ({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    authorization_response_iss_parameter_supported: true
  })
};

/** 客户端登记：只留下认识的回跳网址。 */
export function register(body) {
  const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (!uris.length || uris.length > 5 || uris.some((uri) => uri.length > 300 || !clientOf(uri))) throw fail("invalid_redirect_uri", "这个客户端的回跳网址不在支持范围内");
  return { client_id: encode(uris), client_name: clientOf(uris[0]), redirect_uris: uris, grant_types: ["authorization_code"], response_types: ["code"], token_endpoint_auth_method: "none" };
}

/** 检查授权请求。回跳网址不可信时不能跳转，只能在页面上显示错误。 */
export function checkRequest(query, origin) {
  const { client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge } = query;
  const name = clientOf(redirectUri);
  if (!name || !registered(clientId).some((uri) => withoutPort(uri) === withoutPort(String(redirectUri)))) throw fail("invalid_client", "连接请求无效，请回到 AI 工具重新连接。");
  if (query.response_type !== "code" || query.code_challenge_method !== "S256" || !/^[\w-]{43}$/.test(String(challenge || ""))) throw fail("invalid_request", "连接请求不完整，请回到 AI 工具重新连接。");
  const resource = `${origin}/mcp`;
  if (query.resource && String(query.resource).replace(/\/$/, "") !== resource && String(query.resource).replace(/\/$/, "") !== origin) throw fail("invalid_target", "连接的地址不是 Market Emotion MCP，请检查后重新连接。");
  return { name, host: new URL(redirectUri).hostname, local: LOOPBACK.test(redirectUri), clientId, redirectUri, challenge, resource, state: query.state == null ? null : String(query.state).slice(0, 2000) };
}

/** 回跳网址：同意时带授权码，拒绝时带 access_denied。 */
export function redirectTo(request, origin, params) {
  const url = new URL(request.redirectUri);
  for (const [key, value] of Object.entries({ ...params, state: request.state, iss: origin })) if (value != null) url.searchParams.set(key, value);
  return url.toString();
}

export async function approve(config, accessToken, request) {
  const result = await approveOauth(config, accessToken, { p_client_id: request.clientId, p_client_name: request.name, p_redirect_uri: request.redirectUri, p_challenge: request.challenge, p_resource: request.resource });
  if (result.ok) return result.code;
  throw Object.assign(new Error(result.reason === "reverify" ? "请先验证邮箱" : "连接请求无效，请回到 AI 工具重新连接。"), { code: result.reason === "reverify" ? "reverify_required" : "invalid_request", statusCode: result.reason === "reverify" ? 403 : 400 });
}

export async function exchange(config, body, origin) {
  if (body.grant_type !== "authorization_code") throw fail("unsupported_grant_type", "只支持 authorization_code");
  if (!body.code || !body.client_id || !body.redirect_uri || !body.code_verifier) throw fail("invalid_request", "缺少必要参数");
  const target = body.resource ? String(body.resource).replace(/\/$/, "") : `${origin}/mcp`;
  if (target !== `${origin}/mcp` && target !== origin) throw fail("invalid_target", "resource 不正确");
  const result = await mcpRpc(config, "mcp_oauth_exchange", { p_code: String(body.code), p_client_id: String(body.client_id), p_redirect_uri: String(body.redirect_uri), p_verifier: String(body.code_verifier), p_resource: `${origin}/mcp` });
  if (!result?.ok) throw fail("invalid_grant", "授权码无效、已使用或已过期");
  console.log(`short-emotion mcp oauth connected ${result.userId} ${clientOf(body.redirect_uri)}`);
  return { access_token: result.key, token_type: "Bearer" };
}

function readForm(body) {
  if (body && typeof body === "object" && !Buffer.isBuffer(body)) return body;
  const text = String(body || "");
  if (text.trimStart().startsWith("{")) { try { return JSON.parse(text); } catch { return {}; } }
  return Object.fromEntries(new URLSearchParams(text));
}

/** 给 AI 客户端调用的公开接口（不看 Cookie）；同意页面用的接口在 api/auth.js。 */
export async function oauthEndpoint(req, res, config, step) {
  const origin = originOf(req), json = (status, body, cache = "no-store") => { res.setHeader("Cache-Control", cache); res.status(status).json(body); };
  if (step === "resource" || step === "server") {
    if (req.method !== "GET") { res.setHeader("Allow", "GET"); return json(405, { error: "invalid_request" }); }
    return json(200, metadata[step](origin), "public, max-age=300");
  }
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return json(405, { error: "invalid_request" }); }
  try {
    if (step === "register") return json(201, register(readForm(req.body)));
    return json(200, await exchange(config, readForm(req.body), origin));
  } catch (error) {
    if (error.oauth) return json(error.statusCode, { error: error.oauth, error_description: error.message });
    return json(503, { error: "temporarily_unavailable", error_description: "服务暂时不可用，请稍后再试" });
  }
}
