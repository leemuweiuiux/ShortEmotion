// 备援跳过：GitHub 自带定时拖到次日才跑时，不得把已有的主取结果整份重抓。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { coveredByPrimary } from "../api/_lib/backup-window.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const events = (generatedAt, now) => coveredByPrimary(generatedAt, { primaryAt: 980, since: 900, now: new Date(now) });
const macro = (generatedAt, now) => coveredByPrimary(generatedAt, { primaryAt: 1070, now: new Date(now) });

describe("备援是否跳过", () => {
  it("跨过午夜才跑：主取已有结果就跳过（2026-12-29 05:12 的实际情形）", () => {
    expect(events("2026-12-28T08:45:20Z", "2026-12-28T21:12:45Z")).toBe(true);
    expect(macro("2026-12-28T09:50:31Z", "2026-12-28T23:01:10Z")).toBe(true);
  });
  it("拖到次日下午、当天主取之前：仍看前一次主取", () => {
    expect(events("2026-12-14T08:34:42Z", "2026-12-15T08:02:19Z")).toBe(true);
  });
  it("同一天的备援照常跳过", () => {
    expect(events("2026-12-28T08:45:20Z", "2026-12-28T10:20:02Z")).toBe(true);
    expect(macro("2026-12-28T09:50:31Z", "2026-12-28T11:20:02Z")).toBe(true);
  });
  it("主取没成功：当天或次日凌晨的备援都要补跑", () => {
    expect(events("2026-12-25T08:41:19Z", "2026-12-28T10:20:02Z")).toBe(false);
    expect(events("2026-12-25T08:41:19Z", "2026-12-28T21:12:45Z")).toBe(false);
    expect(macro("2026-12-25T09:50:30Z", "2026-12-28T11:20:02Z")).toBe(false);
  });
  it("周五的备援拖到周末：看周五的主取", () => {
    expect(events("2026-12-25T08:41:19Z", "2026-12-25T17:25:18Z")).toBe(true);
    expect(events("2026-12-24T08:43:02Z", "2026-12-26T02:00:00Z")).toBe(false);
  });
  it("收盘前生成的、没有时间或时间无效的不算", () => {
    expect(events("2026-12-28T04:00:00Z", "2026-12-28T10:20:02Z")).toBe(false);
    expect(events(undefined, "2026-12-28T10:20:02Z")).toBe(false);
    expect(events("bad", "2026-12-28T10:20:02Z")).toBe(false);
  });
});

describe("数据任务接上判断", () => {
  it("事件与宏观用同一个判断；事件看板推送代码不自动取数", () => {
    expect(read("scripts/events/refresh.mjs")).toContain("coveredByPrimary(snapshot.generatedAt");
    expect(read("scripts/macro/refresh.mjs")).toContain("coveredByPrimary(old?.meta?.generatedAt");
    expect(read(".github/workflows/events.yml")).not.toMatch(/^ {2}push:/m);
  });
  it("决策看板：期权到期不触发备援重抓，其他缺项照常重抓", () => {
    expect(read("scripts/decision/refresh.mjs")).toContain("failures?.some((item) => item !== OPTIONS_EXPIRED)");
  });
});
