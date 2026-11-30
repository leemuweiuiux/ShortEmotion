// 金价看板 · Wind 数据探针
//
// 目的：上线前确认每个因子能否用 Wind 稳定取到，以及返回体积（单次上限 100KB）。
// 顺序：① 拉各 server 的工具参数说明（tools/list，不取数据）
//       ② 固定参数接口 + 候选代码（候选代码未经验证，探针就是来验证它们的）
//       ③ 固定接口取不到时，用自然语言反查正确的 Wind 代码 / 指标 ID
//
// 用法：
//   node --env-file=.env scripts/gold/probe.mjs              全部
//   node --env-file=.env scripts/gold/probe.mjs --only=P,F   只跑价格(P)、汇率(F)；另有 M=宏观/持仓、L=流动性、H=历史体积
//   node --env-file=.env scripts/gold/probe.mjs --no-schema  跳过 tools/list
//
// 输出：scripts/gold/probe-report.txt（每跑完一项就落盘，中途额度耗尽也能看到前面的结果）
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { callWindTool, getApiKeys } from "../../api/_lib/short-emotion/wind-client.js";

const REPORT_PATH = fileURLToPath(new URL("./probe-report.txt", import.meta.url));
const report = [];
const log = (line = "") => { report.push(line); console.log(line); };
const flush = () => writeFileSync(REPORT_PATH, report.join("\n"), "utf8");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const args = process.argv.slice(2);
const only = args.find((a) => a.startsWith("--only="))?.slice(7).split(",").map((s) => s.trim().toUpperCase()) || null;
const withSchema = !args.includes("--no-schema");

const ymd = (date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}${p.month}${p.day}`;
};
const today = ymd(new Date());
const daysAgo = (n) => ymd(new Date(Date.now() - n * 86_400_000));
const recent = { begin_date: daysAgo(30), end_date: today };    // 约 20 个交易日，体积小
const twoYears = { begin_date: daysAgo(730), end_date: today }; // 回填用，测体积是否超 100KB

// ── 解析（与 limitup/probe5 一致） ────────────────────────────────────
function unpack(outer) {
  const text = outer?.content?.find?.((item) => item.type === "text")?.text;
  if (!text) return outer;
  try { return JSON.parse(text); } catch { return { data: text }; }
}
function tables(payload) {
  const value = payload?.data?.data ?? payload?.data;
  if (Array.isArray(value)) return value.filter((item) => item?.columns && Array.isArray(item.rows));
  return value?.columns && Array.isArray(value.rows) ? [value] : [];
}
const rowsOf = (payload) => tables(payload).flatMap((t) => {
  const names = t.columns.map((c) => c.name);
  return t.rows.map((row) => Object.fromEntries(names.map((n, i) => [n, row[i]])));
});

// ── ① tools/list：只要参数说明，不取数据 ──────────────────────────────
const SERVER_URL = (server) => `https://mcp.wind.com.cn/vserver_${server}/mcp/`;
async function rpc(server, method, params, key) {
  const res = await fetch(SERVER_URL(server), {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
    signal: AbortSignal.timeout(20_000)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${text.slice(0, 120)}`);
  const last = text.trim().startsWith("{") ? text : text.split(/\r?\n/).filter((l) => l.startsWith("data: ")).at(-1)?.slice(6);
  return JSON.parse(last || "{}");
}
async function dumpSchemas() {
  const key = getApiKeys()[0]?.key;
  if (!key) { log("✗ 未配置 Wind key，跳过 tools/list"); return; }
  const wanted = { index_data: ["get_index_kline", "get_index_price_indicators"], economic_data: ["get_economic_data"],
    global_stock_data: ["get_global_stock_kline"], fund_data: ["get_fund_kline"] };
  for (const [server, tools] of Object.entries(wanted)) {
    try {
      await rpc(server, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "gold-probe", version: "1.0" } }, key);
      const list = (await rpc(server, "tools/list", {}, key))?.result?.tools || [];
      for (const tool of list.filter((t) => tools.includes(t.name))) {
        log(`[${server}.${tool.name}] ${String(tool.description || "").replace(/\s+/g, " ").slice(0, 300)}`);
        log(`  参数: ${JSON.stringify(tool.inputSchema?.properties || {}).slice(0, 800)}`);
        log(`  必填: ${JSON.stringify(tool.inputSchema?.required || [])}`);
      }
    } catch (error) {
      log(`[${server}] tools/list 失败: ${String(error?.message || error).slice(0, 160)}`);
    }
  }
  log("");
}

// ── ②③ 探针清单 ──────────────────────────────────────────────────────
// 自然语言 question 不得含空格（wind-client 校验）。候选代码都是待验证的猜测。
const kline = (windcode, range = recent) => ({ server: "index_data", tool: "get_index_kline", params: { windcode, ...range } });
const ask = (question) => ({ server: "analytics_data", tool: "get_financial_data", params: { question } });
const edb = (question) => ({ server: "economic_data", tool: "get_economic_data", params: { question } });

const PROBES = [
  // P 价格
  { id: "P1", note: "COMEX 黄金连续（固定接口）", ...kline("GC.CMX") },
  { id: "P2", note: "COMEX 黄金（全球证券接口，备选）", server: "global_stock_data", tool: "get_global_stock_kline", params: { windcode: "GC.CMX", ...recent } },
  { id: "P3", note: "COMEX 黄金各合约代码/到期日/成交量（反查近月代码）", ...ask("COMEX黄金期货各合约Wind代码、到期日、最新成交量、持仓量") },
  { id: "P4", note: "上金所 Au9999（固定接口）", ...kline("AU9999.SGE") },
  { id: "P5", note: "沪金主力连续（固定接口）", ...kline("AU.SHF") },
  { id: "P6", note: "价格代码反查（固定接口失败时用）", ...ask("COMEX黄金、上海黄金交易所Au9999、上期所黄金主力合约的Wind代码和最近5个交易日收盘价") },
  // L 流动性：沪金近月能否用
  { id: "L1", note: "沪金各合约成交量/持仓量（判断近月流动性）", ...ask("上海期货交易所黄金期货各合约Wind代码、最新成交量、持仓量") },
  // F 汇率
  { id: "F1", note: "美元兑人民币在岸 CNY", ...kline("USDCNY.EX") },
  { id: "F2", note: "美元兑离岸人民币 CNH", ...kline("USDCNH.FX") },
  { id: "F3", note: "美元指数", ...kline("USDX.FX") },
  { id: "F4", note: "汇率代码反查", ...ask("美元兑人民币即期汇率、美元兑离岸人民币、美元指数的Wind代码和最近5个交易日收盘价") },
  // M 宏观与持仓（经济数据库，先用自然语言拿指标ID，后续改固定 metricIdsStr）
  { id: "M1", note: "美国10年期TIPS实际收益率", ...edb("美国10年期通胀保值国债实际收益率最近20个交易日") },
  { id: "M2", note: "美国2年期国债收益率（联邦基金期货的替代）", ...edb("美国2年期国债收益率最近20个交易日") },
  { id: "M3", note: "联邦基金期货隐含利率/加息概率", ...ask("联邦基金利率期货隐含的未来6个月加息次数或隐含利率") },
  { id: "M4", note: "布伦特原油", ...ask("布伦特原油期货主力合约Wind代码和最近5个交易日收盘价") },
  { id: "M5", note: "SPDR黄金ETF持仓量", ...edb("SPDR黄金ETF持仓量最近20个交易日") },
  { id: "M6", note: "CFTC COMEX黄金非商业净多头（周频）", ...edb("CFTC黄金非商业净多头持仓最近8周") },
  { id: "M7", note: "全球/中国央行黄金储备（月频）", ...edb("中国央行黄金储备最近12个月") },
  // H 历史体积：回填两年是否超 100KB
  { id: "H1", note: "COMEX 两年日K体积（回填可行性）", ...kline("GC.CMX", twoYears) },
  { id: "H2", note: "Au9999 两年日K体积（回填可行性）", ...kline("AU9999.SGE", twoYears) }
];

async function runProbe(probe) {
  log(`──── ${probe.id} ${probe.note} ────`);
  log(`${probe.server}.${probe.tool} ${JSON.stringify(probe.params)}`);
  try {
    const raw = await callWindTool(probe.server, probe.tool, probe.params, { timeoutMs: 45_000 });
    const bytes = Buffer.byteLength(JSON.stringify(raw), "utf8");
    const rows = rowsOf(unpack(raw));
    log(`  体积 ${(bytes / 1024).toFixed(1)}KB${bytes > 100 * 1024 ? " ⚠ 超过100KB" : ""} | 行数 ${rows.length}`);
    if (rows.length) {
      log(`  列名: ${Object.keys(rows[0]).join(" | ")}`);
      log(`  首行: ${JSON.stringify(rows[0]).slice(0, 300)}`);
      if (rows.length > 1) log(`  末行: ${JSON.stringify(rows.at(-1)).slice(0, 300)}`);
    } else {
      log(`  无表格，原文: ${JSON.stringify(unpack(raw)).slice(0, 400)}`);
    }
  } catch (error) {
    const message = String(error?.message || error);
    log(`  ✗ ${message.slice(0, 220)}`);
    if (/QUOTA_ERROR/.test(message)) { log("额度耗尽，停止后续探针"); flush(); process.exit(1); }
  }
  log("");
  flush();
  await sleep(1500);
}

log(`金价看板探针 ${today} | Wind key ${getApiKeys().length} 个${only ? ` | 仅 ${only.join(",")}` : ""}`);
log("");
if (withSchema) await dumpSchemas();
for (const probe of PROBES) {
  if (only && !only.includes(probe.id[0])) continue;
  await runProbe(probe);
}
flush();
log(`报告已写入 ${REPORT_PATH}`);
process.exit(0);
