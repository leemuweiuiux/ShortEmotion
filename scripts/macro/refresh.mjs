// 宏观流动性看板：取数并计算（2026-12-10，先上 Exp）。
// 用法：node scripts/macro/refresh.mjs <数据目录> [--skip-if-fresh]
//   数据目录（macro-data 分支）：series.json 各指标月度序列；snapshot.json 看板数据。
// 取数：固定指标代码，5 次调用（合计约 45KB；2026-12-15 起 PPI 并入第三组，调用次数不变），每次整段重取，数据修订会自动带入。
//   只认代码与名称都对得上的序列，绝不退而求其次拿别的指标（lfjDashboard 原版按名称模糊匹配，曾把 ISM 就业分项当成 PMI）。
// 某个指标这次没取到：沿用上次的序列并记在 meta.failures；太旧时由 compute.js 判为缺数据。
// --skip-if-fresh：备援用；最近一次 17:50 主取已完整生成时不再调用 Wind（备援拖到次日凌晨也算）。
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { callWindTool, windCallStats } from "../../api/_lib/short-emotion/wind-client.js";
import { coveredByPrimary } from "../../api/_lib/backup-window.js";
import { buildMacro } from "../../api/_lib/macro/compute.js";

const [dataDir, ...flags] = process.argv.slice(2);
if (!dataDir) throw new Error("用法：node scripts/macro/refresh.mjs <数据目录> [--skip-if-fresh]");
const seriesPath = join(dataDir, "series.json");
const snapshotPath = join(dataDir, "snapshot.json");

const BEGIN = "20200101";
// [键, 指标代码, 名称（必须以此开头）]
const GROUPS = [
  { begin: BEGIN, items: [["m1", "M0001383", "中国:M1:同比"], ["m2", "M0001385", "中国:M2:同比"], ["sf", "M5525763", "中国:社会融资规模存量:同比"]] },
  { begin: BEGIN, items: [["dr", "M1006337", "DR007"], ["cn10", "M1000037", "中国:银行间国债到期收益率:10年"], ["cny", "M0067855", "CFETS:即期汇率:美元兑人民币"]] },
  { begin: BEGIN, items: [["pmi", "M0017126", "中国:制造业PMI"], ["cpi", "M0000612", "中国:CPI:当月同比"], ["ppi", "M0001227", "中国:PPI:"], ["inv", "M0000561", "中国:产成品存货:规模以上工业企业:同比"], ["rev", "M5767812", "中国:营业收入:规模以上工业企业:累计同比"]] },
  { begin: BEGIN, items: [["us10", "G0000891", "美国:国债收益率:10年"], ["us2", "G0000887", "美国:国债收益率:2年"], ["uscpi", "G0000027", "美国:CPI:非季调:同比"], ["uspmi", "G0002323", "美国:ISM:制造业PMI"], ["dxy", "M0000271", "美元指数"]] },
  // 只在调整利率的月份有值
  { begin: "20150101", items: [["fed", "M0000162", "美国:联邦基金目标利率:上限"]] }
];

const readJson = (path) => readFile(path, "utf8").then(JSON.parse).catch((error) => {
  if (error.code !== "ENOENT") throw error;
  return null;
});
const beijingDay = (date = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(date);

if (flags.includes("--skip-if-fresh")) {
  const old = await readJson(snapshotPath);
  if (!old?.meta?.failures?.length && coveredByPrimary(old?.meta?.generatedAt, { primaryAt: 17 * 60 + 50 })) {
    console.log(`宏观流动性：最近一次主取已生成（${old.meta.generatedAt}），备援跳过`);
    process.exit(0);
  }
}

async function fetchGroup({ begin, items }) {
  const result = await callWindTool("economic_data", "get_economic_data", {
    metricIdsStr: items.map(([, code]) => code).join(","), freq: "4", beginDate: begin, endDate: `${beijingDay().slice(0, 4)}1231`
  }, { timeoutMs: 60_000, fresh: true });
  const payload = JSON.parse(result?.content?.[0]?.text ?? "null");
  if (!payload || payload.error) throw new Error(payload?.error?.message || "返回为空");
  const dates = payload.data?.date || [];
  const out = {};
  for (const [key, code, name] of items) {
    const info = (payload.data?.indicatorInfo || []).find((item) => item.code === code && String(item.name).startsWith(name));
    if (!info) continue;
    const rows = dates.map((date, i) => [String(date).slice(0, 6), info.data?.[i]]).filter(([, v]) => v !== null && v !== undefined && Number.isFinite(Number(v)));
    if (rows.length) out[key] = Object.fromEntries(rows.map(([m, v]) => [m, Number(Number(v).toFixed(4))]));
  }
  return out;
}

const series = (await readJson(seriesPath)) || {};
const failures = [];
for (const group of GROUPS) {
  let got = {};
  let message = "没有对应的指标";
  for (let attempt = 0; attempt < 2 && group.items.some(([key]) => !got[key]); attempt += 1) {
    try {
      got = await fetchGroup(group);
    } catch (error) {
      message = String(error?.message || error).slice(0, 120);
    }
  }
  for (const [key, code] of group.items) {
    if (got[key]) series[key] = got[key];
    else failures.push(`${key}(${code}): ${message}`);
  }
}
if (failures.length === GROUPS.flatMap((group) => group.items).length) throw new Error(`宏观数据全部取不到，未发布\n${failures.join("\n")}`);

const snapshot = buildMacro({ series, generatedAt: new Date().toISOString(), failures });
await mkdir(dataDir, { recursive: true });
await writeFile(seriesPath, JSON.stringify(series));
await writeFile(snapshotPath, JSON.stringify(snapshot));
const stats = windCallStats();
console.log(`宏观流动性 ${snapshot.meta.month}：整体${snapshot.overall.label}；${snapshot.blocks.map((b) => `${b.name}${b.label}`).join("、")}；Wind 调用 ${stats.total} 次、${Math.round(stats.bytes / 1024)}KB，缺 ${failures.length} 个`);
if (failures.length) console.log(failures.join("\n"));
