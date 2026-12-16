import { describe, expect, it } from "vitest";
import { conceptsFrom, fetchProfile, industryFrom, profileStale } from "../api/_lib/watchlist/profile.js";
import { scheduledDashboard } from "../api/_lib/watchlist/service.js";
import { verdictOf } from "../api/_lib/decision/handler.js";

const table = (columns, row) => ({ data: [{ columns: columns.map((name) => ({ name })), rows: [row] }] });

describe("关注页关联板块", () => {
  it("取申万二级行业与业务概念", () => {
    expect(industryFrom(table(["证券代码", "所属申万二级行业名称"], ["688981.SH", "半导体(申万)"]))).toBe("半导体");
    expect(conceptsFrom(table(["所属概念板块"], ["存储芯片概念;融资融券;国产芯片指数"]))).toEqual(expect.arrayContaining(["存储芯片", "国产芯片"]));
  });
  it("两项都取不到时返回 null", async () => {
    expect(await fetchProfile("600000.SH", { call: async () => ({ data: [] }) })).toBeNull();
  });
  it("30 天后过期，空结果隔天重取", () => {
    expect(profileStale(undefined)).toBe(true);
    expect(profileStale({ checked: "2026-12-01" }, "2026-12-16")).toBe(false);
    expect(profileStale({ checked: "2026-11-01" }, "2026-12-16")).toBe(true);
    expect(profileStale({ checked: "2026-12-15", empty: true }, "2026-12-16")).toBe(true);
  });
  it("关注列表带出 sectors", () => {
    const out = scheduledDashboard({ stocks: [{ code: "688981.SH", name: "中芯国际", profile: { industry: "半导体", concepts: ["国产芯片"] } }], forecasts: [], outcomes: [] });
    expect(out.stocks[0].sectors).toEqual({ industry: "半导体", concepts: ["国产芯片"] });
  });
});

describe("决策 summary 的温度与风险", () => {
  it("从决策结论块读分数", () => {
    expect(verdictOf('<div class="verdict v-ok"><div class="body"></div><div class="score"><div class="n">32</div><div class="u">综合风险度</div></div></div>')).toEqual({ level: "ok", score: 32 });
    expect(verdictOf("")).toBeNull();
  });
});
