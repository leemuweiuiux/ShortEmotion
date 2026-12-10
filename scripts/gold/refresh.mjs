// 金价看板：每日取数并计算（2026-11-30，先上 Exp）。
// 用法：node scripts/gold/refresh.mjs <数据目录> [--skip-if-fresh]
//   数据目录（gold-data 分支）：bars.json 日线缓存 + 已冻结的预测；snapshot.json 看板数据。
// 取数（日常约 10 次 Wind 调用；首次回填近 2 年约 28 次，单次返回最多约 60KB，低于 100KB 上限）：
//   固定参数 get_index_kline：伦敦金现 SPTAUUSDOZ.IDC、COMEX 黄金 GC.CMX、上金所 AU9999.SGE、沪金主力 AU.SHF、离岸人民币 USDCNH.FX、美元指数 USDX.FX、布油 B.IPE
//   经济数据：10 年期实际利率、2 年期美债、CFETS 美元兑人民币即期（按指标代码，一次取齐）；中国央行黄金储备变动（按名称提问）
//   （USDCNY.EX 返回的不是即期价，探针 2026-11-30 确认，在岸汇率改用 CFETS 即期）
// --skip-if-fresh：备援用；当天（北京时间）已生成且模型可用时不再调用 Wind。
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { callWindTool } from "../../api/_lib/short-emotion/wind-client.js";
import { buildGold } from "../../api/_lib/gold/compute.js";
import { withRetry } from "./retry.mjs";

const [dataDir, ...flags] = process.argv.slice(2);
if (!dataDir) throw new Error("用法：node scripts/gold/refresh.mjs <数据目录> [--skip-if-fresh]");
const cachePath = join(dataDir, "bars.json");
const snapshotPath = join(dataDir, "snapshot.json");

// zone：K 线按哪里的日期标注。只保留已收盘的 K 线，避免把盘中半根当成收盘价（凍结预测、算价差都会受影响）：
//   us：COMEX、外汇、布油近乎 24 小时交易，按美东日期标注，美东 17:00 换日 → 当天的 K 线要到美东 17:00 后才算收盘
//   cn：上金所 / 上期所按北京日期标注，夜盘计入下一交易日 → 当天的 K 线要到北京时间 15:30 后才算收盘
const KLINES = [
  { key: "spot", code: "SPTAUUSDOZ.IDC", zone: "us" }, // 伦敦金现：预测、走势与内外价差的基准（COMEX 连续合约的历史价经换月调整，不能当真实价格）
  { key: "comex", code: "GC.CMX", volume: true, zone: "us" },
  { key: "au9999", code: "AU9999.SGE", volume: true, zone: "cn" },
  { key: "shfe", code: "AU.SHF", volume: true, zone: "cn" },
  { key: "cnh", code: "USDCNH.FX", zone: "us" },
  { key: "dxy", code: "USDX.FX", zone: "us" },
  { key: "brent", code: "B.IPE", volume: true, zone: "us" }
];
// 经济数据按指标代码取（2026-12-11）：按名称提问会取到口径不同的序列，且在岸汇率曾连日取不到
const EDB = [
  { key: "realYield", code: "G0005428", name: "美国:国债实际收益率:10年" },
  { key: "ust2y", code: "G0000887", name: "美国:国债收益率:2年" },
  { key: "cny", code: "M0067855", name: "CFETS:即期汇率:美元兑人民币" }
];
const PBOC = "中国:官方储备资产:黄金储备变动量:当月值(中国人民银行)";
const BACKFILL_DAYS = 730;
const KEEP_DAYS = 800;

const readJson = (path) => readFile(path, "utf8").then(JSON.parse).catch((error) => {
  if (error.code !== "ENOENT") throw error;
  return null;
});
const num = (value) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const day = (value) => {
  const match = String(value ?? "").match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
};
const beijingDay = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" })
  .format(new Date(Date.now() + offsetDays * 86_400_000));
const compact = (iso) => iso.replace(/-/g, "");
function zoneClock(timeZone, now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(now).map(({ type, value }) => [type, value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}
// 最后一个已收盘的日期：当地收盘时刻之前，当天的 K 线还在交易中
function lastClosedDay(zone, now = new Date()) {
  const clock = zoneClock(zone === "us" ? "America/New_York" : "Asia/Shanghai", now);
  const close = zone === "us" ? 17 * 60 : 15 * 60 + 30;
  if (clock.minute >= close) return clock.day;
  return new Date(Date.parse(`${clock.day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

function payloadOf(result) {
  const text = result?.content?.[0]?.text ?? "null";
  let payload;
  try { payload = JSON.parse(text); } catch { throw new Error(String(text).slice(0, 80)); } // 取不到时 Wind 回的是一句话，不是 JSON
  if (!payload) throw new Error("Wind 返回为空");
  if (payload.error) throw new Error(payload.error.message || String(payload.error));
  return payload;
}
function tables(payload) {
  const value = payload?.data?.data ?? payload?.data;
  if (Array.isArray(value)) return value.filter((item) => item?.columns && Array.isArray(item.rows));
  return value?.columns && Array.isArray(value.rows) ? [value] : [];
}

let calls = 0;
let retries = 0;
// check：返回内容不合格时也算失败、一并重试
async function wind(server, tool, params, check = () => {}) {
  return withRetry(async () => {
    calls++;
    const payload = payloadOf(await callWindTool(server, tool, params, { timeoutMs: 60_000, fresh: true }));
    check(payload);
    return payload;
  }, { onRetry: () => { retries++; } });
}

async function kline({ code, volume }, begin, end) {
  const [table] = tables(await wind("index_data", "get_index_kline", { windcode: code, begin_date: begin, end_date: end }, (payload) => {
    if (!tables(payload)[0]?.rows.length) throw new Error(`${code} 日线为空`);
  }));
  const cols = Object.fromEntries(table.columns.map(({ name }, i) => [name, i]));
  if (cols.TIME == null || cols.MATCH == null) throw new Error(`${code} 日线字段发生变化：${table.columns.map(({ name }) => name).join(",")}`);
  return table.rows
    // 交易所品种休市日可能补一根成交为 0 的平盘，剔除；外汇本身没有成交量，不剔除
    .filter((row) => !(volume && cols.VOLUME != null && Number(row[cols.VOLUME]) === 0))
    .map((row) => ({ d: day(row[cols.TIME]), c: num(row[cols.MATCH]) }))
    .filter((bar) => bar.d && bar.c > 0);
}

// 经济数据：按完整指标名提问，回包为「日期 + 指标列」的表；取日期之外的第一个数值列
async function edb(name, phrase) {
  const payload = await wind("analytics_data", "get_financial_data", { question: `${name}${phrase}` });
  const rows = [];
  for (const table of tables(payload)) {
    const dateCol = table.columns.findIndex(({ name: col }) => col === "日期");
    if (dateCol < 0) continue;
    const valueCol = table.columns.findIndex(({ name: col }, i) => i !== dateCol && col !== "Wind代码" && col !== "证券简称");
    for (const row of table.rows) {
      const d = day(row[dateCol]);
      const c = num(row[valueCol]);
      if (d && c != null) rows.push({ d, c });
    }
  }
  return rows;
}

const merge = (old = [], fresh = []) => {
  const map = new Map(old.map((bar) => [bar.d, bar]));
  for (const bar of fresh) map.set(bar.d, bar);
  const cutoff = beijingDay(-KEEP_DAYS);
  return [...map.values()].filter((bar) => bar.d >= cutoff).sort((a, b) => a.d.localeCompare(b.d));
};

const cache = (await readJson(cachePath)) || { series: {}, pboc: [], forecasts: [] };
// 2026-12-01 改为一期一份、不重叠：11-23 那份是 11-30 事后补算的（不是事前固化），从记录中去掉；当前这一期为 12-01 07:50 固化的那份
cache.forecasts = (cache.forecasts || []).filter((item) => item.id !== "2026-11-23");
cache.series ||= {};
if (flags.includes("--skip-if-fresh")) {
  const old = await readJson(snapshotPath);
  if (old?.model?.ready && String(old?.meta?.generatedAt || "") && beijingDay() === new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date(old.meta.generatedAt))) {
    console.log("金价看板：今天已生成，备援跳过");
    process.exit(0);
  }
}

const today = beijingDay();
// 周末（北京时间周六、周日）：上金所 / 上期所周五夜盘（到周六 02:30）计入下周一的 K 线，周六取数时那根已能取到（探针 2026-12-05 确认）。
// 它不写进日线缓存，只把最新价交给看板作周末现价，见 compute.js nightQuote
const weekend = ["Sat", "Sun"].includes(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", weekday: "short" }).format(new Date()));
const night = {};
const failures = [];
for (const spec of KLINES) {
  const old = cache.series[spec.key] || [];
  const begin = old.length > 300 ? beijingDay(-15) : beijingDay(-BACKFILL_DAYS);
  try {
    const closed = lastClosedDay(spec.zone);
    // 国内品种的结束日往后放 7 天，周末才取得到下周一那根（只含周五夜盘）
    const bars = await kline(spec, compact(begin), compact(spec.zone === "cn" ? beijingDay(7) : today));
    // 缓存里若有之前存进去的盘中半根，一并去掉，由本次的完整 K 线覆盖
    cache.series[spec.key] = merge(old.filter((bar) => bar.d <= closed), bars.filter((bar) => bar.d <= closed));
    const open = bars.filter((bar) => bar.d > closed);
    if (spec.zone === "cn" && weekend && open.length) night[spec.key] = open.at(-1);
  } catch (error) {
    failures.push(`${spec.code}: ${String(error?.message || error).slice(0, 160)}`);
  }
}
try {
  // 第一次改用代码时整段重取一次，避免新旧两种口径接在一起
  const full = cache.edbSource !== "code" || EDB.some(({ key }) => (cache.series[key] || []).length < 300);
  const payload = await wind("economic_data", "get_economic_data", {
    metricIdsStr: EDB.map(({ code }) => code).join(","), freq: "2", beginDate: compact(full ? beijingDay(-BACKFILL_DAYS) : beijingDay(-30)), endDate: compact(today)
  });
  const dates = payload?.data?.date || [];
  let got = 0;
  for (const { key, code, name } of EDB) {
    const info = (payload?.data?.indicatorInfo || []).find((item) => item.code === code && String(item.name).startsWith(name));
    const rows = info ? dates.map((date, i) => ({ d: `${String(date).slice(0, 4)}-${String(date).slice(4, 6)}-${String(date).slice(6, 8)}`, c: num(info.data?.[i]) })).filter((row) => row.c != null) : [];
    if (!rows.length) { failures.push(`${name}: 无数据`); continue; }
    cache.series[key] = merge(full ? [] : cache.series[key], rows);
    got += 1;
  }
  if (full && got === EDB.length) cache.edbSource = "code";
} catch (error) {
  failures.push(`经济数据: ${String(error?.message || error).slice(0, 160)}`);
}
try {
  const rows = await edb(PBOC, "最近24个月数据");
  if (rows.length) cache.pboc = rows.map(({ d, c }) => ({ m: d.slice(0, 7), t: c })).sort((a, b) => a.m.localeCompare(b.m));
} catch (error) {
  failures.push(`央行黄金储备: ${String(error?.message || error).slice(0, 160)}`);
}

if (!(cache.series.comex?.length > 0)) throw new Error(`COMEX 黄金没有数据，未发布\n${failures.join("\n")}`);
const { snapshot, forecasts, weekly } = buildGold({ series: cache.series, pboc: cache.pboc, forecasts: cache.forecasts || [], weekly: cache.weekly || [], night, generatedAt: new Date().toISOString() });
cache.forecasts = forecasts;
cache.weekly = weekly;
snapshot.meta.failures = failures;
snapshot.meta.points = Object.fromEntries(Object.entries(cache.series).map(([key, bars]) => [key, bars.length]));

await mkdir(dataDir, { recursive: true });
cache.updatedAt = new Date().toISOString();
await writeFile(cachePath, JSON.stringify(cache));
await writeFile(snapshotPath, JSON.stringify(snapshot));
const m = snapshot.model;
console.log(`金价看板 ${snapshot.meta.tradeDate}：COMEX ${snapshot.price.comex?.price}，Au9999 ${snapshot.price.au9999?.price}${snapshot.price.au9999?.session === "night" ? "（周五夜盘）" : ""}，`
  + (m.ready ? `（旧模型）4 周上涨概率 ${(m.pUp * 100).toFixed(1)}%，合理价 ${m.fair}，回测方向命中 ${(m.backtestHitRate * 100).toFixed(1)}%（${m.backtestSamples} 次）` : `模型未就绪：${m.reason}`)
  + `，Wind 调用 ${calls} 次（重试 ${retries} 次），失败 ${failures.length} 个`);
console.log(`数据点：${JSON.stringify(snapshot.meta.points)}`);
if (failures.length) console.log(failures.join("\n"));
