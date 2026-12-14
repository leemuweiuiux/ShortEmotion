// 主动ETF持仓：抓深交所每日申购赎回清单并计算（2026-12-14）。
// 用法：node scripts/active-etf/refresh.mjs <数据目录> [--skip-if-fresh]
//   数据目录（active-etf-data 分支）：history.json 每日清单（首日 + 近 60 个交易日）；prices.json 候选股与中证800收盘价；
//   industries.json 申万一级行业（每只只查一次）；tracking.json 信号记录；snapshot.json 看板数据。
// 清单来自深交所文件（按「代码 + 日期」下载，周末、节假日 404 跳过）。
// Wind 只取两样，都用固定参数：有信号的候选股（最多 40 只）与待结算信号的日 K 线 + 中证800；行业每次最多补 60 只。
// Wind 失败（限流、额度）时立即停止调用，沿用已有价格与行业照常发布，页面相应项显示「待更新」。
// 每次先在 158900–158930 里找出全部深市主动 ETF（名称含「主动」），以后新上市的会自动纳入。
// 某只某天的清单只数对不上：不存，记在 meta.failures，下次再补。
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { parsePcf, buildActiveEtf, fundList } from "../../api/_lib/active-etf/compute.js";
import { BENCH, candidates, pendingTrackingCodes, recentActions } from "../../api/_lib/active-etf/signals.js";
import { callWindTool, windCallStats } from "../../api/_lib/short-emotion/wind-client.js";
import { unpack } from "../../supabase/functions/exp-watchlist-daily/wind.js";
import { dailyBars } from "../../supabase/functions/exp-watchlist-daily/model.js";

const [dataDir, ...flags] = process.argv.slice(2);
if (!dataDir) throw new Error("用法：node scripts/active-etf/refresh.mjs <数据目录> [--skip-if-fresh]");
const historyPath = join(dataDir, "history.json");
const snapshotPath = join(dataDir, "snapshot.json");
const pricesPath = join(dataDir, "prices.json");
const industriesPath = join(dataDir, "industries.json");
const trackingPath = join(dataDir, "tracking.json");
const FIRST_DAY = "20261123"; // 首批主动 ETF 上市日
const CANDIDATES = Array.from({ length: 31 }, (_, i) => String(158900 + i));
const KEEP_DAYS = 60;

const readJson = (path) => readFile(path, "utf8").then(JSON.parse).catch((error) => {
  if (error.code !== "ENOENT") throw error;
  return null;
});
const beijingDay = (date = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(date).replaceAll("-", "");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const today = beijingDay();

if (flags.includes("--skip-if-fresh")) {
  const old = await readJson(snapshotPath);
  if (old?.meta?.latest === today && !old.meta.failures?.length) {
    console.log("主动ETF：今天的清单已处理，备援跳过");
    process.exit(0);
  }
}

let requests = 0;
async function fetchPcf(code, day) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await sleep(350);
    requests += 1;
    try {
      const res = await fetch(`https://reportdocs.static.szse.cn/files/text/etf/ETF${code}${day}.txt`, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36" },
        signal: AbortSignal.timeout(20_000)
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parsePcf(new TextDecoder("gbk").decode(await res.arrayBuffer()));
    } catch (error) {
      if (attempt) throw error;
    }
  }
  return null;
}

// 工作日列表（含今天），节假日靠 404 自然跳过
function weekdays(from, to) {
  const out = [];
  const d = new Date(`${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6)}T12:00:00Z`);
  const end = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6)}`;
  while (d.toISOString().slice(0, 10) <= end) {
    if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10).replaceAll("-", ""));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const history = (await readJson(historyPath)) || { funds: {}, days: {}, names: {}, empty: {} };
history.empty ||= {};
const failures = [];

// 1. 找出全部深市主动 ETF：用最近一个有文件的工作日
const recent = weekdays(FIRST_DAY, today).reverse().slice(0, 5);
let probeDay = null;
for (const day of recent) {
  if (await fetchPcf("158901", day).catch(() => null)) { probeDay = day; break; }
}
if (!probeDay) throw new Error("深交所最近几天都没有清单文件，未发布");
for (const code of CANDIDATES) {
  if (history.funds[code]) continue;
  const pcf = await fetchPcf(code, probeDay).catch(() => null);
  if (pcf?.activeName) history.funds[code] = { name: pcf.name, company: pcf.company };
}

// 2. 逐只补齐缺的日子（第一次运行会从上市日补起）
const failedDays = new Set();
for (const code of Object.keys(history.funds)) {
  for (const day of weekdays(FIRST_DAY, today)) {
    // 已有的、休市的、早于本只首日的、早于保留窗口的日子都不再请求
    if ((history.days[day]?.[code] && history.days[day][code].nav) || history.empty[day]) continue;
    if ((history.funds[code].from && day < history.funds[code].from) || (history.floor && day < history.floor)) continue;
    let pcf;
    try {
      pcf = await fetchPcf(code, day);
    } catch (error) {
      failures.push(`${code} ${day}: ${String(error.message || error).slice(0, 80)}`);
      failedDays.add(day);
      continue;
    }
    if (!pcf) continue;
    if (!pcf.complete || pcf.date !== day) { failures.push(`${code} ${day}: 清单不完整`); failedDays.add(day); continue; }
    history.days[day] ||= {};
    history.days[day][code] = { unit: pcf.unit, nav: pcf.nav, rows: pcf.rows };
    Object.assign(history.names, pcf.names);
    const from = history.funds[code].from;
    history.funds[code] = { name: pcf.name, company: pcf.company, from: from && from < day ? from : day };
  }
}
// 休市日：今天以前、全部基金都 404 的工作日，记下来以后不再请求
for (const day of weekdays(FIRST_DAY, today)) {
  if (day < recent.at(-1) && !history.days[day] && !failedDays.has(day)) history.empty[day] = true;
}

// 3. 只保留首日 + 近 60 个交易日
const dates = Object.keys(history.days).sort();
for (const day of dates.slice(1, Math.max(1, dates.length - KEEP_DAYS))) delete history.days[day];
const kept = Object.keys(history.days).sort();
if (kept.length > 1 && dates.length > kept.length) history.floor = kept[1];

// 4. Wind：候选股与待结算信号的日 K 线、中证800；新出现股票的申万一级行业
const prices = (await readJson(pricesPath)) || {};
const industries = (await readJson(industriesPath)) || {};
const tracking = (await readJson(trackingPath)) || [];
const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
const shiftIso = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
const windFailures = [];
let windStopped = false;
async function wind(server, tool, params) {
  if (windStopped) return null;
  try {
    return unpack(await callWindTool(server, tool, params, { timeoutMs: 40_000, fresh: true }));
  } catch (error) {
    windFailures.push(`${tool} ${params.windcode || ""}: ${String(error.message || error).slice(0, 80)}`);
    if (["RATE_LIMIT", "QUOTA_ERROR", "AUTH_ERROR", "TIMEOUT"].includes(error.code) || /额度|限流|受限/.test(error.message)) windStopped = true;
    return null;
  }
}
async function bars(code, begin, end) {
  const index = code === BENCH;
  const data = await wind(index ? "index_data" : "stock_data", index ? "get_index_kline" : "get_stock_kline",
    { windcode: code, begin_date: begin, end_date: end, period: "1d", aftype: "2", issusp: "1" });
  if (!data) return false;
  const rows = dailyBars(data);
  if (!rows.length) return false;
  prices[code] ||= {};
  for (const row of rows) prices[code][row.day.replaceAll("-", "")] = Number(row.close.toFixed(4));
  return true;
}
const todayIso = iso(today);
const firstIso = shiftIso(iso(FIRST_DAY), -10);
// 前复权价每次整段重取，避免除权前后口径不一
await bars(BENCH, firstIso, todayIso);
const funds = fundList(history);
const want = [...new Set([...candidates(history, funds), ...pendingTrackingCodes(tracking, prices)])];
for (const code of want) {
  const since = tracking.filter((s) => s.code === code).map((s) => iso(s.base)).sort()[0];
  const begin = since && since < firstIso ? shiftIso(since, -5) : firstIso;
  await bars(code, begin, todayIso);
}
const recentMoves = recentActions(history, funds, {});
const moved = [...new Set(Object.values(recentMoves).flatMap((days) => days.flatMap(({ list }) => list.map((a) => a.code))))];
let filled = 0;
for (const code of moved) {
  if (industries[code] || filled >= 60) continue;
  const data = await wind("stock_data", "get_stock_basicinfo", { question: `${code}所属申万一级行业名称` });
  if (!data) continue;
  const tables = (Array.isArray(data) ? data : [data]).filter((t) => t?.columns && Array.isArray(t.rows));
  const row = tables.flatMap((t) => t.rows.map((r) => Object.fromEntries(t.columns.map((c, i) => [c.name, r[i]]))))[0] || {};
  const key = Object.keys(row).find((k) => /一级行业/.test(k) && !/代码/.test(k));
  if (key && row[key]) { industries[code] = String(row[key]).replace(/\(申万\)|（申万）/g, "").trim(); filled += 1; }
}
if (windFailures.length) failures.push(...windFailures.slice(0, 5).map((m) => `Wind ${m}`));

const built = buildActiveEtf({ history, generatedAt: new Date().toISOString(), failures, prices, industries, tracking });
if (!built) throw new Error("没有任何清单，未发布");
const { snapshot } = built;
await mkdir(dataDir, { recursive: true });
await writeFile(historyPath, JSON.stringify(history));
await writeFile(pricesPath, JSON.stringify(prices));
await writeFile(industriesPath, JSON.stringify(industries));
await writeFile(trackingPath, JSON.stringify(built.tracking));
await writeFile(snapshotPath, JSON.stringify(snapshot));
const stats = windCallStats();
const count = (k) => snapshot.signals[k].length;
console.log(`主动ETF ${snapshot.meta.latest}：${snapshot.funds.length} 只，${snapshot.meta.dates} 个交易日；信号 持续加仓 ${count("accumulating")}+${count("running")}、单日大幅 ${count("single")}、持续减仓 ${count("trimming")}；行业已知 ${Object.keys(industries).length}（本次补 ${filled}）；Wind ${stats.total} 次 ${Math.round(stats.bytes / 1024)}KB${windStopped ? "（中途停止）" : ""}；清单请求 ${requests} 次；失败 ${failures.length}`);
if (failures.length) console.log(failures.join("\n"));
