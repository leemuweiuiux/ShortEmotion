// 金价预测范围（api/_lib/gold/outlook.js）：起点、范围随时间与波动变化、定了不改、一周一次、现货接续、情景。
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { buildOutlook, applyOutlook, summarizeGold, goldSeries, dailyVol, multiple, weekdays, drivers } from "../api/_lib/gold/outlook.js";
import { addDays } from "../api/_lib/gold/compute.js";
import { withRetry, RETRY_WAITS } from "../scripts/gold/retry.mjs";

// 工作日日线：每天按固定幅度上下波动；scale 放大波动，drift 为每日漂移
function daily(from, to, { start = 3600, amp = 0.015, drift = 0, jump = {} } = {}) {
  const rows = [];
  let c = start;
  let k = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) continue;
    c *= Math.exp((k % 2 ? -amp : amp) + drift);
    if (jump[d]) c = jump[d];
    rows.push({ d, c });
    k += 1;
  }
  return rows;
}
const END = "2026-12-09";
const series = (to = END, opt) => ({ spot: daily("2024-12-02", to, opt), comex: daily("2024-12-02", to, { ...opt, start: 3700 }) });

describe("金价预测：范围", () => {
  it("4 周一期从 11/30 起算，中间线为起点价，范围随时间张开", () => {
    const { month } = buildOutlook(series());
    expect(month).toMatchObject({ startDate: "2026-11-30", targetDate: "2026-12-28", daysElapsed: 9, daysLeft: 19 });
    const width = month.fan.map((f) => f.high / f.low);
    expect(month.fan).toHaveLength(21);
    width.slice(1).forEach((w, i) => expect(w).toBeGreaterThan(width[i]));
    expect(Math.sqrt(month.low * month.high)).toBeCloseTo(month.startPrice, 0);
    expect(month.fan.at(-1).high).toBe(month.high);
  });

  it("满 28 天换下一期，上一期记下是否落在范围内", () => {
    const next = buildOutlook(series("2026-12-29"));
    expect(next.month.startDate).toBe("2026-12-28");
    expect(next.history).toHaveLength(1);
    expect(next.history[0]).toMatchObject({ startDate: "2026-11-30", targetDate: "2026-12-28", inBand: true });
  });

  it("定了不改：之后的价格变化不影响已定的范围", () => {
    const a = buildOutlook(series("2026-12-08"));
    const b = buildOutlook(series("2026-12-10", { jump: { "2026-12-09": 5000 } }));
    expect([b.month.low, b.month.high]).toEqual([a.month.low, a.month.high]);
    expect([b.week.core, b.week.band]).toEqual([a.week.core, a.week.band]);
    expect(b.month.status).toBe("above");
  });

  it("1 周：周一到下周一，核心区比可能区窄；行情越大范围越宽", () => {
    const { week } = buildOutlook(series());
    expect(week).toMatchObject({ startDate: "2026-12-07", targetDate: "2026-12-14", matured: false });
    expect(week.core.low).toBeGreaterThan(week.band.low);
    expect(week.core.high).toBeLessThan(week.band.high);
    expect(buildOutlook(series(END, { amp: 0.03 })).week.band.pct).toBeGreaterThan(week.band.pct * 1.5);
  });

  it("一周只算一次：周中任何一天看到的都是周一那份，只有偏移在变；到期后换下一份", () => {
    const mid = ["2026-12-08", "2026-12-09", "2026-12-11"].map((d) => buildOutlook(series(d)).week);
    for (const week of mid) {
      expect(week).toMatchObject({ startDate: "2026-12-07", core: mid[0].core, band: mid[0].band, startPrice: mid[0].startPrice });
      expect(week).not.toHaveProperty("now");
      expect(week.offsetPct).toBeCloseTo((week.actual / week.startPrice - 1) * 100, 1);
    }
    const matured = buildOutlook(series("2026-12-14"));
    expect(matured.weeks[1]).toMatchObject({ id: "2026-12-07", matured: true, actualDate: "2026-12-14" });
    expect(matured.weeks[1].offsetPct).toBeCloseTo((matured.weeks[1].actual / matured.weeks[1].startPrice - 1) * 100, 1);
    expect(matured.week.startDate).toBe("2026-12-14");
    expect(matured.record.weeks).toBe(2);
    // 对照图要用到每一周的范围
    expect(matured.weeks.every((w) => w.fan.length > 1)).toBe(true);
  });

  it("周一休市时用周二收盘当起点", () => {
    const s = series();
    s.spot = s.spot.filter((r) => r.d !== "2026-12-07");
    expect(buildOutlook(s).week).toMatchObject({ startDate: "2026-12-08", targetDate: "2026-12-14" });
  });

  it("现货比 COMEX 旧时用 COMEX 涨跌幅接上；没有现货退回 COMEX；数据太少不给预测", () => {
    const s = series();
    s.spot = s.spot.filter((r) => r.d <= "2026-12-04");
    const { rows, name } = goldSeries(s);
    expect(name).toBe("现货黄金");
    expect(rows.at(-1).d).toBe(END);
    const at = (list, d) => list.find((r) => r.d === d).c;
    expect(rows.at(-1).c / at(rows, "2026-12-04")).toBeCloseTo(at(s.comex, END) / at(s.comex, "2026-12-04"), 8);
    expect(goldSeries({ comex: s.comex }).name).toBe("COMEX 黄金");
    expect(buildOutlook({ spot: [], comex: s.comex.slice(-50) })).toBeNull();
    expect(buildOutlook({})).toBeNull();
  });

  it("工具：工作日数、倍数、波动只看当天及之前", () => {
    expect(weekdays("2026-12-07", "2026-12-14")).toBe(5);
    expect(weekdays("2026-12-04", "2026-12-07")).toBe(1);
    expect(multiple("band", 20)).toBe(1.44);
    expect(multiple("core", 3)).toBeGreaterThan(multiple("core", 1));
    const s = series().spot;
    expect(dailyVol(s, "2026-11-30")).toBe(dailyVol(s.filter((r) => r.d <= "2026-11-30"), "2026-11-30"));
  });
});

describe("金价预测：情景与并入快照", () => {
  // 金价由实际利率与美元决定
  const driven = () => {
    const spot = []; const realYield = []; const dxy = [];
    daily("2024-06-03", END).forEach(({ d }, i) => {
      const r = 2 + Math.sin(i / 23) * 0.4; const u = 100 + Math.cos(i / 31) * 3;
      realYield.push({ d, c: r }); dxy.push({ d, c: u });
      spot.push({ d, c: 3600 * Math.exp(-0.08 * r - 1.5 * Math.log(u / 100)) * (1 + (i % 2 ? 0.004 : -0.004)) });
    });
    return { spot, comex: spot, realYield, dxy };
  };
  it("利率、美元上升压低金价：情景方向正确，本期涨跌可拆解", () => {
    const s = driven();
    const d = drivers(s, goldSeries(s).rows);
    expect(d.perRate).toBeCloseTo(-8, 0);
    expect(d.perUsd).toBeCloseTo(-1.5, 0);
    const o = buildOutlook(s);
    expect(o.scenarios.map((x) => x.key)).toEqual(["dxy", "realYield"]);
    expect(o.scenarios[0].items.find((x) => x.shock === "+1%").pct).toBeLessThan(0);
    expect(o.month.explainedPct + o.month.otherPct).toBeCloseTo(o.month.movePct, 0);
  });
  it("关系不合常理时不给情景", () => {
    const s = driven();
    s.dxy = s.dxy.map(({ d, c }) => ({ d, c: 10000 / c }));
    expect(buildOutlook(s).scenarios.map((x) => x.key)).not.toContain("dxy");
  });
  it("快照去掉合理价、方向概率与油价；摘要给卡片与 MCP；缺日线时仍有价格", () => {
    const s = driven();
    const old = { meta: { generatedAt: "x" }, price: { comex: { price: 1 }, au9999: { price: 800, day: END } }, model: { ready: true }, forecast: {}, weekly: {}, fairSeries: [], history: [], premium: [{ d: END, total: 1 }],
      factors: [{ key: "realYield", change4w: 0.1 }, { key: "brent" }, { key: "ust2y", impact4w: null }], sensitivity: { factors: [{ key: "dxy", recent: { r: -0.5 } }, { key: "brent" }] } };
    const next = applyOutlook(old, { series: { ...s, au9999: [], cnh: [], cny: [] } });
    for (const key of ["model", "forecast", "weekly", "fairSeries"]) expect(next).not.toHaveProperty(key);
    expect(next.factors.map((f) => f.key)).toEqual(["realYield", "ust2y"]);
    expect(next.factors[0].impact4w).toBeLessThan(0);
    expect(next.sensitivity.factors.map((f) => f.key)).toEqual(["dxy"]);
    const sum = summarizeGold(next);
    expect(sum.price.gold.name).toBe("现货黄金");
    expect(sum.month).not.toHaveProperty("fan");
    expect(sum.week.band.low).toBeLessThan(sum.week.core.low);
    // 4 周以核心区为主（2026-12-11）：核心区比可能区窄，并给出是否在核心区
    expect(sum.month.core.low).toBeGreaterThan(sum.month.low);
    expect(sum.month.core.high).toBeLessThan(sum.month.high);
    expect(sum.month.core.pct).toBeLessThan(sum.month.band?.pct ?? next.outlook.month.pct);
    expect(typeof sum.month.inCore).toBe("boolean");
    expect(next.outlook.month.fan.at(-1)).toHaveProperty("coreLow");
    const bare = summarizeGold(applyOutlook(old, { series: {} }));
    expect(bare).toMatchObject({ month: null, week: null, price: { gold: { price: 1 } } });
  });
});

describe("金价预测：页面", () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  it("页面与卡片不再出现合理价、涨跌概率、大概率区间", () => {
    for (const path of ["public/gold/index.html", "public/gold/gold.js"]) expect(read(path), path).not.toMatch(/合理价|大概率区间|4 周上涨|命中率|油价/);
    expect(read("public/funds/index.html")).toContain('id="gold-home-week"');
    expect(read("public/funds/index.html")).not.toContain("gold-home-up");
  });
  it("取数：现货金与经济数据按固定代码", () => {
    const script = read("scripts/gold/refresh.mjs");
    expect(script).toContain("SPTAUUSDOZ.IDC");
    for (const code of ["G0005428", "G0000887", "M0067855"]) expect(script).toContain(code);
  });
});

describe("金价取数：失败自动重试", () => {
  const run = (results, options = {}) => {
    const waited = [];
    let calls = 0;
    const task = async () => { const r = results[Math.min(calls, results.length - 1)]; calls += 1; if (r instanceof Error) throw r; return r; };
    return withRetry(task, { sleep: async (ms) => { waited.push(ms); }, ...options }).then((value) => ({ value, calls, waited }), (error) => ({ error, calls, waited }));
  };
  it("第一次就成功不重试；偶发失败隔几秒再取到", async () => {
    expect(await run(["ok"])).toEqual({ value: "ok", calls: 1, waited: [] });
    expect(await run([new Error("未获取到有效行情数据"), "ok"])).toEqual({ value: "ok", calls: 2, waited: [RETRY_WAITS[0]] });
  });
  it("最多多试两次，仍失败就放弃并带出原因", async () => {
    const result = await run([new Error("未获取到有效行情数据")]);
    expect(result).toMatchObject({ calls: 3, waited: RETRY_WAITS });
    expect(result.error.message).toBe("未获取到有效行情数据");
  });
  it("额度用完、密钥或参数不对时不重试", async () => {
    for (const code of ["QUOTA_ERROR", "AUTH_ERROR", "PARAM_VALIDATION_ERROR"]) {
      expect((await run([Object.assign(new Error("x"), { code })])).calls, code).toBe(1);
    }
  });
  it("所有 Wind 调用都走重试，日线为空也算失败", () => {
    const script = readFileSync(new URL("../scripts/gold/refresh.mjs", import.meta.url), "utf8");
    expect(script.match(/callWindTool\(/g)).toHaveLength(1);
    expect(script).toContain("日线为空");
  });
});
