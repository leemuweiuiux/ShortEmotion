// 一次性取数：为关注预测 v2 回测准备数据快照（关注股 + 申万二级同业 + 行业指数 + 题材成分），
// 结果写成 JSON 交给回测脚本离线反复跑，避免每次回测都重新消耗 Wind。
// 用法：node scripts/watchlist/fetch-universe.mjs <seed.json：{"codes":[关注股代码]}> scripts/second-wave/universe.json out.json
// （seed 不入库：关注股代码属用户数据）
import { readFileSync, writeFileSync } from "node:fs";
import { callWindTool } from "../../api/_lib/short-emotion/wind-client.js";
import { BENCHMARK_CODE, fetchDailyBars, unpack } from "../../supabase/functions/exp-watchlist-daily/wind.js";
import { dailyBars } from "../../supabase/functions/exp-watchlist-daily/model.js";

const [seedPath, conceptPath, outPath] = process.argv.slice(2);
const seed = JSON.parse(readFileSync(seedPath, "utf8"));
const concepts = JSON.parse(readFileSync(conceptPath, "utf8")).indices;
const END = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const shift = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
const FROM = shift(END, -420);
const PEERS = 8;

const tablesOf = (payload) => {
  const value = payload?.data?.data ?? payload?.data;
  if (Array.isArray(value)) return value.filter((item) => item?.columns && Array.isArray(item.rows));
  return value?.columns && Array.isArray(value.rows) ? [value] : [];
};
const rowsOf = (payload) => tablesOf(payload).flatMap((t) => t.rows.map((r) => Object.fromEntries(t.columns.map((c, i) => [c.name, r[i]]))));
const ask = async (server, tool, params) => JSON.parse((await callWindTool(server, tool, params, { timeoutMs: 60_000, fresh: true }))?.content?.[0]?.text || "null");
const pick = (row, re) => { const key = Object.keys(row).find((k) => re.test(k) && !/行业级别/.test(k)); return key ? row[key] : null; };

async function pool(items, worker, size = 4) {
  const out = new Map(); let next = 0, failed = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) {
      const item = items[next++];
      try { out.set(item, await worker(item)); } catch (error) { failed++; console.log("fail", item, String(error?.message || error).slice(0, 120)); }
    }
  }));
  console.log(`done ${out.size}/${items.length} failed ${failed}`);
  return out;
}

async function indexBars(code) {
  const rows = [];
  for (let begin = FROM; begin <= END; begin = shift(begin, 121)) {
    const end = shift(begin, 120) > END ? END : shift(begin, 120);
    rows.push(...dailyBars(unpack(await callWindTool("index_data", "get_index_kline", { windcode: code, begin_date: begin, end_date: end }, { timeoutMs: 60_000, fresh: true }))));
  }
  return [...new Map(rows.map((r) => [r.day, r])).values()].sort((a, b) => a.day.localeCompare(b.day));
}

console.log("benchmark"); const benchmark = await fetchDailyBars(BENCHMARK_CODE, FROM, END, false);
console.log("industries");
const industry = await pool(seed.codes, async (code) => {
  const [row] = rowsOf(await ask("stock_data", "get_stock_basicinfo", { question: `${code}所属申万一级行业、申万二级行业名称及申万二级行业指数代码` }));
  return { name: row?.["证券简称"], sw: pick(row || {}, /二级行业指数代码/), swName: pick(row || {}, /二级行业名称/) };
});
const groups = new Map();
for (const [code, info] of industry) if (info.sw && info.swName) groups.set(info.sw, info.swName);
console.log("peers", groups.size);
const peers = await pool([...groups.keys()], async (sw) => rowsOf(await ask("stock_data", "search_stocks", {
  question: `申万二级行业为${groups.get(sw)}的A股，按最近一个交易日成交额从高到低排序，返回前${PEERS}只的Wind代码、证券简称`
})).map((row) => ({ code: String(row["Wind代码"] || "").toUpperCase(), name: row["证券简称"] })).filter((p) => /^\d{6}\.(SH|SZ)$/.test(p.code)));
console.log("sector bars"); const swBars = await pool([...groups.keys()], indexBars);
const names = new Map([...industry].map(([c, i]) => [c, i.name]));
for (const list of peers.values()) for (const p of list) names.set(p.code, p.name);
const codes = [...names.keys()];
console.log("stock bars", codes.length); const stockBars = await pool(codes, (code) => fetchDailyBars(code, FROM, END, true));
console.log("concept members", concepts.length);
const members = await pool(concepts.map((c) => c.code), async (code) => {
  const name = concepts.find((c) => c.code === code).name;
  return rowsOf(await ask("stock_data", "search_stocks", { question: `${name}(${code})成分股，按最近一个交易日成交额从高到低排序，返回前30只的Wind代码` }))
    .map((row) => String(row["Wind代码"] || "").toUpperCase()).filter(Boolean);
});

writeFileSync(outPath, JSON.stringify({
  fetchedAt: new Date().toISOString(), from: FROM, end: END, benchmark,
  industry: Object.fromEntries(industry), swPeers: Object.fromEntries(peers), swNames: Object.fromEntries(groups),
  swBars: Object.fromEntries(swBars), stocks: Object.fromEntries(codes.filter((c) => stockBars.has(c)).map((c) => [c, { name: names.get(c), bars: stockBars.get(c) }])),
  concepts: Object.fromEntries(concepts.map((c) => [c.code, { name: c.name, members: members.get(c.code) || [] }]))
}));
console.log("wrote", outPath);
