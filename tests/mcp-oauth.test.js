import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import mcpRoute from "../api/mcp.js";
import { checkRequest, clientOf, metadata, oauthEndpoint, redirectTo, register } from "../api/_lib/mcp/oauth.js";

const ORIGIN = "https://www.lfjmwl.com", CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const config = { url: "https://db.test", key: "sb_publishable_test" };
const challenge = "a".repeat(43);
const query = (extra = {}) => ({ response_type: "code", client_id: register({ redirect_uris: [CLAUDE] }).client_id, redirect_uri: CLAUDE, code_challenge: challenge, code_challenge_method: "S256", resource: `${ORIGIN}/mcp`, state: "s&1", ...extra });
function response() {
  const res = { headers: {}, statusCode: 200, setHeader(name, value) { this.headers[name] = value; }, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; }, end(body) { this.body = body; } };
  return res;
}
const post = async (step, body) => { const res = response(); await oauthEndpoint({ method: "POST", headers: { host: "www.lfjmwl.com" }, body }, res, config, step); return res; };
afterEach(() => vi.unstubAllGlobals());

describe("MCP 登录授权", () => {
  it("没有凭证时回 401 并指向授权说明", async () => {
    const res = response();
    await mcpRoute({ method: "POST", headers: { host: "www.lfjmwl.com" }, body: {} }, res);
    expect(res.statusCode).toBe(401);
    expect(res.headers["WWW-Authenticate"]).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
    expect(metadata.resource(ORIGIN)).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN] });
    expect(metadata.server(ORIGIN)).toMatchObject({ issuer: ORIGIN, code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true });
    const sources = JSON.parse(fs.readFileSync("vercel.json", "utf8")).rewrites.map((rule) => rule.source);
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server", "/oauth/register", "/oauth/token", "/oauth/authorize"]) expect(sources).toContain(path);
  });

  it("只接受认识的回跳网址", () => {
    for (const uri of [CLAUDE, "https://chatgpt.com/connector/oauth/abc_1", "https://chatgpt.com/connector_platform_oauth_redirect", "http://localhost:3118/callback", "http://127.0.0.1:9/callback"]) expect(clientOf(uri), uri).toBeTruthy();
    for (const uri of ["https://evil.com/api/mcp/auth_callback", `${CLAUDE}?x=1`, `${CLAUDE}/../x`, "https://claude.ai.evil.com/api/mcp/auth_callback", "http://localhost.evil.com/callback", "http://localhost:1@evil.com/", "javascript:alert(1)", "https://chatgpt.com/connector/oauth/a/../../x", ""]) expect(clientOf(uri), uri).toBeNull();
    expect(() => register({ redirect_uris: [CLAUDE, "https://evil.com/cb"] })).toThrow();
    expect(register({ redirect_uris: [CLAUDE], client_name: "假冒" }).client_name).toBe("Claude");
  });

  it("授权请求要与登记一致；本机回跳忽略端口", () => {
    expect(checkRequest(query(), ORIGIN)).toMatchObject({ name: "Claude", host: "claude.ai", local: false, resource: `${ORIGIN}/mcp` });
    const local = register({ redirect_uris: ["http://localhost:1111/callback"] }).client_id;
    expect(checkRequest(query({ client_id: local, redirect_uri: "http://localhost:2222/callback" }), ORIGIN).local).toBe(true);
    for (const bad of [{ client_id: "x" }, { redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect" }, { code_challenge_method: "plain" }, { code_challenge: "" }, { response_type: "token" }, { resource: "https://evil.com/mcp" }]) expect(() => checkRequest(query(bad), ORIGIN), JSON.stringify(bad)).toThrow();
    const url = new URL(redirectTo(checkRequest(query(), ORIGIN), ORIGIN, { code: "c" }));
    expect(Object.fromEntries(url.searchParams)).toEqual({ code: "c", state: "s&1", iss: ORIGIN });
  });

  it("用表单格式换凭证；无效时回 invalid_grant，不缓存", async () => {
    const fetch = vi.fn(async () => Response.json({ ok: true, key: `me_${"a".repeat(48)}`, userId: "u" }));
    vi.stubGlobal("fetch", fetch);
    const body = new URLSearchParams({ grant_type: "authorization_code", code: "c", client_id: "i", redirect_uri: CLAUDE, code_verifier: "v" }).toString();
    const ok = await post("token", body);
    expect(ok.body).toEqual({ access_token: `me_${"a".repeat(48)}`, token_type: "Bearer" });
    expect(ok.headers["Cache-Control"]).toBe("no-store");
    expect(fetch.mock.calls[0][0]).toContain("/rpc/mcp_oauth_exchange");
    fetch.mockResolvedValueOnce(Response.json({ ok: false }));
    expect(await post("token", body)).toMatchObject({ statusCode: 400, body: { error: "invalid_grant" } });
    expect((await post("token", "grant_type=refresh_token")).body.error).toBe("unsupported_grant_type");
    expect((await post("token", `${body}&resource=https://evil.com/mcp`)).body.error).toBe("invalid_target");
  });
});
