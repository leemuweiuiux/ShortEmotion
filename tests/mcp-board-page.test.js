import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import board from "../api/board.js";
import { boardLink, parseBoardLink } from "../api/_lib/mcp/board-link.js";
import { unavailable } from "../api/_lib/mcp/call.js";
import { compose } from "../api/_lib/mcp/dashboard.js";
import { createPublicMcp } from "../api/_lib/mcp/public-tools.js";
import { TOOLS } from "../api/_lib/mcp/registry.js";

const config = { url: "https://db.test", key: "sb_publishable_test" };
const token = `x.${Buffer.from(JSON.stringify({ sub: "u", exp: 4e9 })).toString("base64url")}.y`;
const data = { tradingDate: "2026-12-29", ladder: [{ label: "4连板", count: 1, stocks: [{ name: "甲" }] }] };
const fake = (name, value) => ({ ...TOOLS.find((tool) => tool.name === name), handler: () => async () => ({ content: [], structuredContent: value }) });
const query = { title: "涨停", p: "get_limit_up_emotion:ladder" };

async function open({ cookie = `se_at=${token}`, keys = async () => [{ id: 1 }], ...request } = {}) {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ id: "u", email: "a@example.com" })));
  const res = { headers: {}, setHeader(name, value) { this.headers[name] = value; }, end(body) { this.body = body; } };
  await board({ method: "GET", headers: { host: "www.lfjmwl.com", cookie }, query, ...request }, res, { config, keys, tools: [fake("get_limit_up_emotion", data)] });
  return res;
}
async function call(tools, name, args) {
  const response = await createPublicMcp({ tools }).fetch(new Request("https://www.lfjmwl.com/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), { authInfo: { token: "me_test", clientId: "k", scopes: [] } });
  const text = await response.text();
  return JSON.parse(text.startsWith("{") ? text : text.match(/^data: (.+)$/m)[1]).result;
}
afterEach(() => vi.unstubAllGlobals());

describe("看板页面网页版", () => {
  it("登录并已连接 MCP 才能看到内容", async () => {
    const ok = await open();
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain("甲");
    expect(ok.headers["Cache-Control"]).toBe("no-store");
    expect(ok.headers["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    const guest = await open({ cookie: "" });
    expect(guest.statusCode).toBe(401);
    const unconnected = await open({ keys: async () => [] });
    expect(unconnected.statusCode).toBe(403);
    expect(unconnected.body).toContain("/account/mcp");
    const down = await open({ keys: async () => { throw new Error("x"); } });
    expect(down.statusCode).toBe(503);
    for (const res of [guest, unconnected, down]) expect(res.body).not.toContain("甲");
  });

  it("只接受公开看板与合规的链接，标题不能带出脚本", async () => {
    for (const p of ["", "get_watchlist", "get_account", "analyze_stock", "nope", "get_limit_up_emotion:nope", "<b>"]) expect((await open({ query: { title: "x", p } })).statusCode, p).toBe(400);
    expect((await open({ query: { ...query, title: "长".repeat(31) } })).statusCode).toBe(400);
    expect((await open({ query: { ...query, title: "</script><img src=x>" } })).body).not.toContain("</script><img");
    expect((await open({ method: "POST" })).statusCode).toBe(405);
    const link = new URL(boardLink("https://www.lfjmwl.com", "资金 & 情绪", ["get_etf_flows:groups", "get_events"]));
    expect(parseBoardLink(Object.fromEntries(link.searchParams), 8)).toEqual({ title: "资金 & 情绪", panels: ["get_etf_flows:groups", "get_events"] });
  });

  it("build_dashboard 回传链接；同一看板只读一次", async () => {
    let reads = 0;
    const tools = [TOOLS.find((tool) => tool.name === "build_dashboard"), { ...fake("get_limit_up_emotion", data), handler: () => async () => { reads++; return { content: [], structuredContent: data }; } }];
    const { structuredContent } = await call(tools, "build_dashboard", { title: "测试", panels: ["get_limit_up_emotion:ladder", "get_limit_up_emotion:overview"] });
    expect(new URL(structuredContent.pageUrl).searchParams.get("p")).toBe("get_limit_up_emotion:ladder,get_limit_up_emotion:overview");
    expect(structuredContent.panels).toHaveLength(2);
    expect(reads).toBe(1);
  });

  it("个人内容不进链接，也不能从链接读取", async () => {
    const own = { ...fake("get_watchlist", { stocks: [] }), output: { safeParse: () => ({ success: true }) } };
    const context = { tools: [fake("get_limit_up_emotion", data), own], site: "https://x", unavailable, call: async (tool) => tool.handler()() };
    const pageOf = (panels) => compose(context, { title: "t", panels });
    expect((await pageOf(["get_limit_up_emotion", "get_watchlist"])).pageUrl).toBe("https://x/board?title=t&p=get_limit_up_emotion");
    expect((await pageOf(["get_watchlist"])).pageUrl).toBeUndefined();
  });

  it("单独查询看板时提醒组装成页；个人内容与查代码不提醒", async () => {
    const { structuredContent, content } = await call([fake("get_limit_up_emotion", data)], "get_limit_up_emotion", { widget: "ladder" });
    expect(structuredContent.nextStep).toContain("build_dashboard，把 get_limit_up_emotion:ladder");
    expect(JSON.parse(content[0].text)).toEqual(structuredContent);
    expect((await call([fake("resolve_stock", { code: "600519.SH" })], "resolve_stock", { query: "茅台" })).structuredContent.nextStep).toBeUndefined();
  });

  it("vercel.json 没有重复的设置：重复时只有最后一份生效", () => {
    const text = readFileSync("vercel.json", "utf8");
    const keys = [...text.matchAll(/^ {2}"(\w+|\$schema)":/gm)].map((match) => match[1]);
    expect(new Set(keys).size).toBe(keys.length);
    const headers = JSON.parse(text).headers;
    expect(headers.find((rule) => rule.source.startsWith("/oauth/authorize")).headers).toContainEqual({ key: "X-Frame-Options", value: "DENY" });
    expect(headers.find((rule) => rule.has?.[0].value === "exp.lfjmwl.com")).toBeTruthy();
  });
});
