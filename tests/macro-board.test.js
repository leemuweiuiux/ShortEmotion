// 宏观流动性看板 1215 版（api/_lib/macro/board.js）：各模块判断、错位组合、结论档位、缺数据。
import { describe, it, expect } from "vitest";
import { buildBoard, summarizeBoard } from "../api/_lib/macro/board.js";

const months = (n, end = "202611") => {
  const out = [];
  let y = Number(end.slice(0, 4)), m = Number(end.slice(4));
  for (let i = 0; i < n; i += 1) { out.unshift(`${y}${String(m).padStart(2, "0")}`); m -= 1; if (!m) { m = 12; y -= 1; } }
  return out;
};
const series = (fn, n = 36) => Object.fromEntries(months(n).map((m, i) => [m, fn(i, n)]));
function base(over = {}) {
  return {
    m1: series(() => 4), m2: series(() => 7), sf: series(() => 7), dr: series((i, n) => 1.8 - i / n), cn10: series((i, n) => 2 - i / n),
    pmi: series(() => 49.5), cpi: series(() => 0.6), ppi: series(() => 5), inv: series(() => 3), rev: series(() => 5),
    us10: series(() => 4.5), us2: series(() => 4), uspmi: series(() => 52), uscpi: series(() => 3), dxy: series(() => 100),
    fed: { 202506: 4.5, 202512: 4.25 }, ...over
  };
}
const mod = (b, key) => b.modules.find((m) => m.key === key);

describe("宏观流动性 1215：board", () => {
  it("七个模块、五张周期卡、六张指标卡，顺序照原版", () => {
    const b = buildBoard(base(), { generatedAt: "2026-12-15T10:00:00Z" });
    expect(b.modules.map((m) => m.key)).toEqual(["inventory", "credit", "clock", "fed", "kondratieff", "domestic", "policy"]);
    expect(b.cycleCards).toHaveLength(5);
    expect(b.econCards.map((c) => c.name)).toContain("PPI 同比");
    expect(b.meta.generatedAt).toBe("2026-12-15T10:00:00Z");
  });
  it("PMI 弱、PPI 转暖、CPI 低：美林时钟判为复苏", () => {
    expect(buildBoard(base()).summary.clock).toBe("复苏");
  });
  it("美联储降息 + 国内宽松：内外同宽", () => {
    const b = buildBoard(base());
    expect(b.summary.fed).toBe("降息周期");
    expect(b.summary.liquidity).toBe("内外同宽 · 流动性共振");
  });
  it("美联储加息 + 国内宽松：外紧内松，结论封顶不进 ok 档", () => {
    const b = buildBoard(base({ fed: { 202506: 4, 202512: 4.25 } }));
    expect(b.summary.liquidity).toBe("外紧内松 · 结构宽松");
    expect(b.verdict.level).not.toBe("ok");
    expect(b.verdict.title).toContain("外紧内松");
  });
  it("美联储按兵不动 + 国内宽松：不再误判为内外双紧", () => {
    const b = buildBoard(base({ fed: { 202312: 4.25, 202512: 4.25 }, us2: series(() => 4) }));
    expect(b.summary.fed).toBe("高位维持/观望");
    expect(b.summary.liquidity).toBe("外部观望 · 内部宽松");
  });
  it("说明文字随数据变化，不含写死的旧数值", () => {
    const b = buildBoard(base({ pmi: series(() => 51.2) }));
    expect(mod(b, "clock").note).toContain("51.2");
    expect(mod(b, "policy").note).toContain("中强美强");
  });
  it("结论带仓位天花板；页面数据里不含判断门槛", () => {
    const b = buildBoard(base());
    expect(["6-7 成", "5-6 成", "3 成以下"]).toContain(b.verdict.ceiling);
    expect(JSON.stringify(b)).not.toMatch(/103|> ?2\.2|< ?1\.5/);
  });
  it("缺 PPI 时指标卡显示待更新而不报错", () => {
    const { ppi, ...rest } = base();
    const b = buildBoard(rest);
    expect(b.econCards.find((c) => c.name === "PPI 同比").value).toBe("—");
  });
  it("卡片摘要只带结论与五个状态", () => {
    const s = summarizeBoard(buildBoard(base()));
    expect(Object.keys(s)).toEqual(["meta", "verdict", "summary"]);
    expect(s).not.toHaveProperty("modules");
  });
});

describe("宏观流动性 1215：降息可持续性", () => {
  it("强美元 + 利率已低：判为强约束（原版符号反了）", () => {
    const b = buildBoard(base({ dxy: series(() => 106), cn10: series((i, n) => 2 - i / n) }));
    const s = b.modules.find((m) => m.key === "policy").groups[1].stats.find((x) => x.label === "降息可持续性");
    expect(s.value).toBe("强约束");
  });
  it("美元偏弱 + 低通胀 + 利率仍高：空间充足", () => {
    const b = buildBoard(base({ dxy: series(() => 96), cn10: series(() => 2.8) }));
    const s = b.modules.find((m) => m.key === "policy").groups[1].stats.find((x) => x.label === "降息可持续性");
    expect(s.value).toBe("空间充足");
  });
});

describe("宏观流动性 1215：接口", () => {
  it("series.json 缺 PPI 时用随代码发布的序列补上", async () => {
    const { readMacro } = await import("../api/_lib/macro/handler.js");
    const fetchImpl = async (url) => ({ ok: true, status: 200, json: async () => (String(url).includes("series.json") ? base({ ppi: undefined }) : { meta: { generatedAt: "2026-12-15T09:50:00Z" } }) });
    const b = await readMacro({ fetchImpl });
    expect(b.econCards.find((c) => c.name === "PPI 同比").value).not.toBe("—");
    expect(b.meta.generatedAt).toBe("2026-12-15T09:50:00Z");
  });
});
