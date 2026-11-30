// 金价看板（api/_lib/gold/compute.js）：用合成日线验证回归、预测冻结与对照、内外价差拆分。
import { describe, it, expect } from "vitest";
import { buildGold, ols, normalCdf, weekKey, premiumSeries, trackForecasts, summarizeGold, OZ_GRAMS } from "../api/_lib/gold/compute.js";

// 生成工作日日线：金价由实际利率、美元、布油决定，叠加可复现的噪声
function synthetic(days = 560, { end = "2026-11-27" } = {}) {
  const series = { comex: [], au9999: [], shfe: [], cnh: [], cny: [], dxy: [], brent: [], realYield: [], ust2y: [] };
  let seed = 7;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const endTime = Date.parse(`${end}T00:00:00Z`);
  for (let i = days; i >= 0; i -= 1) {
    const date = new Date(endTime - i * 86_400_000);
    if ([0, 6].includes(date.getUTCDay())) continue;
    const d = date.toISOString().slice(0, 10);
    const t = days - i;
    const ry = 2 + Math.sin(t / 60) * 0.8 + rand() * 0.05;
    const dxy = 100 + Math.cos(t / 80) * 4 + rand() * 0.3;
    const brent = 80 + Math.sin(t / 45) * 10 + rand();
    const gold = Math.exp(8.3 - 0.12 * ry - 0.8 * Math.log(dxy / 100) + 0.1 * Math.log(brent / 80) + rand() * 0.02);
    const cnh = 6.65 + rand() * 0.02;
    series.comex.push({ d, c: gold });
    series.au9999.push({ d, c: (gold * cnh) / OZ_GRAMS * 1.002 });
    series.shfe.push({ d, c: (gold * cnh) / OZ_GRAMS * 1.004 });
    series.cnh.push({ d, c: cnh });
    series.cny.push({ d, c: cnh - 0.01 });
    series.dxy.push({ d, c: dxy });
    series.brent.push({ d, c: brent });
    series.realYield.push({ d, c: ry });
    series.ust2y.push({ d, c: ry + 1.8 });
  }
  return series;
}

describe("金价看板计算", () => {
  it("基础工具：回归、正态分布、周键", () => {
    const b = ols([[1, 1], [1, 2], [1, 3], [1, 4]], [3, 5, 7, 9]);
    expect(b[0]).toBeCloseTo(1, 6);
    expect(b[1]).toBeCloseTo(2, 6);
    expect(normalCdf(0)).toBeCloseTo(0.5, 4);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(weekKey("2026-11-27")).toBe("2026-11-23");
    expect(weekKey("2026-11-23")).toBe("2026-11-23");
  });

  it("历史足够时给出合理价、4 周概率与回测命中率，并冻结一版预测", () => {
    const { snapshot, forecasts } = buildGold({ series: synthetic(), generatedAt: "2026-11-28T00:00:00Z" });
    expect(snapshot.model.ready).toBe(true);
    expect(snapshot.model.pUp + snapshot.model.pDown).toBeCloseTo(1, 6);
    expect(snapshot.model.low).toBeLessThan(snapshot.model.mean);
    expect(snapshot.model.high).toBeGreaterThan(snapshot.model.mean);
    expect(snapshot.model.backtestSamples).toBeGreaterThan(10);
    // 合成金价由因子决定，合理价应贴近实际价
    expect(Math.abs(snapshot.model.deviationPct)).toBeLessThan(5);
    expect(forecasts).toHaveLength(1);
    expect(forecasts[0].id).toBe("2026-11-23");
    expect(snapshot.forecast.status).toBe("inline");
    const factorNames = snapshot.factors.map((item) => item.name);
    expect(factorNames).toEqual(["实际利率", "美元指数", "布油", "2 年期美债"]);
  });

  it("同一周再次运行不重复冻结；历史不足时模型不就绪但照常给出价格", () => {
    const first = buildGold({ series: synthetic(), generatedAt: "2026-11-28T00:00:00Z" });
    const again = buildGold({ series: synthetic(), forecasts: first.forecasts, generatedAt: "2026-11-28T03:00:00Z" });
    expect(again.forecasts).toHaveLength(1);
    const short = buildGold({ series: synthetic(120) });
    expect(short.snapshot.model.ready).toBe(false);
    expect(short.snapshot.price.comex.price).toBeGreaterThan(0);
    expect(summarizeGold(short.snapshot).model.ready).toBe(false);
  });

  it("到期预测按方向判定命中；未到期的按路径与区间判定偏离", () => {
    const comex = [{ d: "2026-10-01", c: 100 }, { d: "2026-10-29", c: 105 }, { d: "2026-11-02", c: 100 }, { d: "2026-11-10", c: 90 }];
    const base = { sigma: 0.03, coef: [0, 0, 0, 0], startX: [1, 0, 0, 0] };
    const forecasts = [
      { ...base, id: "2026-09-28", startDate: "2026-10-01", startPrice: 100, targetDate: "2026-10-29", mean: 103, low: 100, high: 106, pUp: 0.7 },
      { ...base, id: "2026-11-02", startDate: "2026-11-02", startPrice: 100, targetDate: "2026-11-30", mean: 101, low: 98, high: 104, pUp: 0.6 }
    ];
    const result = trackForecasts(forecasts, comex, [1, 0, 0, 0]);
    expect(result.history[0]).toMatchObject({ hit: true, inBand: true, actual: 105 });
    expect(result.hitRate).toBe(1);
    // 因子没变、价格大幅低于路径 → 机会
    expect(result.active).toMatchObject({ status: "below", signal: "机会" });
    // 因子同向转弱解释了下跌 → 前提变化（风险）
    const drift = trackForecasts([{ ...forecasts[1], coef: [0, 1, 0, 0] }], comex, [1, -0.2, 0, 0]);
    expect(drift.active).toMatchObject({ status: "premise", signal: "风险" });
  });

  it("内外价差：总溢价 ≈ 黄金供需溢价 + 汇率分歧", () => {
    const series = {
      comex: [{ d: "2026-11-27", c: 3681.1 }],
      au9999: [{ d: "2026-11-27", c: 790 }],
      cnh: [{ d: "2026-11-27", c: 6.66 }],
      cny: [{ d: "2026-11-26", c: 6.65 }]
    };
    const [row] = premiumSeries(series);
    expect(row.comexCny).toBeCloseTo((3681.1 * 6.66) / OZ_GRAMS, 1);
    expect(row.supply).toBeCloseTo(row.premium, 2);
    expect(row.total).toBeCloseTo(row.supply + row.fxGap, 1);
  });
});
