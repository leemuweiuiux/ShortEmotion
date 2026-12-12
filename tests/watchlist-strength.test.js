import { describe, expect, it } from "vitest";
import { pickStrength, strengthFeatures, strengthScores, STRENGTH_HIT } from "../supabase/functions/exp-watchlist-daily/strength.js";
import { fetchIndustry, fetchIndustryPeers } from "../supabase/functions/exp-watchlist-daily/wind.js";

const day = (i) => new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10);
const series = (drift, n = 30, range = 0.02) => Array.from({ length: n }, (_, i) => {
  const close = 10 * (1 + drift) ** i;
  return { day: day(i), open: close, close, high: close * (1 + range / 2), low: close * (1 - range / 2), volume: 1000 };
});
const last = day(29);

describe("strength features", () => {
  it("needs a bar on the day and 20 sessions before it", () => {
    expect(strengthFeatures(series(0.01, 20), null, day(19))).toBeNull();
    expect(strengthFeatures(series(0.01).slice(0, 29), null, last)).toBeNull();
  });
  it("measures 5-day change, distance to the 20-day high, range and strength versus the sector", () => {
    const f = strengthFeatures(series(0.01), series(0.002), last);
    expect(f.r5).toBeCloseTo((1.01 ** 5 - 1) * 100, 6);
    expect(f.xs5).toBeCloseTo(f.r5 - (1.002 ** 5 - 1) * 100, 6);
    expect(f.hi20).toBeCloseTo(0, 6); // 今收盘恰好等于前 20 日最高价
    expect(f.rng).toBeCloseTo((1.01 / 0.99 - 1) * 100, 6);
    expect(strengthFeatures(series(0.01), null, last).xs5).toBeNull();
  });
});

describe("strength picks", () => {
  const sector = { code: "801083.SI", name: "元件" };
  const feats = new Map([
    ["000001.SZ", strengthFeatures(series(0.02), series(0.0), last)],
    ["000002.SZ", strengthFeatures(series(-0.01), series(0.0), last)],
    ["000003.SZ", strengthFeatures(series(0.0), series(0.0), last)],
    ["000004.SZ", strengthFeatures(series(0.03), series(0.0), last)],
    ["000005.SZ", null]
  ]);
  const scores = strengthScores(feats);
  const sectorOf = new Map([...feats.keys()].map((code) => [code, sector]));
  const names = new Map([["000001.SZ", "甲"], ["000004.SZ", "丁"]]);

  it("ranks stronger and calmer stocks higher and skips missing ones", () => {
    expect(scores.has("000005.SZ")).toBe(false);
    expect(scores.get("000004.SZ").score).toBeGreaterThan(scores.get("000001.SZ").score);
    expect(scores.get("000002.SZ").score).toBeLessThan(scores.get("000003.SZ").score);
  });
  it("picks the strongest watched stock, a stronger same-sector peer, and the weakest watched stock", () => {
    const picks = pickStrength(["000001.SZ", "000002.SZ", "000003.SZ"], scores, { sectorOf, names });
    expect(picks.main).toMatchObject({ code: "000001.SZ", name: "甲", hit: STRENGTH_HIT.main, sector });
    expect(picks.recommend).toMatchObject({ code: "000004.SZ", name: "丁", hit: STRENGTH_HIT.recommend });
    expect(picks.avoid.code).toBe("000002.SZ");
    expect(picks.main.reason).toMatch(/^近5日\+/);
  });
  it("only recommends a peer that beats the main pick, and gives no avoid pick for a single stock", () => {
    const picks = pickStrength(["000004.SZ"], scores, { sectorOf, names });
    expect(picks.recommend).toBeNull();
    expect(picks.avoid).toBeNull();
    const otherSector = new Map(sectorOf); otherSector.set("000004.SZ", { code: "801102.SI", name: "通信设备" });
    expect(pickStrength(["000001.SZ"], scores, { sectorOf: otherSector, names }).recommend).toBeNull();
    expect(pickStrength(["000005.SZ"], scores, { sectorOf, names })).toBeNull();
  });
});

describe("industry queries", () => {
  const reply = (columns, rows) => ({ content: [{ type: "text", text: JSON.stringify({ data: { data: [{ columns: columns.map((name) => ({ name })), rows }] } }) }] });
  it("reads the Shenwan level-2 industry and its index code", async () => {
    const call = async () => reply(["证券简称", "所属申万二级行业名称", "所属申万二级行业指数代码"], [["博敏电子", "元件", "801083.si"]]);
    expect(await fetchIndustry("603936.SH", { call })).toEqual({ code: "801083.SI", name: "元件" });
    expect(await fetchIndustry("603936.SH", { call: async () => reply(["证券简称"], [["x"]]) })).toBeNull();
  });
  it("keeps valid A-share peers in turnover order", async () => {
    const call = async (_s, _t, params) => {
      expect(params.question).toContain("申万二级行业为元件");
      return reply(["Wind代码", "证券简称"], [["002463.SZ", "沪电股份"], ["BAD", "x"], ["300476.SZ", "胜宏科技"]]);
    };
    expect(await fetchIndustryPeers("元件", 8, { call })).toEqual([{ code: "002463.SZ", name: "沪电股份" }, { code: "300476.SZ", name: "胜宏科技" }]);
  });
});
