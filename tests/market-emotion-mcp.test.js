import { describe, expect, it, vi } from "vitest";
import { createPublicMcp } from "../api/_lib/mcp/public-tools.js";
import mcpRoute from "../api/mcp.js";

const date = "2026-11-19";
const older = "20261118";
const close = { quoteTime: "20261119 15:00:00", score: 57.2, phase: "修复", scoreVersion: 5, up: 3000, down: 1000, limitUp: 55, limitDown: null, premium: 0.7, privateData: "internal" };
const store = {
  dailyHistory: async () => [{ tradingDate: older, scoreVersion: 4 }, { tradingDate: "20261119", scoreVersion: 5 }],
  historyForDate: async () => [{ ...close, quoteTime: "20261119 11:30:00", score: 47 }, close],
  kvGet: async () => ({ value: [
    { id: "20261119-evening", title: "看点", summary: "公开摘要", publishedAt: "2026-11-19T09:00:00Z", marketDate: date, sources: ["internal"] },
    { id: "20991119-evening", title: "待发布", publishedAt: "2099-11-19T09:00:00Z" }
  ] })
};
const handler = createPublicMcp({ store: () => store, readEmotion: async () => ({
  tradingDate: "20261119", quoteTime: close.quoteTime, score: 57,
  dimensions: { breadth: 68, proprietary: 91 }, regime: { phase: "修复" }
}) });

async function request(method, params, server = handler) {
  const response = await server.fetch(new Request("https://www.lfjmwl.com/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  }));
  expect(response.status).toBe(200);
  const text = await response.text();
  return JSON.parse(text.startsWith("{") ? text : text.match(/^data: (.+)$/m)[1]).result;
}
const call = (name, args = {}) => request("tools/call", { name, arguments: args });

describe("public Market Emotion MCP", () => {
  it("negotiates Streamable HTTP and lists only the published read-only tools", async () => {
    const ready = await request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test-client", version: "1" } });
    expect(ready.serverInfo.name).toBe("market-emotion");
    const listed = await request("tools/list", {});
    expect(listed.tools.map(({ name }) => name)).toEqual(["get_market_sentiment", "get_market_sentiment_history", "get_market_board_summary"]);
    expect(listed.tools.every(({ annotations }) => annotations.readOnlyHint)).toBe(true);
    expect(listed.tools.map((tool) => tool._meta?.securitySchemes)).toEqual(
      Array(3).fill([{ type: "noauth" }])
    );
  });

  it("returns only public metrics and identifies the true closing snapshot", async () => {
    const latest = (await call("get_market_sentiment")).structuredContent;
    expect(latest).toMatchObject({ tradingDate: date, asOf: close.quoteTime, dimensions: { breadth: 68 } });
    expect(latest.dimensions).not.toHaveProperty("proprietary");
    const daily = (await call("get_market_sentiment", { tradingDate: date })).structuredContent;
    expect(daily).toMatchObject({ snapshotType: "close", score: 57, sourceUrl: `https://www.lfjmwl.com/market/${date}` });
    expect(daily).not.toHaveProperty("privateData");
    expect((await call("get_market_sentiment_history")).structuredContent.items).toHaveLength(1);
    expect((await call("get_market_sentiment", { tradingDate: "2026-11-18" })).structuredContent.code).toBe("no_snapshot");
  });

  it("keeps missing counts as null and filters unpublished articles and internal fields", async () => {
    const limit = (await call("get_market_board_summary", { board: "limit_activity", tradingDate: date })).structuredContent;
    expect(limit.data).toEqual({ limitUp: 55, limitDown: null, priorLimitUpPremiumPct: 0.7 });
    const brief = (await call("get_market_board_summary", { board: "daily_brief" })).structuredContent;
    expect(brief.items).toHaveLength(1);
    expect(brief.items[0]).not.toHaveProperty("sources");
  });

  it("returns source links for the configured exp environment", async () => {
    const exp = createPublicMcp({ site: "https://exp.lfjmwl.com", store: () => store });
    const result = await request("tools/call", { name: "get_market_sentiment", arguments: { tradingDate: date } }, exp);
    expect(result.structuredContent.sourceUrl).toBe(`https://exp.lfjmwl.com/market/${date}`);
  });

  it("blocks browser requests from an untrusted origin", async () => {
    const res = { setHeader: vi.fn(), end: vi.fn() };
    await mcpRoute({ headers: { origin: "https://untrusted.example" }, method: "POST" }, res);
    expect(res.statusCode).toBe(403);
  });
});
