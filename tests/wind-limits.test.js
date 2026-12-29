// Wind 取数上限：单次运行的调用次数、超过 50KB 的记录、失败原因。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as wind from "../api/_lib/short-emotion/wind-client.js";
import { WIND_TARGET_BYTES, maxWindCalls, windTaskName, windUsageLine } from "../api/_lib/short-emotion/wind-limits.js";
import { mergeWindUsage } from "../api/_lib/short-emotion/service.js";

const body = (result) => `data: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result })}\n\n`;
const text = (value) => ({ content: [{ type: "text", text: value }] });

describe("Wind 取数上限", { timeout: 30_000 }, () => {
  beforeEach(() => {
    wind.resetWindCallStats(); wind.resetWindSessions(); wind.resetWindCallLimit();
    vi.stubEnv("WIND_MOCK", ""); vi.stubEnv("WIND_API_KEY", "limit-key");
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); wind.resetWindCallLimit(); });
  const stub = (respond) => vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    const { method } = JSON.parse(init.body);
    return method === "initialize" ? new Response(body({})) : respond();
  }));
  const call = () => wind.callWindTool("stock_data", "search_stocks", { question: "q" });

  it("达到次数上限后不再发出请求", async () => {
    vi.stubEnv("WIND_MAX_CALLS", "2");
    stub(() => new Response(body(text("ok"))));
    await call(); await call();
    const sent = fetch.mock.calls.length;
    await expect(call()).rejects.toMatchObject({ code: "CALL_LIMIT" });
    expect(fetch.mock.calls.length).toBe(sent);
    expect(wind.windCallStats()).toMatchObject({ total: 2, blocked: 1, failures: { CALL_LIMIT: 1 } });
  });

  it("记录超过 50KB 的调用与失败原因，并累计到每日用量", async () => {
    stub(() => new Response(body(text("x".repeat(WIND_TARGET_BYTES + 1)))));
    await call();
    stub(() => new Response("busy", { status: 503 }));
    await expect(call()).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    const stats = wind.windCallStats();
    expect(stats).toMatchObject({ overTarget: 1, failed: 1, failures: { NETWORK_ERROR: 1 } });
    expect(windUsageLine(stats, 10)).toMatch(/调用 2 次（上限 10）.*超过 50KB 1 次；失败 1 次（NETWORK_ERROR 1）/);
    const day = mergeWindUsage(mergeWindUsage(null, stats, "a"), stats, "b");
    expect(day).toMatchObject({ failed: 2, overTarget: 2, failures: { NETWORK_ERROR: 2 } });
  });

  it("只限制数据任务，网站接口不受影响", () => {
    expect(windTaskName(["node", "/x/scripts/events/refresh.mjs"])).toBe("events");
    expect(windTaskName(["node", "/x/scripts/dev-server.mjs"])).toBeNull();
    expect(maxWindCalls("events", {})).toBe(600);
    expect(maxWindCalls(null, {})).toBe(Infinity);
    expect(maxWindCalls("events", { WIND_MAX_CALLS: "0" })).toBe(Infinity);
  });
});
