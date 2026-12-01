// 事件看板（2026-12-01 自 lfjDashboard 事件看板20261130 移植）：登记表、公开快照裁剪、题材页摘要、成分股共用、接口路由。
import { readFileSync } from "node:fs";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { registerEvent, unregisterEvent, cleanIndexCode, cleanKeyword, THEME_INDEX_MAP } from "../api/_lib/events/registry.js";
import { publicEvents, summarizeEvents } from "../api/_lib/events/handler.js";
import { ALL_EVENTS } from "../api/_lib/events/config.js";

vi.mock("../api/_lib/short-emotion/wind-client.js", () => ({ callWindTool: vi.fn() }));
import { callWindTool } from "../api/_lib/short-emotion/wind-client.js";
import { fetchThemeValuation, fetchThemeStocks, loadSampleCache, exportSampleCache, calendarPhase } from "../api/_lib/events/engine.js";

const now = new Date("2026-12-01T08:00:00Z");

describe("登记表", () => {
  it("登记候选事件：用内置指数对照，拒绝重复与固定事件", () => {
    const first = registerEvent(null, { keyword: "储能" }, now);
    expect(first.ok).toBe(true);
    expect(first.event).toMatchObject({ id: "news-储能", indexCode: "884036.WI", startDate: "2026-12-01", source: "news" });
    expect(registerEvent(first.registry, { keyword: "储能" }, now).ok).toBe(false);
    expect(registerEvent(null, { keyword: ALL_EVENTS[0].theme }, now).ok).toBe(false);
  });
  it("没有对照的题材必须填写指数代码；格式不对的代码与名称都拒绝", () => {
    expect(registerEvent(null, { keyword: "脑机接口" }, now)).toMatchObject({ ok: false });
    expect(registerEvent(null, { keyword: "脑机接口", indexCode: "8841999.wi" }, now).event.indexCode).toBe("8841999.WI");
    expect(cleanIndexCode("x; rm -rf")).toBe("");
    expect(cleanKeyword("a b")).toBe("");
    expect(cleanKeyword("人形机器人")).toBe("人形机器人");
  });
  it("内置对照里每个指数代码只对应一个题材", () => {
    const codes = Object.values(THEME_INDEX_MAP).map((item) => item.indexCode);
    expect(new Set(codes).size).toBe(codes.length);
  });
  it("取消登记只删后台登记的事件", () => {
    const { registry } = registerEvent(null, { keyword: "储能" }, now);
    expect(unregisterEvent(registry, "news-储能", now)).toMatchObject({ ok: true, registry: { events: [] } });
    expect(unregisterEvent(registry, ALL_EVENTS[0].id, now).ok).toBe(false);
  });
});

describe("公开快照", () => {
  const snapshot = {
    day: "20261201", generatedAt: "2026-12-01T08:30:00Z",
    summary: { total: 3, byPhase: { spread: 1, land: 1, expect: 1, verify: 0 } },
    candidates: [{ keyword: "储能", heat: 60 }], errors: ["x 行情不可用"], registered: [],
    cards: [
      { id: "a", title: "AI 算力产业链", phase: { key: "spread", label: "发酵扩散", daysElapsed: 334 }, quote: { ok: true, changePct: 1.2 },
        valuation: { ok: true, pePercentile: 70, method: "口径", failed: 2, level: { key: "rich", label: "偏高" } },
        stocks: { ok: true, stocks: [{ code: "300308.SZ" }], method: "口径" }, news: { heat: 50, sentences: ["s"], reason: null } },
      { id: "b", title: "中央经济工作会议", endDate: "2026-12-20", phase: { key: "expect", label: "预期形成", daysToStart: 9 }, quote: { ok: false, reason: "RATE_LIMITED" }, valuation: { ok: false, reason: "Wind 额度", level: { key: "unknown" } }, stocks: { ok: false, reason: "Wind 额度不足" } },
      { id: "c", title: "固态电池", phase: { key: "land", label: "催化落地" }, quote: { ok: true, changePct: -0.5 } }
    ]
  };
  it("页面拿不到候选事件、错误明细与口径说明，也看不到供应商字样", () => {
    const data = publicEvents(snapshot);
    expect(data).not.toHaveProperty("candidates");
    expect(data).not.toHaveProperty("errors");
    const text = JSON.stringify(data);
    expect(text).not.toMatch(/口径|Wind|RATE_LIMITED/);
    expect(data.cards[0].valuation).toMatchObject({ ok: true, pePercentile: 70 });
    expect(data.cards[0].stocks.stocks).toHaveLength(1);
  });
  it("题材页摘要：落地 / 发酵中的事件与即将开幕的日历事件", () => {
    const summary = summarizeEvents(snapshot);
    expect(summary.active.map((item) => item.id)).toEqual(["a", "c"]);
    expect(summary.upcoming).toEqual([{ id: "b", title: "中央经济工作会议", daysToStart: 9 }]);
  });
});

describe("计算层", () => {
  beforeEach(() => { callWindTool.mockReset(); loadSampleCache({}); });
  const reply = (columns, rows) => ({ content: [{ type: "text", text: JSON.stringify({ data: { columns: columns.map((name) => ({ name })), rows } }) }] });

  it("估值与个股共用一份成分股名单与市值排序，并写入跨日缓存", async () => {
    callWindTool.mockImplementation(async (server, tool, params) => {
      if (tool === "search_stocks") return reply(["指数成份代码"], [["000001.SZ"], ["600000.SH"]]);
      if (/总市值/.test(params.question || "")) return reply(["Wind代码", "2026年12月01日总市值"], [["000001.SZ", 1], ["600000.SH", 2]]);
      return reply(["x"], []);
    });
    await Promise.all([fetchThemeValuation("884201.WI", { day: "20261201" }), fetchThemeStocks("884201.WI", { day: "20261201" })]);
    const searches = callWindTool.mock.calls.filter(([, tool]) => tool === "search_stocks");
    expect(searches).toHaveLength(1);
    expect(exportSampleCache()["884201.WI"]).toMatchObject({ day: "20261201", sample: ["600000.SH", "000001.SZ"] });
  });

  it("缓存 7 天内不再取成分股名单", async () => {
    loadSampleCache({ "884175.WI": { day: "20261127", codes: ["000001.SZ"], sample: ["000001.SZ"] } });
    callWindTool.mockResolvedValue(reply(["x"], []));
    await fetchThemeStocks("884175.WI", { day: "20261201" });
    expect(callWindTool.mock.calls.some(([, tool]) => tool === "search_stocks")).toBe(false);
  });

  it("日历事件按会期推进", () => {
    const event = ALL_EVENTS.find((item) => item.id === "ccwec-2026");
    expect(calendarPhase(event, "2026-12-01").phase).toBe("expect");
    expect(calendarPhase(event, "2026-12-12").phase).toBe("land");
  });
});

describe("接入", () => {
  const { rewrites } = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  it("/events 页面与 /api/events 接口", () => {
    expect(rewrites).toContainEqual({ source: "/events", destination: "/events/index.html" });
    expect(rewrites).toContainEqual({ source: "/api/events", destination: "/api/market-data?__se_board=events" });
  });
  it("工作流把后台输入放进环境变量，不直接拼进命令", () => {
    const yml = readFileSync(new URL("../.github/workflows/events.yml", import.meta.url), "utf8");
    const run = yml.slice(yml.indexOf("- name: Fetch and build"), yml.indexOf("- name: Publish data"));
    expect(run.split("run: |")[1]).not.toMatch(/\$\{\{/);
  });
});
