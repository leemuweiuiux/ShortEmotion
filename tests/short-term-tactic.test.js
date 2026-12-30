import { describe, expect, it } from "vitest";
import { tacticOf } from "../api/_lib/short-emotion/tactic.js";

const decision = (stance, tradeDate = "2026-12-29") => ({ meta: { tradeDate }, summary: { stance } });
const today = (phase, premium = 1) => ({ tradingDate: "20261230", phase, premium });
const name = (phase, stance, extra = {}) => tacticOf({ today: today(phase), decision: decision(stance), ...extra }).name;

describe("短线打法", () => {
  it("按情绪阶段与决策立场对照", () => {
    const table = {
      冰点: "观望 观望 观望", 退潮: "观望 观望 观望", 分歧: "低吸 低吸 观望", 修复: "低吸 低吸 观望",
      启动: "打板 低吸 观望", 主升: "打板 低吸 观望", 高潮: "低吸 观望 观望"
    };
    for (const [phase, row] of Object.entries(table)) {
      expect(["offensive", "neutral", "defensive"].map((stance) => name(phase, stance)).join(" "), phase).toBe(row);
    }
  });

  it("昨日涨停溢价为负时打板改为低吸；没有溢价数据时不改", () => {
    const down = tacticOf({ today: today("主升", -0.5), decision: decision("offensive") });
    expect(down.name).toBe("低吸");
    expect(down.reason).toContain("溢价为负");
    expect(tacticOf({ today: today("主升", null), decision: decision("offensive") }).name).toBe("打板");
  });

  it("转强要上一交易日收盘也支持，转弱当天生效", () => {
    const held = tacticOf({ today: today("修复"), previous: { phase: "退潮", premium: -1 }, decision: decision("neutral") });
    expect(held.name).toBe("观望");
    expect(held.reason).toContain("先按观望处理");
    expect(name("退潮", "neutral", { previous: { phase: "启动", premium: 2 } })).toBe("观望");
    expect(name("修复", "neutral", { previous: { phase: "分歧", premium: 0 } })).toBe("低吸");
  });

  it("总仓位取自决策总览；读不到或太旧时按中性处理且不给仓位", () => {
    expect(tacticOf({ today: today("退潮"), decision: decision("neutral") }).position).toEqual({ range: "5 成", date: "2026-12-29" });
    for (const value of [null, decision("offensive", "2026-11-30"), decision("unknown")]) {
      const result = tacticOf({ today: today("启动"), decision: value });
      expect(result.name).toBe("低吸");
      expect(result.position).toBeNull();
      expect(result.reason).not.toContain("决策总览");
    }
    expect(tacticOf({ today: today("未知") })).toBeNull();
  });
});
