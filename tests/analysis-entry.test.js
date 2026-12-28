import { analysisEntry } from "../public/technical-analysis/analysis-entry.js";
import { readFileSync } from "node:fs";
describe("个股分析查看/启动入口", () => {
  it.each([
    ["?view=603936.SH", "603936.SH", { action: "view", code: "603936.SH" }],
    ["?id=10", "603936.SH", { action: "history", id: "10" }],
    ["?q=603936.SH", "", { action: "view", code: "603936.SH" }],
    ["?q=603936", "", { action: "view", code: "603936.SH" }],
    ["?q=300986", "", { action: "view", code: "300986.SZ" }],
    ["?q=920001", "", { action: "view", code: "920001.BJ" }],
    ["?q=603936", "603936", { action: "analyze", query: "603936" }],
    ["?q=603936", "300986", { action: "view", code: "603936.SH" }],
    ["?q=样本电子", "", { action: "prefill", query: "样本电子" }],
    ["?q=样本电子", "样本电子", { action: "analyze", query: "样本电子" }],
    ["", "603936", { action: "none" }],
  ])("%s only triggers matching explicit submit", (search, pending, expected) => {
    expect(analysisEntry(search, pending)).toEqual(expected);
  });
  it("关注链接只读，报告刷新、重新进入走只读入口", () => {
    const watch = readFileSync("public/watchlist/watchlist.js", "utf8");
    const ta = readFileSync("public/technical-analysis/ta.js", "utf8");
    expect(watch).toContain('/technicalanalysis?view=');
    expect(ta).toContain('setUrl({ view: current.code || q })');
    expect(ta).toMatch(/event.persisted && current\?\.code && !busy\) openHistory/);
    expect(ta.slice(ta.indexOf("async function openHistory"), ta.indexOf('$("#ta-reanalyze").addEventListener'))).not.toMatch(/\banalyze\(/);
  });
});
