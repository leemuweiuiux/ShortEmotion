// 一次性探针：用修正后的程式确认每月 PE 与跌停分段（18 次调用，不写任何数据）。
import { windCall, tables, objects } from "../../api/_lib/events/wind.js";
import { stockRatios, exportSeriesCache } from "../../api/_lib/events/series.js";
import { isLimitDownRow } from "../../api/_lib/limitup/engine.js";
const calendar = { tradeDate: "20261230" };
await Promise.all(["000858.SZ", "002371.SZ", "300059.SZ", "000651.SZ", "002142.SZ", "000725.SZ", "300033.SZ", "001248.SZ", ..."688012.SH,688347.SH,688008.SH,688082.SH".split(",")].map(async (code) => {
  try { const v = await stockRatios(code, { call: windCall, calendar, begin: "20241230", end: "20261230" }); console.log("PROBE", code, v?.length, JSON.stringify(exportSeriesCache().ratios[code]?.points.slice(0, 2) || null)); }
  catch (e) { console.log("PROBE", code, String(e.message).slice(0, 150)); }
}));
const down = new Set();
for (const phrase of ["上海证券交易所主板A股", "深圳证券交易所主板A股", "创业板A股", "科创板A股", "北交所A股"]) {
  const payload = await windCall("stock_data", "search_stocks", { question: `筛选20261230跌停的${phrase}并返回Wind代码、证券简称、首次跌停时间、所属概念板块` });
  const rows = tables(payload).flatMap(objects), hit = rows.filter((row) => isLimitDownRow(row, "20261230"));
  hit.forEach((row) => down.add(row["Wind代码"]));
  console.log("PROBE", phrase, rows.length, "行", Buffer.byteLength(JSON.stringify(payload)), "B 命中", new Set(hit.map((row) => row["Wind代码"])).size);
}
console.log("PROBE 跌停合计", down.size);
const t = tables(await windCall("analytics_data", "get_financial_data", { question: "300308.SZ、002594.SZ、600519.SH在20261230的市盈率PE_TTM" })).flatMap(objects);
console.log("PROBE TTM", JSON.stringify(t));
