// @vitest-environment node
// Wind 的交易时间偶尔换成 ISO 写法：不得被当成「行情时间缺失」而丢掉整次更新（2026-12-17、12-28、12-29 的 10:02 都没存入）。
import { vi } from "vitest";
import { latestQuoteTime, normalizeQuoteTime } from "../api/_lib/short-emotion/engine.js";

vi.mock("../api/_lib/short-emotion/mock-wind.js", async (original) => {
  const actual = await original();
  const iso = (value) => JSON.parse(JSON.stringify(value).replace(/(\d{4})(\d{2})(\d{2}) (\d{2}:\d{2}:\d{2})/g, "$1-$2-$3T$4.000+08:00"));
  return { ...actual, mockWindResult: (...args) => iso(actual.mockWindResult(...args)) };
});

const bj = (date, time) => new Date(`${date}T${time}:00+08:00`);

describe("行情时间写法", () => {
  afterEach(() => vi.useRealTimers());

  it("两种写法统一，混用时仍取最晚的", () => {
    expect(normalizeQuoteTime("2026-12-29T10:02:18.000+08:00")).toBe("20261229 10:02:18");
    expect(normalizeQuoteTime("20261229 10:02:18")).toBe("20261229 10:02:18");
    expect(normalizeQuoteTime(null)).toBeNull();
    expect(latestQuoteTime({ "交易时间": "2026-12-29T10:02:18.000+08:00" }, [{ tradeTime: "20261229 10:01:59" }])).toBe("20261229 10:02:18");
  });

  it("上一份是空格写法、这次是 ISO 写法：照常更新", async () => {
    process.env.WIND_MOCK = "1";
    delete process.env.SUPABASE_URL;
    const { runScheduledRefresh } = await import("../api/_lib/short-emotion/service.js");
    const { getStore } = await import("../api/_lib/short-emotion/store.js");
    const store = getStore("cn");
    await store.kvSet("emotion:latest", { quoteTime: "20261229 09:32:49", score: 44 });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(bj("2026-12-29", "10:02"));
    const result = await runScheduledRefresh({ now: bj("2026-12-29", "10:02") });
    expect(result.errors.join()).not.toContain("行情时间回退");
    expect(result.ran).toContain("emotion");
    expect((await store.kvGet("emotion:latest")).value.quoteTime).toMatch(/^20261229 10:02/);
  });
});
