import { describe, expect, it } from "vitest";
import { parsePcf, diffHoldings, buildActiveEtf, summarizeActiveEtf, marketOf } from "../api/_lib/active-etf/compute.js";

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
  it("合计几只基金同时加仓；两只基金同比例变化视为送转剔除", () => {
    const history = {
      funds: { F1: { name: "甲主动ETF" }, F2: { name: "乙主动ETF" }, F3: { name: "丙主动ETF" } },
      names: { "X.SZ": "某股", "S.SH": "送转股" },
      days: {
        "20261211": { F1: day(1e6, { "X.SZ": 1000, "S.SH": 1000 }), F2: day(1e6, { "S.SH": 500 }), F3: day(1e6, { "X.SZ": 1000 }) },
        "20261214": { F1: day(1e6, { "X.SZ": 1500, "S.SH": 1300 }), F2: day(1e6, { "X.SZ": 300, "S.SH": 650 }), F3: day(1e6, { "X.SZ": 800 }) }
      }
    };
    const snap = buildActiveEtf({ history, generatedAt: "2026-12-14T01:00:00Z" });
    const d1 = snap.periods.find((p) => p.key === "d1");
    expect(d1.buying.map((r) => [r.name, r.up.length, r.down.length])).toEqual([["某股", 2, 1]]);
    expect(d1.funds.find((f) => f.code === "F1").changes.map((c) => c.code)).toEqual(["X.SZ"]);
    expect(snap.holdings[0]).toMatchObject({ code: "X.SZ", funds: ["F1", "F2", "F3"] });
    expect(summarizeActiveEtf(snap)).toMatchObject({ fundCount: 3, todayActive: 3, buying: [{ name: "某股", funds: 2 }] });
  });
});
