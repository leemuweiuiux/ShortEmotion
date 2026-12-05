import { describe, expect, it, vi } from "vitest";
import { createPublicMcp } from "../api/_lib/mcp/public-tools.js";
import { PassThrough } from "node:stream";
import mcpRoute from "../api/mcp.js";
import { bearerKey, rpcMethod } from "../api/_lib/mcp/keys.js";
import { BOARD_SPECS, BOARD_TOOLS } from "../api/_lib/mcp/board-tools.js";
import { publicReport } from "../api/_lib/mcp/stock-tools.js";
import { TOOLS, ACCESS, SCOPES, CATEGORIES, PRICES } from "../api/_lib/mcp/registry.js";
import { z } from "zod";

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

describe("Market Emotion MCP tools", () => {
  it("negotiates Streamable HTTP and lists the read-only tools", async () => {
    const ready = await request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test-client", version: "1" } });
    expect(ready.serverInfo.name).toBe("market-emotion");
    const listed = await request("tools/list", {});
    expect(listed.tools.map(({ name }) => name)).toEqual(TOOLS.map((tool) => tool.name));
    expect(listed.tools.every((tool) => tool.outputSchema?.type === "object")).toBe(true);
    expect(listed.tools.find(({ name }) => name === "get_daily_brief").description).toContain("免费");
    expect(listed.tools.find(({ name }) => name === "analyze_stock").description).toContain("扣 10 积分");
    const writers = listed.tools.filter(({ annotations }) => !annotations.readOnlyHint).map(({ name }) => name);
    expect(writers).toEqual(["add_to_watchlist", "remove_from_watchlist"]);
  });

  it("returns only public metrics and identifies the true closing snapshot", async () => {
    const latest = (await call("get_market_sentiment")).structuredContent;
    expect(latest).toMatchObject({ tradingDate: date, asOf: close.quoteTime, dimensions: { breadth: 68 } });
    expect(latest.dimensions).not.toHaveProperty("proprietary");
    const daily = (await call("get_market_sentiment", { tradingDate: date })).structuredContent;
    expect(daily).toMatchObject({ snapshotType: "close", score: 57, sourceUrl: `https://www.lfjmwl.com/market/${date}` });
    expect(daily).not.toHaveProperty("privateData");
    // 只给我们自己的结果：不回传涨跌家数、涨跌停家数等原始统计
    expect(daily).not.toHaveProperty("breadth");
    expect(daily).not.toHaveProperty("limitActivity");
    expect((await call("get_market_sentiment_history")).structuredContent.items).toHaveLength(1);
    expect((await call("get_market_sentiment", { tradingDate: "2026-11-18" })).structuredContent.code).toBe("no_snapshot");
  });

  it("filters unpublished articles and internal fields from the daily brief", async () => {
    const brief = (await call("get_daily_brief")).structuredContent;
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

const KEY = `me_${"a1".repeat(24)}`;
function routeRes() {
  const res = new PassThrough();
  res.headers = {};
  res.setHeader = (name, value) => { res.headers[name.toLowerCase()] = value; };
  res.text = new Promise((resolve) => { const chunks = []; res.on("data", (c) => chunks.push(c)); res.on("end", () => resolve(Buffer.concat(chunks).toString())); });
  return res;
}
const routeReq = (authorization, body = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) => ({
  method: "POST",
  headers: { host: "www.lfjmwl.com", "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-11-25", ...(authorization ? { authorization } : {}) },
  body
});

describe("MCP Key gate", () => {
  it("parses only well-formed bearer keys and records the tool name", () => {
    expect(bearerKey(`Bearer ${KEY}`)).toBe(KEY);
    expect(bearerKey("Bearer me_short")).toBeNull();
    expect(bearerKey(KEY)).toBeNull();
    expect(rpcMethod({ method: "tools/call", params: { name: "get_market_sentiment" } })).toBe("tools/call:get_market_sentiment");
    expect(rpcMethod(null)).toBe("unknown");
  });

  it("rejects requests without a key before touching the database", async () => {
    const authorize = vi.fn();
    const res = routeRes();
    await mcpRoute(routeReq(), res, { authorize, config: {} });
    expect(res.statusCode).toBe(401);
    expect(res.headers["www-authenticate"]).toContain("Bearer");
    expect(JSON.parse(await res.text).error.data.code).toBe("key_required");
    expect(authorize).not.toHaveBeenCalled();
  });

  it("rejects revoked keys and rate-limited keys", async () => {
    const revoked = routeRes();
    await mcpRoute(routeReq(`Bearer ${KEY}`), revoked, { authorize: async () => ({ ok: false, reason: "invalid_key" }), config: {} });
    expect(revoked.statusCode).toBe(401);
    const limited = routeRes();
    await mcpRoute(routeReq(`Bearer ${KEY}`), limited, { authorize: async () => ({ ok: false, reason: "rate_limited", retryAfter: 60 }), config: {} });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBe("60");
  });

  it("returns 503 when the key cannot be checked", async () => {
    const res = routeRes();
    await mcpRoute(routeReq(`Bearer ${KEY}`), res, { authorize: async () => { throw new Error("down"); }, config: {} });
    expect(res.statusCode).toBe(503);
  });

  it("serves MCP once the key is authorized and logs the called method", async () => {
    const authorize = vi.fn(async () => ({ ok: true, userId: "u1", keyId: 7, unlimited: false }));
    const res = routeRes();
    await mcpRoute(routeReq(`Bearer ${KEY}`), res, { authorize, config: {} });
    expect(res.statusCode).toBe(200);
    expect(authorize).toHaveBeenCalledWith({}, KEY, "tools/list");
    const text = await res.text;
    const payload = JSON.parse(text.startsWith("{") ? text : text.match(/^data: (.+)$/m)[1]);
    expect(payload.result.tools).toHaveLength(TOOLS.length);
  });
});

describe("MCP registry rules", () => {
  it("prices tools by access type: published results are free, deep analysis and refreshes are paid", () => {
    for (const tool of TOOLS) {
      expect(ACCESS[tool.access], tool.name).toBeDefined();
      const prices = typeof tool.price === "number" ? [tool.price] : Object.values(tool.price);
      if (ACCESS[tool.access].paid) expect(prices.every((value) => value > 0), tool.name).toBe(true);
      else expect(tool.price, tool.name).toBe(0);
    }
    expect(PRICES.get_daily_brief).toBe(0);
    expect(PRICES.analyze_stock).toEqual({ reuse: 2, fresh: 10 });
  });

  it("never lets a tool take a user identifier as input", () => {
    for (const tool of TOOLS) {
      expect(SCOPES[tool.scope], tool.name).toBeDefined();
      for (const name of Object.keys(tool.input)) expect(name, tool.name).not.toMatch(/user|uid|email|account|owner|member/i);
    }
  });

  it("documents every tool", () => {
    for (const tool of TOOLS) {
      expect(CATEGORIES, tool.name).toContain(tool.category);
      expect(tool.title && tool.description, tool.name).toBeTruthy();
      expect(z.toJSONSchema(tool.output).type, tool.name).toBe("object");
    }
  });
});

describe("MCP central wrapper", () => {
  const call = (handler, name, args = {}) => handler.fetch(new Request("https://www.lfjmwl.com/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })
  }), { authInfo: { token: KEY, clientId: "key:1", scopes: [] } }).then(async (response) => {
    const text = await response.text();
    return JSON.parse(text.startsWith("{") ? text : text.match(/^data: (.+)$/m)[1]).result;
  });
  const fixed = (handler, output = z.looseObject({ value: z.number().optional() })) => ({
    name: "refresh_demo", title: "演示", category: "市场", description: "演示", access: "refresh", scope: "public", price: 3, writes: false, destructive: false,
    input: {}, output, handler: () => handler
  });
  const wallet = (balance = 10) => ({
    charge: vi.fn(async (key, tool, cost) => cost > balance ? { ok: false, reason: "insufficient", cost, balance } : { ok: true, charged: cost, balance: balance - cost, ledgerId: 9 }),
    refund: vi.fn(async () => ({ ok: true })), account: vi.fn()
  });

  it("does not charge published tools", async () => {
    const points = wallet();
    await call(createPublicMcp({ store: () => store, points }), "get_daily_brief");
    await call(createPublicMcp({ store: () => store, points }), "get_market_sentiment_history");
    expect(points.charge).not.toHaveBeenCalled();
  });

  it("charges a paid tool before running it and reports the balance", async () => {
    const points = wallet();
    const result = await call(createPublicMcp({ store: () => store, points, tools: [fixed(async () => ({ content: [], structuredContent: { value: 1 } }))] }), "refresh_demo");
    expect(points.charge).toHaveBeenCalledWith(KEY, "refresh_demo", 3);
    expect(result.structuredContent).toEqual({ value: 1, points: { charged: 3, balance: 7 } });
  });

  it("does not run a paid tool without enough points", async () => {
    const run = vi.fn();
    const result = await call(createPublicMcp({ store: () => store, points: wallet(1), tools: [fixed(run)] }), "refresh_demo");
    expect(result.structuredContent.code).toBe("insufficient_points");
    expect(run).not.toHaveBeenCalled();
  });

  it("refunds when the tool fails or its result does not match the declared format", async () => {
    const failing = wallet();
    await call(createPublicMcp({ store: () => store, points: failing, tools: [fixed(async () => { throw new Error("x"); })] }), "refresh_demo");
    expect(failing.refund).toHaveBeenCalledWith(KEY, 9);
    const malformed = wallet();
    const result = await call(createPublicMcp({ store: () => store, points: malformed, tools: [fixed(async () => ({ content: [], structuredContent: { value: "oops" } }))] }), "refresh_demo");
    expect(result.structuredContent.code).toBe("output_invalid");
    expect(malformed.refund).toHaveBeenCalledWith(KEY, 9);
  });

  it("reports the account balance and price table", async () => {
    const points = { charge: vi.fn(), refund: vi.fn(), account: async () => ({ ok: true, balance: 120, unlimited: false, callsToday: 3 }) };
    const account = (await call(createPublicMcp({ store: () => store, points }), "get_account")).structuredContent;
    expect(account).toMatchObject({ balance: 120, mcpCallsToday: 3, prices: { get_daily_brief: 0, analyze_stock: { reuse: 2, fresh: 10 } } });
    expect(points.charge).not.toHaveBeenCalled();
  });
});

describe("MCP board tools", () => {
  const qdii = {
    now: { date: "2026-12-04", state: "overheat", since: "2026-09-24", age: 50 }, horizons: [5],
    indices: [{ id: "ndx", short: "纳指100", reference: { 5: { total: 10, down: 4, up: 6 } } }],
    signals: [
      { id: "overheat", label: "过热", line: "大面积暂停申购", expect: "down", events: [{ returns: { ndx: { 5: -0.01 } } }, { returns: { ndx: { 5: 0.02 } } }] },
      { id: "normal", label: "正常", line: "", expect: null, events: [] }
    ]
  };

  it("computes QDII win rates in the signal's expected direction without exposing thresholds", () => {
    const out = BOARD_SPECS.get_qdii_thermometer.build(qdii);
    expect(out.current).toEqual({ level: "过热", meaning: "大面积暂停申购", since: "2026-09-24", days: 50 });
    expect(out.levels[0].winRates["纳指100"]["T+5"]).toEqual({ winRate: 0.5, samples: 2 });
    expect(out.levels[1].winRates["纳指100"]["T+5"]).toBeNull();
    expect(out.baseline["纳指100"]["T+5"]).toEqual({ downRatio: 0.4, upRatio: 0.6 });
  });

  it("ranks sector flows and keeps only page-level fields", () => {
    const rows = [
      { code: "a", name: "A", today: 5, avg5: 1, vsAvg: 4, n5: 9, n20: 30, streak: 2, accel: 1 },
      { code: "b", name: "B", today: -3, avg5: 0, vsAvg: -3, n5: -1, n20: 50, streak: -1, accel: 0 }
    ];
    const out = BOARD_SPECS.get_sector_flows.build({ ready: true, rows, rank: { day: "20261204", top: [rows[0]] }, live: false });
    expect(out.inflowToday.map((row) => row.code)).toEqual(["a", "b"]);
    expect(out.outflowToday[0].code).toBe("b");
    expect(out.inflow20d[0].code).toBe("b");
    expect(out.acceleration[0]).not.toHaveProperty("accel");
    expect(out.tradingDate).toBe("2026-12-04");
  });

  it("keeps second-wave calculation details off the output", () => {
    const data = { meta: { tradeDate: "2026-12-03", generatedAt: "x" }, stats: { total: 2, started: 1, watch: 0, observe: 1, fade: 0 },
      indices: [{ name: "氦气", code: "c1", band: "已启动", score: 62.4, chg: 6.5, retCum: 10, drawdown: 0, sWater: 1, water: 0.7, launch2: 0.8, series: [] }] };
    const out = BOARD_SPECS.get_second_wave.build(data);
    expect(out.candidates).toHaveLength(1);
    expect(out.candidates[0]).toMatchObject({ name: "氦气", band: "已启动", score: 62.4 });
    const text = JSON.stringify(out);
    for (const secret of ["sWater", "water", "launch2", "series"]) expect(text).not.toContain(secret);
  });

  it("serves board results for free and reports missing boards", async () => {
    const points = { charge: vi.fn(async () => ({ ok: true, charged: 1, balance: 9, ledgerId: 5 })), refund: vi.fn(async () => ({ ok: true })), account: vi.fn() };
    const boardReaders = Object.fromEntries(Object.values(BOARD_SPECS).map((spec) => [spec.read, async () => null]));
    boardReaders.qdii = async () => qdii;
    const handler = createPublicMcp({ store: () => store, points, boardReaders });
    const ask = (name) => handler.fetch(new Request("https://www.lfjmwl.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } })
    }), { authInfo: { token: KEY, clientId: "key:1", scopes: [] } }).then(async (r) => { const t = await r.text(); return JSON.parse(t.startsWith("{") ? t : t.match(/^data: (.+)$/m)[1]).result; });
    const ok = await ask("get_qdii_thermometer");
    expect(ok.structuredContent).toMatchObject({ current: { level: "过热" }, sourceUrl: "https://www.lfjmwl.com/qdiitrend" });
    expect(ok.structuredContent).not.toHaveProperty("points");
    const empty = await ask("get_gold_outlook");
    expect(empty.structuredContent.code).toBe("no_snapshot");
    expect(points.charge).not.toHaveBeenCalled();
  });
});

describe("MCP stock tools", () => {
  const report = { code: "600519.SH", name: "贵州茅台", price: 1500, score: 70, summary: "结论", daily: [{ c: 1 }], intraday: [{ p: 1 }], market: ["x", 1, 1, [1, 2]] };
  function setup(overrides = {}) {
    const points = { charge: vi.fn(async (key, tool, cost) => ({ ok: true, charged: cost, balance: 100 - cost, ledgerId: 77 })), refund: vi.fn(async () => ({ ok: true })), account: vi.fn() };
    const services = {
      configured: () => true,
      resolve: vi.fn(async () => ({ code: "600519.SH", name: "贵州茅台" })),
      analyze: vi.fn(async () => report),
      shared: vi.fn(async () => null),
      quota: vi.fn(async () => ({ used: 0, limit: 10, unlimited: false })),
      chargeQuota: vi.fn(async () => ({ ok: true, ledgerId: 88 })),
      publish: vi.fn(async () => 1),
      refundQuota: vi.fn(async () => ({ ok: true })),
      watchlist: vi.fn(async () => ({ stocks: [{ code: "600519.SH", name: "贵州茅台", slot: 1 }], forecasts: [], outcomes: [], cached: [{ code: "600519.SH", quote: { day: "2026-12-03", close: 1485, change: 0.22 } }] })),
      add: vi.fn(async () => ({ ok: true, added: true })),
      remove: vi.fn(async () => ({ ok: true, removed: true })),
      ...overrides
    };
    const handler = createPublicMcp({ store: () => store, points, stockServices: services });
    const ask = (name, args = {}) => handler.fetch(new Request("https://www.lfjmwl.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })
    }), { authInfo: { token: KEY, clientId: "key:1", scopes: [] } }).then(async (r) => { const t = await r.text(); return JSON.parse(t.startsWith("{") ? t : t.match(/^data: (.+)$/m)[1]).result; });
    return { points, services, ask };
  }

  it("strips raw K-line series from reports", () => {
    expect(Object.keys(publicReport(report))).toEqual(["code", "name", "price", "score", "summary"]);
  });

  it("runs a fresh analysis for 10 points, uses the shared daily quota and publishes it", async () => {
    const { points, services, ask } = setup();
    const result = (await ask("analyze_stock", { query: "茅台" })).structuredContent;
    expect(points.charge).toHaveBeenCalledWith(KEY, "analyze_stock", 10);
    expect(services.chargeQuota).toHaveBeenCalledWith(KEY, "贵州茅台 600519.SH");
    expect(services.publish).toHaveBeenCalledWith(KEY, report, 88);
    expect(result).toMatchObject({ code: "600519.SH", reused: false, points: { charged: 10, balance: 90 } });
    expect(result).not.toHaveProperty("daily");
  });

  it("reuses a current shared report for 2 points without running Wind", async () => {
    const { points, services, ask } = setup({ shared: vi.fn(async () => ({ result: report, updatedAt: new Date().toISOString() })) });
    const result = (await ask("analyze_stock", { query: "600519" })).structuredContent;
    expect(points.charge).toHaveBeenCalledWith(KEY, "analyze_stock", 2);
    expect(services.analyze).not.toHaveBeenCalled();
    expect(result.reused).toBe(true);
  });

  it("stops before charging when the daily quota is used up", async () => {
    const { points, services, ask } = setup({ quota: vi.fn(async () => ({ used: 10, limit: 10, unlimited: false })) });
    const result = (await ask("analyze_stock", { query: "600519" })).structuredContent;
    expect(result.code).toBe("quota_exhausted");
    expect(points.charge).not.toHaveBeenCalled();
    expect(services.analyze).not.toHaveBeenCalled();
  });

  it("refunds points when the analysis fails, and refunds both when publishing fails", async () => {
    const failed = setup({ analyze: vi.fn(async () => { throw Object.assign(new Error("x"), { code: "timeout" }); }) });
    expect((await failed.ask("analyze_stock", { query: "600519" })).structuredContent.code).toBe("timeout");
    expect(failed.points.refund).toHaveBeenCalledWith(KEY, 77);
    const unsaved = setup({ publish: vi.fn(async () => { throw new Error("db"); }) });
    expect((await unsaved.ask("analyze_stock", { query: "600519" })).isError).toBe(true);
    expect(unsaved.services.refundQuota).toHaveBeenCalledWith(KEY, 88);
    expect(unsaved.points.refund).toHaveBeenCalledWith(KEY, 77);
  });

  it("manages the watchlist and reads forecasts for free", async () => {
    const { points, services, ask } = setup();
    const list = (await ask("get_watchlist")).structuredContent;
    expect(list.stocks[0]).toMatchObject({ code: "600519.SH", close: 1485, changePct: 0.22 });
    const added = (await ask("add_to_watchlist", { query: "贵州茅台" })).structuredContent;
    expect(services.add).toHaveBeenCalledWith(KEY, "600519.SH", "贵州茅台");
    expect(added.added).toBe(true);
    await ask("remove_from_watchlist", { code: "600519.sh" });
    expect(services.remove).toHaveBeenCalledWith(KEY, "600519.SH");
    expect(points.charge).not.toHaveBeenCalled();
    const forecast = (await ask("get_watchlist_forecast")).structuredContent;
    expect(forecast.code).toBe("no_snapshot");
    expect(points.charge).not.toHaveBeenCalled();
  });

  it("reports a full watchlist and unknown stocks clearly", async () => {
    const full = setup({ add: vi.fn(async () => ({ ok: false, reason: "full", limit: 10 })) });
    expect((await full.ask("add_to_watchlist", { query: "600519" })).structuredContent.code).toBe("watchlist_full");
    const { StockNotFoundError } = await import("../api/_lib/technical-analysis/engine.js");
    const unknown = setup({ resolve: vi.fn(async () => { throw new StockNotFoundError("x"); }) });
    expect((await unknown.ask("resolve_stock", { query: "不存在" })).structuredContent.code).toBe("not_found");
  });
});
