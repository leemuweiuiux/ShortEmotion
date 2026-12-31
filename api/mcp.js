// Market Emotion MCP 端点（/mcp → /api/mcp）
// 2026-12-04：改为必须带 MCP Key（Authorization: Bearer me_…）。Key 在个人中心生成（需先用邮箱验证码登录并再验证一次邮箱），
// 2026-12-30：没有 Key 时回 401 并指向登录授权（api/_lib/mcp/oauth.js），ChatGPT、Claude 等客户端会引导用户登录并同意。
// 每次请求先由数据库校验 Key、限流（每把 Key 每分钟 30 次、每人每天 1000 次）并记一笔调用，再交给 MCP 处理。
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createPublicMcp } from "./_lib/mcp/public-tools.js";
import { waitUntil } from "@vercel/functions";
import { clientFamily, toolMonitor } from "./_lib/mcp/metrics.js";
import { finishTool, authorizeKey, bearerKey, rpcMethod, MCP_KEYS_PATH } from "./_lib/mcp/keys.js";
import { resourceMetadataUrl } from "./_lib/mcp/oauth.js";
import { authConfig } from "./_lib/session.js";
import { SITE } from "./_lib/news/render.js";

const EXP_SITE = "https://exp.lfjmwl.com";
const handlers = new Map([SITE, EXP_SITE].map((site) => [site, createPublicMcp({ site })]));
const siteOrigins = new Set([SITE, EXP_SITE, "https://lfjmwl.com", "https://stockmarketshortemotion.vercel.app"]);

function readBody(body) {
  if (body == null) return null;
  if (typeof body === "object" && !Buffer.isBuffer(body)) return body;
  try { return JSON.parse(String(body)); } catch { return null; }
}

function rpcError(res, status, code, message, headers = {}) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message, data: { code } } }));
}

export default async function mcp(req, res, { authorize = authorizeKey, config = authConfig() } = {}) {
  res.setHeader("Cache-Control", "no-store");
  const local = !process.env.VERCEL && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || "");
  const site = req.headers.host === "exp.lfjmwl.com" ? EXP_SITE : SITE;
  const origin = local ? `http://${req.headers.host}` : site;
  if (req.headers.origin && req.headers.origin !== origin && !siteOrigins.has(req.headers.origin)) {
    res.statusCode = 403;
    return res.end("Origin not allowed");
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.statusCode = 405;
    return res.end("Method not allowed");
  }

  const keysUrl = `${origin}${MCP_KEYS_PATH}`;
  const key = bearerKey(req.headers.authorization);
  if (!key) {
    return rpcError(res, 401, "key_required", `需要 Market Emotion MCP Key。请登录 ${keysUrl} 生成后，在客户端设置 Authorization: Bearer <Key>。`,
      { "WWW-Authenticate": `Bearer realm="Market Emotion", resource_metadata="${resourceMetadataUrl(origin)}"` });
  }

  const body = readBody(req.body);
  let auth;
  try {
    auth = await authorize(config, key, rpcMethod(body));
  } catch (error) {
    console.error("Market Emotion MCP authorize failed", error?.code);
    return rpcError(res, 503, "mcp_unavailable", "MCP 服务暂时不可用，请稍后再试。");
  }
  if (!auth?.ok) {
    if (auth?.reason === "rate_limited") return rpcError(res, 429, "rate_limited", "调用太频繁，每把 Key 每分钟最多 30 次，请稍后再试。", { "Retry-After": String(auth.retryAfter || 60) });
    if (auth?.reason === "daily_limit") return rpcError(res, 429, "daily_limit", "今天的调用次数已达上限（每人每天 1000 次），明天再来。");
    return rpcError(res, 401, "invalid_key", `MCP Key 无效或已撤销。请到 ${keysUrl} 重新生成。`, { "WWW-Authenticate": `Bearer realm="Market Emotion", error="invalid_token", resource_metadata="${resourceMetadataUrl(origin)}"` });
  }

  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (typeof value === "string" && !/^(cookie|authorization)$/i.test(name)) headers.set(name, value);
  }
  const options = {
    method: "POST",
    headers,
    body: req.body == null ? Readable.toWeb(req) : typeof req.body === "string" || Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body),
    duplex: "half"
  };
  const authInfo = { token: key, clientId: `key:${auth.keyId}`, scopes: [], extra: { userId: auth.userId, keyId: auth.keyId, unlimited: Boolean(auth.unlimited) } };
  const monitor = auth.receipt ? toolMonitor(body?.id) : null;
  let outcome = "transport";
  try {
    const response = await handlers.get(site).fetch(new Request(`${origin}/mcp`, options), { authInfo });
    res.statusCode = response.status;
    for (const [name, value] of response.headers) res.setHeader(name, value);
    if (!response.body) return res.end();
    await pipeline(Readable.fromWeb(response.body), ...(monitor ? [monitor.stream] : []), res);
    if (monitor && response.ok) outcome = monitor.result();
  } finally {
    if (monitor) {
      waitUntil(finishTool(config, auth.receipt, clientFamily(req.headers["user-agent"]), outcome)
        .catch(() => console.warn("MCP result recording unavailable")));
    }
  }
}
