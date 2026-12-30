// 单次返回目标 50KB：当天已知涨跌停很多时，先查小分段；名单不截断，对不上全市场家数时退回原来的查法。
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 20_000 });
process.env.LIMITUP_NEWS_CONCEPT = "0";
const realTimeout = globalThis.setTimeout;
vi.stubGlobal("setTimeout", (fn, ms, ...args) => realTimeout(fn, Math.min(ms || 0, 1), ...args)); // 空表重试的等待不必真等
const DAY = "20261229";
const calls = [];
const scenario = {};
const codes = (prefix, n, suffix) => Array.from({ length: n }, (_, i) => `${prefix}${String(i).padStart(6 - prefix.length, "0")}.${suffix}`);
const wrap = (columns, rows) => ({ content: [{ type: "text", text: JSON.stringify({ data: { data: columns ? [{ columns: columns.map((name) => ({ name })), rows }] : [] } }) }] });
function inSegment(list, q) {
  const prefix = q.match(/代码以(\d+)开头/)?.[1];
  const rule = q.includes("上海证券交易所主板") ? /^60/ : q.includes("深圳证券交易所主板") ? /^00/ : q.includes("主板A股") ? /^(60|00)/
    : q.includes("创业板") ? /^30/ : q.includes("科创板") ? /^68/ : q.includes("北交所") ? /BJ$/ : /(SH|SZ)$/;
  return list.filter((code) => rule.test(code) && (!prefix || code.startsWith(prefix))).slice(0, 100);
}
vi.mock("../api/_lib/short-emotion/wind-client.js", async (original) => ({
  ...(await original()),
  callWindTool: vi.fn(async (server, tool, params) => {
    const q = params?.question || "";
    calls.push(q || tool);
    if (tool === "get_index_kline") return wrap(["TIME"], ["20261225", "20261228", DAY].map((d) => [d]));
    const count = q.match(/^(\d{8})(?:沪深京A股|全部A股)(涨停|跌停)家数/);
    if (count) return wrap([`${count[2]}家数`], [[count[1] === DAY ? (count[2] === "涨停" ? scenario.up.length : scenario.downCount) : 1]]);
    if (/首次封板时间、所属概念板块/.test(q)) return wrap(["Wind代码", "证券简称", "涨跌停时间", "所属概念板块", "交易时间"], inSegment(scenario.up, q).map((c) => [c, c, "2026-12-29T09:45:00+08:00", "固态电池", "2026-12-29T15:00:02+08:00"]));
    if (/首次跌停时间/.test(q) && q.includes(DAY)) return wrap(["Wind代码", "证券简称", "2026年12月29日涨跌停状态"], inSegment(q.includes("沪深A股") ? scenario.down : scenario.downSplit, q).map((c) => [c, c, "-1"]));
    return wrap();
  })
}));
const previous = (up, down) => ({ tradingDate: DAY, stocks: [], summary: { limitUpCount: up, limitDownCount: down } });
const main = `筛选${DAY}涨停的主板A股并返回`, downAll = `筛选${DAY}跌停的沪深A股并返回`;
const asked = (text) => calls.some((q) => q.startsWith(text));

let loadLimitUpBoard;
beforeEach(async () => {
  vi.resetModules();
  ({ loadLimitUpBoard } = await import("../api/_lib/limitup/engine.js"));
  calls.length = 0;
  const down = [...codes("60", 40, "SH"), ...codes("00", 30, "SZ")];
  Object.assign(scenario, { up: [...codes("60", 60, "SH"), ...codes("00", 50, "SZ"), ...codes("30", 10, "SZ")], down, downSplit: down, downCount: down.length });
});

describe("名单先分段", () => {
  it("已知涨停多：不发主板整段查询，家数与名单完整", async () => {
    const board = await loadLimitUpBoard(DAY, { previousBoard: previous(110, 0) });
    expect(asked(main)).toBe(false);
    expect(board.dataQuality.detail).toMatchObject({ returned: 120, total: 120 });
    expect(board.dataQuality.cappedSectors || []).toEqual([]);
  });
  it("涨停特别多：直接按代码前缀查，沪深主板整段也不发", async () => {
    scenario.up = [...codes("600", 90, "SH"), ...codes("603", 90, "SH"), ...codes("002", 90, "SZ")];
    const board = await loadLimitUpBoard(DAY, { previousBoard: previous(240, 0) });
    expect(asked(main) || asked(`筛选${DAY}涨停的上海证券交易所主板A股`)).toBe(false);
    expect(board.dataQuality.detail).toMatchObject({ returned: 270, total: 270 });
  });
  it("家数不多或没有当天快照：照原来的查法", async () => {
    scenario.down = scenario.downSplit = scenario.down.slice(0, 20);
    scenario.downCount = 20;
    await loadLimitUpBoard(DAY, { previousBoard: previous(60, 20) });
    expect(asked(main) && asked(downAll)).toBe(true);
    calls.length = 0;
    await loadLimitUpBoard(DAY, { previousBoard: { ...previous(200, 90), tradingDate: "20261228" } });
    expect(asked(main) && asked(downAll)).toBe(true);
  });
  it("尾盘跌停骤增：上一份快照家数不多，也按本次家数先分段", async () => {
    const board = await loadLimitUpBoard(DAY, { previousBoard: previous(60, 20) });
    expect(asked(downAll)).toBe(false);
    expect(board.summary.limitDownCount).toBe(70);
    expect(board.dataQuality.limitDownComplete).toBe(true);
  });
  it("跌停分段合计对得上才采用；对不上退回聚合查询", async () => {
    let board = await loadLimitUpBoard(DAY, { previousBoard: previous(60, 70) });
    expect(asked(downAll)).toBe(false);
    expect(board.summary.limitDownCount).toBe(70);
    expect(board.dataQuality.limitDownComplete).toBe(true);
    calls.length = 0;
    scenario.downSplit = scenario.down.slice(0, 5);
    board = await loadLimitUpBoard(DAY, { previousBoard: previous(60, 70) });
    expect(asked(downAll)).toBe(true);
    expect(board.summary.limitDownCount).toBe(70);
    expect(board.errors.join()).not.toMatch(/跌停明细仅返回/);
  });
});
