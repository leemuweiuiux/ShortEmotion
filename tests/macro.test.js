// 宏观流动性看板（api/_lib/macro/compute.js）：三块判断、连续两个月确认、缺数据处理、页面与路由接线。
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { buildMacro, createView, summarizeMacro, inventoryStage, addMonth } from "../api/_lib/macro/compute.js";

const AT = "2026-12-10T14:00:00Z";
// 2020-01 至 2026-12 全部平稳；fn 可改某个指标的值
function flat(override = {}) {
  const base = { m1: 4, m2: 7, sf: 8, dr: 1.4, cn10: 1.6, us10: 4.5, us2: 4.2, cny: 6.8, pmi: 50, rev: 5, inv: 5, cpi: 0.5, uscpi: 3, uspmi: 52, dxy: 100 };
  const last = { m1: "202610", m2: "202610", sf: "202610", rev: "202610", inv: "202610", pmi: "202611", cpi: "202611", uscpi: "202611", uspmi: "202611" };
  const series = { fed: { "201512": 0.5, "202409": 5, "202509": 4.25 } };
  for (const [key, value] of Object.entries(base)) {
    series[key] = {};
    for (let m = "202001"; m <= (last[key] || "202612"); m = addMonth(m, 1)) {
      if (["rev", "inv"].includes(key) && m.endsWith("01")) continue; // 1 月不单独发布
      series[key][m] = override[key] ? override[key](m, value) : value;
    }
  }
  return series;
}
const block = (data, key) => data.blocks.find((item) => item.key === key);
// 从 from 起每月增加 step
const ramp = (from, step) => (m, v) => (m < from ? v : v + step * ((Number(m.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(m.slice(4)) - Number(from.slice(4)) + 1));

describe("宏观流动性：判断", () => {
  it("全部平稳时三块与整体都是中性", () => {
    const data = buildMacro({ series: flat(), generatedAt: AT });
    expect(data.overall.label).toBe("中性");
    expect(data.blocks.map((item) => item.label)).toEqual(["中性", "中性", "平稳"]);
    expect(data.history).toHaveLength(24);
    expect(data.overall.support).toEqual([]);
  });

  it("剪刀差收窄、社融回升 → 国内宽松；单看一个指标不够", () => {
    const both = buildMacro({ series: flat({ m1: ramp("202606", 0.5), sf: ramp("202606", 0.2) }), generatedAt: AT });
    expect(block(both, "domestic").label).toBe("宽松");
    expect(both.overall.support).toContain("社融增速回升");
    const single = buildMacro({ series: flat({ m1: ramp("202606", 0.5) }), generatedAt: AT });
    expect(block(single, "domestic").label).toBe("中性");
  });

  it("人民币贬值加利差走阔 → 外部偏紧；美联储一年内没动算不变", () => {
    const data = buildMacro({ series: flat({ us10: ramp("202606", 0.2), cny: ramp("202606", 0.06) }), generatedAt: AT });
    expect(block(data, "external").label).toBe("偏紧");
    expect(data.overall.pressure).toEqual(["中美利差走阔", "人民币贬值"]);
    expect(block(data, "external").items[0].tag).toBe("不变");
  });

  it("连续两个月同向才切换：只有当月变化时保持原状并提示迹象", () => {
    // 2026-12 才出现的利差与汇率变化
    const data = buildMacro({ series: flat({ us10: (m, v) => (m === "202612" ? v + 1 : v), cny: (m, v) => (m === "202612" ? v * 1.05 : v) }), generatedAt: AT });
    expect(block(data, "external").label).toBe("中性");
    expect(block(data, "external").hint).toBe("有转紧迹象");
  });

  it("缺数据：指标断更时该块与整体显示数据待更新，其余照常", () => {
    const series = flat();
    for (const m of Object.keys(series.sf)) if (m > "202607") delete series.sf[m];
    const data = buildMacro({ series, generatedAt: AT });
    expect(block(data, "domestic").label).toBe("数据待更新");
    expect(block(data, "external").label).toBe("中性");
    expect(data.overall).toMatchObject({ state: null, label: "数据待更新" });
    expect(() => buildMacro({ series: {}, generatedAt: AT })).not.toThrow();
  });

  it("M1、M2 发布不同步时取同一期计算剪刀差", () => {
    const series = flat();
    series.m1["202611"] = 9;
    const item = block(buildMacro({ series, generatedAt: AT }), "domestic").items[0];
    expect(item).toMatchObject({ value: -3, m: "202610" });
  });

  it("1 月工业数据不单独发布：经济周期不因此缺数据", () => {
    const series = flat();
    series.rev["202612"] = 5; series.inv["202612"] = 5; series.rev["202611"] = 5; series.inv["202611"] = 5; series.pmi["202612"] = 50; series.pmi["202701"] = 50; series.pmi["202702"] = 50;
    const view = createView(series);
    expect(view.signals.rev("202702")).toBe(0);
    expect(view.raw.cycle("202702")).toBe(0);
  });

  it("库存阶段：需求与库存的方向组合", () => {
    const stage = (rev, inv) => inventoryStage(createView(flat({ rev: ramp("202607", rev), inv: ramp("202607", inv) })), "202612");
    expect(stage(0.3, -0.3)).toBe("被动去库");
    expect(stage(0.3, 0.3)).toBe("主动补库");
    expect(stage(-0.3, 0.3)).toBe("被动补库");
    expect(stage(-0.3, -0.3)).toBe("主动去库");
  });

  it("卡片摘要不带图表与历史", () => {
    const summary = summarizeMacro(buildMacro({ series: flat(), generatedAt: AT }));
    expect(Object.keys(summary)).toEqual(["meta", "overall", "blocks"]);
    expect(summary.blocks[0]).not.toHaveProperty("items");
  });
});

describe("宏观流动性：页面与接线", () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  it("路由、登录限制、市场页卡片", () => {
    const vercel = JSON.parse(read("vercel.json"));
    const rewrites = Object.fromEntries(vercel.rewrites.map((r) => [r.source, r.destination]));
    expect(rewrites["/macro"]).toBe("/macro/index.html");
    expect(rewrites["/api/macro"]).toBe("/api/market-data?__se_board=macro");
    expect(read("middleware.js")).toContain('"/macro"');
    expect(read("public/funds/index.html")).toContain('id="macro-card"');
  });
  it("页面不出现数据来源与判断门槛，导出长图在前", () => {
    const html = read("public/macro/index.html");
    const js = read("public/macro/macro.js");
    expect(html + js).not.toMatch(/Wind|万得/);
    expect(js).not.toMatch(/103|2\.2/);
    expect(html).toContain("/shared/usage.js?v=");
    expect(html).toContain("不构成投资建议");
    expect(js.indexOf("<b>导出长图</b>")).toBeLessThan(js.indexOf("<b>导出小卡</b>"));
    expect(js).toMatch(/Escape[^\n]*closeGallery\(\)/);
  });
  it("取数只认固定代码：代码与名称都对得上才用", () => {
    const script = read("scripts/macro/refresh.mjs");
    expect(script).toContain("item.code === code && String(item.name).startsWith(name)");
    expect(script).not.toContain("question");
  });
});
