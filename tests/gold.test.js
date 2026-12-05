// 金价看板（api/_lib/gold/compute.js）：用合成日线验证回归、预测冻结与对照、内外价差拆分。
import { describe, it, expect } from "vitest";
import { buildGold, freezeForecast, freezeWeekly, ols, normalCdf, weekKey, premiumSeries, nightQuote, trackForecasts, summarizeGold, realizedSigma, directionOf, OZ_GRAMS } from "../api/_lib/gold/compute.js";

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

  it("方向：45%–55% 之间为方向不明；区间宽度取金价实际 4 周波动", () => {
    expect(directionOf(0.56)).toBe("上涨");
    expect(directionOf(0.53)).toBe("方向不明");
    expect(directionOf(0.44)).toBe("下跌");
    const series = synthetic();
    const sigma = realizedSigma(series.comex);
    const { snapshot } = buildGold({ series });
    expect(snapshot.model.sigmaPct).toBeCloseTo(sigma * 100, 1);
    // 大概率区间（50%）：上下沿各约 0.67 倍标准差
    expect(Math.log(snapshot.model.high / snapshot.model.mean)).toBeCloseTo(0.6745 * sigma, 2);
    expect(snapshot.forecast.path.length).toBeGreaterThan(0);
  });

  it("因子敏感度：散点、近半年与近一年拟合、情景表；默认选近半年相关性最强的因子", () => {
    const { snapshot } = buildGold({ series: synthetic() });
    const sens = snapshot.sensitivity;
    expect(sens.factors.map((f) => f.key)).toEqual(["realYield", "dxy", "brent"]);
    const dxy = sens.factors.find((f) => f.key === "dxy");
    expect(dxy.points.length).toBeGreaterThan(50);
    expect(dxy.points.filter((p) => p.recent).length).toBe(26);
    // 合成数据里美元走强压金价：斜率为负
    expect(dxy.year.slope).toBeLessThan(0);
    expect(dxy.scenarios.map((s) => s.shock)).toEqual(["-2%", "-1%", "+1%", "+2%"]);
    expect(dxy.scenarios[3].pct).toBeLessThan(0);
    const best = sens.factors.reduce((a, b) => (Math.abs(b.recent.r) > Math.abs(a.recent.r) ? b : a));
    expect(sens.defaultKey).toBe(best.key);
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

  it("一期一份、不重叠：上一份未到期时下周不再固化，到期后才固化下一份；带出今日预期范围与天数", () => {
    const first = buildGold({ series: synthetic(), generatedAt: "2026-11-28T00:00:00Z" });
    const active = first.forecasts[0];
    const nextWeek = freezeForecast(first.forecasts, { ready: true, week: "2026-11-30", day: "2026-12-01" }, "x");
    expect(nextWeek).toHaveLength(1);
    const matured = freezeForecast(first.forecasts, { ready: true, week: "2026-12-21", day: active.targetDate, price: 1, mean: 1, low: 1, high: 1, pUp: 0.5 }, "x");
    expect(matured).toHaveLength(2);
    const f = first.snapshot.forecast;
    expect(f.rangeLow).toBeLessThan(f.rangeHigh);
    expect(f.inRange).toBe(f.status === "inline");
    expect(f.daysElapsed + f.daysLeft).toBe(28);
    expect(summarizeGold(first.snapshot).forecast).toMatchObject({ targetDate: active.targetDate, pUp: active.pUp });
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

  it("1 周预测：周一/二固化一份到下周一，同周不重复，周中不补算；本期内各周对照偏移", () => {
    const mon = buildGold({ series: synthetic(560, { end: "2026-11-30" }), generatedAt: "2026-11-30T23:50:00Z" });
    expect(mon.weekly).toHaveLength(1);
    expect(mon.weekly[0]).toMatchObject({ id: "2026-11-30", startDate: "2026-11-30", targetDate: "2026-12-07" });
    expect(mon.weekly[0].low).toBeLessThan(mon.weekly[0].mean);
    expect(mon.weekly[0].high).toBeGreaterThan(mon.weekly[0].mean);
    expect(mon.snapshot.weekly.items).toHaveLength(1);
    expect(mon.snapshot.weekly.items[0].matured).toBe(false);
    expect(mon.snapshot.weekly.backtestHitRate).toBeGreaterThan(0);

    // 周三再跑：不重复固化，路径照旧
    const wed = buildGold({ series: synthetic(560, { end: "2026-12-02" }), forecasts: mon.forecasts, weekly: mon.weekly, generatedAt: "2026-12-02T23:50:00Z" });
    expect(wed.weekly).toEqual(mon.weekly);
    // 周中第一次上线：当周不补算
    expect(buildGold({ series: synthetic(560, { end: "2026-12-02" }), generatedAt: "2026-12-02T23:50:00Z" }).weekly).toEqual([]);

    // 下周二：固化第 2 周；第 1 周到期，按目标日收盘判定命中与偏移
    const tue = buildGold({ series: synthetic(560, { end: "2026-12-08" }), forecasts: wed.forecasts, weekly: wed.weekly, generatedAt: "2026-12-08T23:50:00Z" });
    expect(tue.weekly.map((item) => item.id)).toEqual(["2026-11-30", "2026-12-07"]);
    expect(tue.weekly[1]).toMatchObject({ startDate: "2026-12-08", targetDate: "2026-12-14" });
    const [first, second] = tue.snapshot.weekly.items;
    expect(first).toMatchObject({ matured: true, actualDate: "2026-12-07" });
    expect(typeof first.hit).toBe("boolean");
    expect(Number.isFinite(first.deviationPct)).toBe(true);
    expect(second.matured).toBe(false);
    // 首页卡片只带 4 周预测
    expect(summarizeGold(tue.snapshot)).not.toHaveProperty("weekly");
    expect(freezeWeekly([], { ready: false }, "x")).toEqual([]);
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
  it("周末：国内金价用周五夜盘收盘价（周六 02:30），内外价差最后一行同步替换；日线、模型、预测不受影响", () => {
    const series = synthetic(560, { end: "2026-12-04" });
    const friday = series.au9999.at(-1);
    expect(friday.d).toBe("2026-12-04");
    expect(nightQuote(series.au9999, null)).toBe(null);
    expect(nightQuote(series.au9999, { d: "2026-12-04", c: 800 })).toBe(null); // 不晚于最后一根已收盘 K 线，不算夜盘
    const night = { au9999: { d: "2026-12-07", c: friday.c * 1.03 }, shfe: { d: "2026-12-07", c: series.shfe.at(-1).c * 1.03 } };
    const base = buildGold({ series, generatedAt: "2026-12-05T00:00:00.000Z" }).snapshot;
    const { snapshot } = buildGold({ series, night, generatedAt: "2026-12-05T00:00:00.000Z" });
    expect(base.price.au9999.session).toBeUndefined();
    expect(snapshot.price.au9999).toMatchObject({ day: "2026-12-04", session: "night", asOf: "2026-12-05T02:30:00+08:00" });
    expect(snapshot.price.au9999.price).toBeCloseTo(friday.c * 1.03, 1);
    expect(snapshot.price.au9999.chg).toBeCloseTo(3, 1);
    expect(snapshot.price.shfe.session).toBe("night");
    expect(snapshot.meta.auDate).toBe("2026-12-04");
    const last = snapshot.premium.at(-1);
    expect(last).toMatchObject({ d: "2026-12-04", night: true });
    expect(last.au).toBeCloseTo(friday.c * 1.03, 1);
    expect(snapshot.premium.at(-2)).toEqual(base.premium.at(-2));
    expect(snapshot.premium.at(-2).night).toBeUndefined();
    expect(snapshot.model).toEqual(base.model);
    expect(snapshot.forecast).toEqual(base.forecast);
    expect(series.au9999.at(-1)).toEqual(friday); // 不改动日线
  });
});
