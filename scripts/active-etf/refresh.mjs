// 主动ETF持仓：抓深交所每日申购赎回清单并计算（2026-12-14，先上 Exp）。
// 用法：node scripts/active-etf/refresh.mjs <数据目录> [--skip-if-fresh]
//   数据目录（active-etf-data 分支）：history.json 每日清单（首日 + 近 60 个交易日）；snapshot.json 看板数据。
// 不调用 Wind。深交所文件按「代码 + 日期」直接下载；周末、节假日没有文件（404）就跳过。
// 每次先在 158900–158930 里找出全部深市主动 ETF（名称含「主动」），以后新上市的会自动纳入。
// 某只某天的清单只数对不上：不存，记在 meta.failures，下次再补。
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { parsePcf, buildActiveEtf } from "../../api/_lib/active-etf/compute.js";

const [dataDir, ...flags] = process.argv.slice(2);
if (!dataDir) throw new Error("用法：node scripts/active-etf/refresh.mjs <数据目录> [--skip-if-fresh]");
const historyPath = join(dataDir, "history.json");
const snapshotPath = join(dataDir, "snapshot.json");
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
    if (history.days[day]?.[code] || history.empty[day]) continue;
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
    history.days[day][code] = { unit: pcf.unit, rows: pcf.rows };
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

const snapshot = buildActiveEtf({ history, generatedAt: new Date().toISOString(), failures });
if (!snapshot) throw new Error("没有任何清单，未发布");
await mkdir(dataDir, { recursive: true });
await writeFile(historyPath, JSON.stringify(history));
await writeFile(snapshotPath, JSON.stringify(snapshot));
const d1 = snapshot.periods.find((p) => p.key === "d1");
console.log(`主动ETF ${snapshot.meta.latest}：${snapshot.funds.length} 只（${snapshot.funds.map((f) => f.name).join("、")}），共 ${snapshot.meta.dates} 个交易日；今日有调仓 ${d1.active} 只；请求 ${requests} 次；失败 ${failures.length}`);
if (failures.length) console.log(failures.join("\n"));
