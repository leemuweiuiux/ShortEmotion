// 事件看板个股历史缓存：每天只补新的一天；批量结果对不上时整段重取；结果与逐只重取一致。
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../api/_lib/short-emotion/wind-client.js", () => ({ callWindTool: vi.fn() }));
import { callWindTool } from "../api/_lib/short-emotion/wind-client.js";
import { calendarOf } from "../api/_lib/events/series.js";

const CODES = Array.from({ length: 30 }, (_, i) => `${600000 + i}.SH`);
const compact = (date) => date.toISOString().slice(0, 10).replaceAll("-", "");
function weekdays(end, count) {
  const out = [];
  for (let d = new Date(`${end}T00:00:00Z`); out.length < count; d = new Date(d.getTime() - 86_400_000)) if (![0, 6].includes(d.getUTCDay())) out.unshift(compact(d));
  return out;
}
const DAYS = weekdays("2026-12-30", 500);
const price = (code, day) => { const n = DAYS.indexOf(day), k = Number(code.slice(3, 6)); return Math.round((20 + k + Math.sin(n / 5 + k) * 2) * 100) / 100; };
const peOf = (code, day) => Math.round(price(code, day) * 1.7 * 100) / 100;
const percent = (code, day) => Math.round((price(code, day) / price(code, DAYS[DAYS.indexOf(day) - 1]) - 1) * 10000) / 100;
const reply = (columns, rows) => ({ content: [{ type: "text", text: JSON.stringify({ data: [{ columns: columns.map((name) => ({ name })), rows }] }) }] });

let today, tamper;
function wind(server, tool, params) {
  const q = params.question || "";
  if (tool === "search_stocks") return reply(["指数成份代码"], CODES.map((code) => [code]));
  if (/总市值$/.test(q)) return reply(["Wind代码", "总市值"], CODES.map((code, i) => [code, 100 - i]));
  if (tool === "get_index_kline") return reply(["TIME", "MATCH", "VOLUME"], DAYS.filter((d) => d <= today && d >= params.begin_date).map((d, i) => [d, 1000 + Math.sin(DAYS.indexOf(d) / 5) * 30, 100 + i]));
  if (tool === "get_stock_kline") return reply(["TIME", "MATCH", "NAME"], DAYS.filter((d) => d <= today && d >= params.begin_date).map((d) => [d, price(params.windcode, d), `名称${params.windcode.slice(0, 6)}`]));
  if (/每月的最后一个交易日市盈率PE$/.test(q)) {
    // 与 2026-12-29 探针一致：只给到上月末，日期在「日期」栏
    const code = q.slice(0, 9), months = new Map();
    for (const d of DAYS) if (d.slice(0, 6) < today.slice(0, 6)) months.set(d.slice(0, 6), d);
    return reply(["Wind代码", "证券简称", "2024年12月29日至2026年12月29日每月的最后一个交易日市盈率PE", "日期"], [...months.values()].reverse().map((d) => [code, code, peOf(code, d), `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`]));
    return reply(["Wind代码", "每月的最后一个交易日市盈率PE", "每月的最后一个交易日市盈率PE时间"], [...months.values()].reverse().map((d) => [code, peOf(code, d), d]));
  }
  const codes = q.match(/\d{6}\.SH/g) || [];
  if (/最新成交价和涨跌幅/.test(q)) return reply(["Wind代码", "证券简称", "最新涨跌幅", "最新成交价", "日期"], codes.map((code) => tamper?.(code) || [code, code, percent(code, today), price(code, today), today]));
  throw new Error(`未预期的调用 ${tool} ${q}`);
}

const countOf = (tool) => callWindTool.mock.calls.filter(([, name]) => name === tool).length;
async function run(day, state) {
  today = day;
  vi.setSystemTime(new Date(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T16:25:00+08:00`));
  vi.resetModules();
  const engine = await import("../api/_lib/events/engine.js");
  engine.loadSampleCache(state?.sample || {});
  engine.loadSeriesCache(state?.series ? JSON.parse(JSON.stringify(state.series)) : null);
  callWindTool.mockClear();
  const stocks = await engine.fetchThemeStocks("884201.WI", { day });
  const valuation = await engine.fetchThemeValuation("884201.WI", { day });
  return { stocks, valuation, calls: callWindTool.mock.calls.length, state: { sample: engine.exportSampleCache(), series: engine.exportStockSeries() } };
}

describe("个股历史缓存", { timeout: 20_000 }, () => {
  beforeEach(() => { tamper = null; vi.useFakeTimers({ toFake: ["Date"] }); callWindTool.mockImplementation(async (...args) => wind(...args)); });
  afterEach(() => { vi.useRealTimers(); });

  it("第二天只补一天：调用从 60 多次降到个位数，结果与整段重取完全一致", async () => {
    const first = await run("20261228", null);
    expect(first.calls).toBeGreaterThan(60);
    const next = await run("20261229", first.state);
    expect(next.calls).toBe(2); // 指数日 K、成交价一批；PE 当月不再取
    const full = await run("20261229", { sample: first.state.sample });
    expect(full.calls).toBeGreaterThan(60);
    expect(next.stocks).toEqual(full.stocks);
    expect(next.valuation).toEqual(full.valuation);
    // 同一天再跑一次：个股不再调用
    expect((await run("20261229", next.state)).calls).toBe(1);
  });

  it("批量结果对不上的股票单独重取，不采信错误数字", async () => {
    const first = await run("20261228", null);
    const wrong = { [CODES[0]]: [CODES[0], "x", 1.2, 999, "20261229"], [CODES[1]]: [CODES[1], "x", null, null, "20261229"], [CODES[2]]: [CODES[2], "x", percent(CODES[2], "20261228"), price(CODES[2], "20261228"), "20261228"] };
    tamper = (code) => wrong[code];
    const next = await run("20261229", first.state);
    expect(countOf("get_stock_kline")).toBe(3);
    expect(next.calls).toBe(2 + 3);
    tamper = null;
    const full = await run("20261229", { sample: first.state.sample });
    expect(next.stocks).toEqual(full.stocks);
    expect(next.valuation).toEqual(full.valuation);
  });

  it("漏跑一天就整段重取；跨月才重取 PE", async () => {
    const first = await run("20261225", null);
    const skipped = await run("20261229", first.state);
    expect(countOf("get_stock_kline")).toBe(30);
    expect(skipped.state.series.closes[CODES[0]].through).toBe("20261229");
    const november = await run("20261130", null);
    const december = await run("20261201", november.state);
    expect(countOf("get_stock_kline")).toBe(0);
    expect(countOf("get_financial_data")).toBe(1 + 30); // 成交价一批、PE 每只一次
    expect(november.state.series.ratios[CODES[0]].points[0][0].slice(0, 6)).toBe("202610");
    expect(december.state.series.ratios[CODES[0]]).toMatchObject({ month: "202612" });
    expect(december.state.series.ratios[CODES[0]].points[0][0]).toBe("20261130");
    expect((await run("20261202", december.state)).calls).toBe(2);
    expect(december.valuation).toEqual((await run("20261201", { sample: november.state.sample })).valuation);
  });

  it("盘中价格不当收盘价保存", () => {
    const days = ["20261228", "20261229"];
    expect(calendarOf(days, new Date("2026-12-29T10:00:00+08:00"))).toMatchObject({ closed: false, latestIsClose: false });
    expect(calendarOf(days, new Date("2026-12-29T16:20:00+08:00"))).toMatchObject({ closed: true, latestIsClose: true, prevDate: "20261228" });
    expect(calendarOf(days, new Date("2026-12-30T01:00:00+08:00"))).toMatchObject({ closed: true, latestIsClose: false });
  });
});
