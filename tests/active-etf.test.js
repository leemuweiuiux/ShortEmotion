import { describe, expect, it } from "vitest";
import { parsePcf, diffHoldings, buildActiveEtf, summarizeActiveEtf, marketOf } from "../api/_lib/active-etf/compute.js";
import { BENCH } from "../api/_lib/active-etf/signals.js";

const pcf = ({ date = "2026-12-14", unit = "3000000", rows = [] } = {}) => `
                                                  价值优选主动ETF富国申购赎回清单
                                               ( ${date} )
 基本信息
                                        基金名称：  价值优选主动ETF富国
                                基金管理公司名称：  富国基金管理有限公司
                                        基金代码：  158901
                              最小申购、赎回单位：  ${unit}份
                        全部申购赎回组合证券只数：  ${rows.length + 1}只(含"159900"证券)
 组合信息内容
 证券代码                             证券简称                                股份数量    现金替代标志
${rows.map(([code, name, shares, flag = "允许"]) => ` ${code}                               ${name}                                  ${shares}         ${flag}               34.00%`).join("\n")}
 159900                               申赎现金                                      0         必须               0.00%
`;

describe("主动ETF清单解析", () => {
  it("读出基金信息与成份股，跳过现金占位、去掉简称里的空格", () => {
    const parsed = parsePcf(pcf({ rows: [["000002", "万 科A", "1,900"], ["600019", "宝钢股份", "2,300", "必须"]] }));
    expect(parsed).toMatchObject({ code: "158901", date: "20261214", unit: 3000000, activeName: true, complete: true });
    expect(parsed.rows).toEqual({ "000002.SZ": 1900, "600019.SH": 2300 });
    expect(parsed.names["000002.SZ"]).toBe("万科A");
    expect(parsed.mustCash).toEqual(["600019.SH"]);
  });
  it("只数对不上时标记不完整", () => {
    const text = pcf({ rows: [["000001", "平安银行", "100"]] }).replace("2只(含", "5只(含");
    expect(parsePcf(text).complete).toBe(false);
  });
  it("市场后缀", () => {
    expect([marketOf("688981"), marketOf("300750"), marketOf("000001"), marketOf("830799")]).toEqual(["SH", "SZ", "SZ", "BJ"]);
  });
});

describe("主动ETF调仓计算", () => {
  const day = (unit, rows) => ({ unit, rows });
  it("新进、清仓、加减仓；小于 2% 不算，最小申赎单位调整不算", () => {
    const from = day(3_000_000, { "A.SZ": 1000, "B.SZ": 1000, "C.SZ": 1000, "D.SZ": 1000 });
    const to = day(3_000_000, { "A.SZ": 1200, "B.SZ": 990, "C.SZ": 800, "E.SZ": 500 });
    expect(diffHoldings(from, to)).toEqual([
      { code: "A.SZ", kind: "add", pct: 0.2 }, { code: "C.SZ", kind: "cut", pct: -0.2 }, { code: "D.SZ", kind: "exit" }, { code: "E.SZ", kind: "new" }
    ]);
    expect(diffHoldings(day(3_000_000, { "A.SZ": 3000 }), day(1_000_000, { "A.SZ": 1000 }))).toEqual([]);
  });
  it("快照：风格标签、各基金调仓、共同持有与卡片摘要", () => {
    const history = {
      funds: { "158902": { name: "红利智选主动ETF大成" }, "158903": { name: "价值主动ETF鹏华" }, "158908": { name: "均衡量化主动ETF天弘" } },
      names: { "X.SZ": "某股" },
      days: {
        "20261211": { "158902": day(1e6, { "X.SZ": 1000 }), "158903": day(1e6, { "X.SZ": 1000 }), "158908": day(1e6, { "X.SZ": 1000 }) },
        "20261214": { "158902": day(1e6, { "X.SZ": 1500 }), "158903": day(1e6, { "X.SZ": 1000 }), "158908": day(1e6, { "X.SZ": 800 }) }
      }
    };
    const { snapshot } = buildActiveEtf({ history, generatedAt: "2026-12-14T01:00:00Z" });
    expect(snapshot.funds.map((f) => [f.code, f.style, f.method])).toEqual([["158902", "红利", "主观"], ["158903", "价值", "主观"], ["158908", "均衡", "量化"]]);
    expect(snapshot.periods.find((p) => p.key === "d1").active).toBe(2);
    expect(snapshot.holdings[0]).toMatchObject({ code: "X.SZ", funds: ["158902", "158903", "158908"] });
    expect(summarizeActiveEtf(snapshot)).toMatchObject({ fundCount: 3, todayActive: 2 });
  });
});

describe("主动ETF调仓信号", () => {
  const D = ["20261207", "20261208", "20261209", "20261210", "20261211", "20261214"];
  const bench = Object.fromEntries(D.map((d) => [d, 100]));
  const mk = (rowsByDay, unit = 1e6, nav = 1e6) => Object.fromEntries(D.map((d, i) => [d, rowsByDay[i] === undefined ? undefined : { unit, nav, rows: rowsByDay[i] }]));
  const build = (fundRows, prices) => {
    const days = {};
    for (const [fund, rows] of Object.entries(fundRows)) for (const [d, v] of Object.entries(mk(rows))) if (v) (days[d] ||= {})[fund] = v;
    const history = { funds: Object.fromEntries(Object.keys(fundRows).map((f) => [f, { name: f }])), names: { "A.SZ": "甲", "B.SZ": "乙" }, days };
    return buildActiveEtf({ history, generatedAt: "x", prices: { [BENCH]: { ...bench, "20261204": 100 }, ...prices } }).snapshot;
  };
  it("两只不同风格的主观基金连续两天买入：近5日 2 只在买、疑似建仓；幅度按上一交易日收盘计算", () => {
    const rows = [{ "A.SZ": 1000 }, { "A.SZ": 1000 }, { "A.SZ": 1000 }, { "A.SZ": 1000 }, { "A.SZ": 1100 }, { "A.SZ": 1200 }];
    const other = [{ "A.SZ": 2000 }, { "A.SZ": 2000 }, { "A.SZ": 2000 }, { "A.SZ": 2000 }, { "A.SZ": 2100 }, { "A.SZ": 2200 }];
    const snap = build({ "158902": rows, "158903": other }, { "A.SZ": Object.fromEntries([["20261204", 10], ...D.map((d) => [d, 10])]) });
    const top = snap.buying.d5.up[0];
    expect(top).toMatchObject({ name: "甲", subjective: 2, days: 4, streak: 2, building: true, started: false, rel: 0 });
    expect(top.funds.sort()).toEqual(["158902", "158903"]);
    expect(top.size).toBeCloseTo(0.2, 5); // 每只 (100+100) 股 × 10 元 ÷ 100 万 = 0.2 个百分点
    expect(snap.buying.d1.up[0]).toMatchObject({ name: "甲", subjective: 2 });
    expect(snap.tracking.find((t) => t.group === "build").logged).toBe(1);
  });
  it("股价跌、股数同比例增加：维持比例，不算加仓", () => {
    const rows = [{ "A.SZ": 1000 }, { "A.SZ": 1000 }, { "A.SZ": 1000 }, { "A.SZ": 1000 }, { "A.SZ": 1100 }, { "A.SZ": 1210 }];
    const px = { "20261204": 10, "20261207": 10, "20261208": 10, "20261209": 10, "20261210": 10 / 1.1, "20261211": 10 / 1.21, "20261214": 8 };
    const snap = build({ "158902": rows }, { "A.SZ": px });
    expect(snap.buying.d5.up).toHaveLength(0);
  });
  it("只有量化基金在卖：不列入", () => {
    const rows = [{ "B.SZ": 5000 }, { "B.SZ": 5000 }, { "B.SZ": 5000 }, { "B.SZ": 5000 }, { "B.SZ": 4000 }, { "B.SZ": 3000 }];
    const snap = build({ "158908": rows }, {});
    expect(snap.buying.d5.down).toHaveLength(0);
  });
});
