// A股投资决策看板（2026-12-15 先上 Exp）：取数 → 用移植的页面脚本渲染成 HTML。
// 用法：node scripts/decision/refresh.mjs <数据目录> [--skip-if-fresh]
//   数据目录（decision-data 分支）：bars.json 指数与行业日线缓存；data.json 看板原始数据；pages.json 渲染好的页面。
// 清单照 lfjDashboard「A股决策投资看板_20261216/refresh.mjs」固定不变（2026-12-17 起，行业改为申万一级 31 个）：
//   指数 9、行业 31 各合并为 1 次；ETF 16、个股 20（截面与主力资金一次取）、期权 6 的接口只收单个代码，共 42 次，每次都很小；
//   一次运行约 44 次 Wind 调用，单次都在几 KB 内（规范：单次 ≤80KB，见项目文档 wind-mcp-data-rules）。
//   日线：指数与行业各自缓存，每天用截面补当天一根，只在缓存缺日或新代码时用 get_index_kline 回填
//   （每个代码约 190 个日历日、一次一个代码；换成申万一级后首次回填 31 次）。不在清单里的旧代码从缓存移除。
//   三级行业与题材（1216 版的模块 7、8）留到第二步，需分批取数后再上。
//   宏观不重复取：读 macro-data 分支的 series.json，与 /macro 同一份判断。
// 某一组这次没取到：沿用上次的数据并记在 meta.failures。
// --skip-if-fresh：备援用；同一交易日已有收盘后的完整结果时不再调用 Wind（期权合约到期要手动换月，重取也补不回来，不算缺）。盘中也能生成（meta.intraday），收盘后覆盖。
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { callWindTool, windCallStats } from "../../api/_lib/short-emotion/wind-client.js";
import { DATA_RAW_BASE } from "../../api/_lib/short-emotion/github.js";
import { buildBoard } from "../../api/_lib/macro/board.js";
import { renderPage } from "../../api/_lib/decision/kit.js";
import { PAGES } from "./pages/index.js";

const [dataDir, ...flags] = process.argv.slice(2);
if (!dataDir) throw new Error("用法：node scripts/decision/refresh.mjs <数据目录> [--skip-if-fresh]");

const INDEX_LIST = [
  ["000001.SH", "上证指数"], ["399001.SZ", "深证成指"], ["399006.SZ", "创业板指"],
  ["000688.SH", "科创50"], ["000300.SH", "沪深300"], ["000905.SH", "中证500"],
  ["000852.SH", "中证1000"], ["899050.BJ", "北证50"], ["881001.WI", "万得全A"]
];
// 申万一级行业指数（31 个，A股标准行业分类），代码与名称一一对应（2026-12-17 起，替换原 886001–886020）
const INDUSTRY_LIST = [
  ["801010.SI", "农林牧渔"], ["801030.SI", "基础化工"], ["801040.SI", "钢铁"],
  ["801050.SI", "有色金属"], ["801080.SI", "电子"], ["801110.SI", "家用电器"],
  ["801120.SI", "食品饮料"], ["801130.SI", "纺织服饰"], ["801140.SI", "轻工制造"],
  ["801150.SI", "医药生物"], ["801160.SI", "公用事业"], ["801170.SI", "交通运输"],
  ["801180.SI", "房地产"], ["801200.SI", "商贸零售"], ["801210.SI", "社会服务"],
  ["801230.SI", "综合"], ["801710.SI", "建筑材料"], ["801720.SI", "建筑装饰"],
  ["801730.SI", "电力设备"], ["801740.SI", "国防军工"], ["801750.SI", "计算机"],
  ["801760.SI", "传媒"], ["801770.SI", "通信"], ["801780.SI", "银行"],
  ["801790.SI", "非银金融"], ["801880.SI", "汽车"], ["801890.SI", "机械设备"],
  ["801950.SI", "煤炭"], ["801960.SI", "石油石化"], ["801970.SI", "环保"],
  ["801980.SI", "美容护理"]
];
const ETF_LIST = [
  ["510300.SH", "沪深300ETF"], ["510500.SH", "中证500ETF"], ["588000.SH", "科创50ETF"],
  ["159915.SZ", "创业板ETF"], ["512880.SH", "证券ETF"], ["512800.SH", "银行ETF"],
  ["512480.SH", "半导体ETF"], ["515030.SH", "新能源车ETF"], ["512690.SH", "酒ETF"],
  ["512010.SH", "医药ETF"], ["518880.SH", "黄金ETF"], ["513100.SH", "纳指ETF"],
  ["513050.SH", "中概互联网ETF"], ["159941.SZ", "纳指科技ETF"], ["511990.SH", "华宝添益"],
  ["511880.SH", "银华日利"]
];
const STOCK_LIST = [
  ["600519.SH", "贵州茅台"], ["300750.SZ", "宁德时代"], ["002594.SZ", "比亚迪"],
  ["601318.SH", "中国平安"], ["600036.SH", "招商银行"], ["000858.SZ", "五粮液"],
  ["601899.SH", "紫金矿业"], ["002415.SZ", "海康威视"], ["688981.SH", "中芯国际"],
  ["601138.SH", "工业富联"], ["300308.SZ", "中际旭创"], ["002371.SZ", "北方华创"],
  ["600900.SH", "长江电力"], ["601012.SH", "隆基绿能"], ["000001.SZ", "平安银行"],
  ["600030.SH", "中信证券"], ["601888.SH", "中国中免"], ["002230.SZ", "科大讯飞"],
  ["300059.SZ", "东方财富"], ["601127.SH", "赛力斯"]
];
// 期权合约固定（2026-12-15 定：依样用固定清单，到期后手动换月）
const OPTION_LIST = [
  ["10012993.SH", "50ETF购12月2900", "认购", "上证50ETF"],
  ["10012992.SH", "50ETF沽12月2850", "认沽", "上证50ETF"],
  ["10012433.SH", "300ETF购12月4100", "认购", "沪深300ETF"],
  ["10012434.SH", "300ETF沽12月4100", "认沽", "沪深300ETF"],
  ["10012545.SH", "300ETF购12月4000", "认购", "沪深300ETF"],
  ["10012546.SH", "300ETF沽12月4000", "认沽", "沪深300ETF"]
];

const KEEP_BARS = 130;     // 指数迷你图 120 日 + 行业 60 日收益
const LOOKBACK_DAYS = 190; // 回填日线的日历天数
const SPARK_DAYS = 120;

const readJson = (path) => readFile(path, "utf8").then(JSON.parse).catch((error) => {
  if (error.code !== "ENOENT") throw error;
  return null;
});
const num = (v) => (v === null || v === undefined || v === "" || v === "--" || !Number.isFinite(Number(v)) ? null : Number(v));
const day = (v) => { const m = String(v ?? "").match(/^(\d{4})-?(\d{2})-?(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };
const compact = (d) => d.replace(/-/g, "");
function addDays(d, n) { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
function beijingNow() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}
function payloadOf(result) {
  const payload = JSON.parse(result?.content?.[0]?.text ?? "null");
  if (!payload) throw new Error("返回为空");
  if (payload.error) throw new Error(payload.error.message || String(payload.error));
  return payload;
}
function tables(payload) {
  const value = payload?.data?.data ?? payload?.data;
  if (Array.isArray(value)) return value.filter((item) => item?.columns && Array.isArray(item.rows));
  return value?.columns && Array.isArray(value.rows) ? [value] : [];
}
const objects = (table) => { const names = table.columns.map((c) => c.name); return table.rows.map((row) => Object.fromEntries(names.map((n, i) => [n, row[i]]))); };
const pk = (o, ...ks) => { for (const k of ks) if (o && o[k] !== undefined && o[k] !== null) return o[k]; return undefined; };

async function wind(server, tool, params) {
  return payloadOf(await callWindTool(server, tool, params, { timeoutMs: 60_000, fresh: true }));
}
// 指数接口可多代码合并；基金、个股（含期权）接口只收单个代码（2026-12-15 实测 PARAM_VALIDATION_ERROR），逐个取、4 个并发。
const SINGLE_CODE = new Set(["fund_data", "stock_data"]);
/** 取截面，按 Wind代码 对回清单；单代码时回包可能不带代码列。 */
async function snapshot(server, tool, list, fields) {
  const codes = list.map(([code]) => code);
  const rows = new Map();
  const put = (payload, batch) => { for (const row of tables(payload).flatMap(objects)) rows.set(String(row["Wind代码"] || (batch.length === 1 ? batch[0] : "")).toUpperCase(), row); };
  if (!SINGLE_CODE.has(server)) put(await wind(server, tool, { windcode: codes.join(","), indexes: fields }), codes);
  else {
    let next = 0;
    const errors = [];
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next < codes.length) {
        const code = codes[next++];
        try { put(await wind(server, tool, { windcode: code, indexes: fields }), [code]); } catch (error) { errors.push(`${code} ${String(error?.message || error).slice(0, 60)}`); }
      }
    }));
    if (errors.length) console.log(`${tool} 部分代码没取到：${errors.join("；")}`);
  }
  if (!rows.size) throw new Error("没有返回数据");
  return rows;
}
async function kline(code, begin, end) {
  const [table] = tables(await wind("index_data", "get_index_kline", { windcode: code, begin_date: begin, end_date: end }));
  if (!table) throw new Error(`${code} 日线为空`);
  const cols = Object.fromEntries(table.columns.map(({ name }, i) => [name, i]));
  if (cols.TIME == null || cols.MATCH == null || cols.TURNOVER == null) throw new Error(`${code} 日线字段发生变化`);
  return table.rows
    .filter((row) => !(Number(row[cols.TURNOVER]) === 0 && Number(row[cols.VOLUME] ?? 0) === 0))
    .map((row) => ({ d: day(row[cols.TIME]), c: Number(Number(row[cols.MATCH]).toFixed(4)), t: Number(row[cols.TURNOVER]) }))
    .filter((bar) => bar.d && bar.c > 0);
}

const now = beijingNow();
const barsPath = join(dataDir, "bars.json");
const dataPath = join(dataDir, "data.json");
const pagesPath = join(dataDir, "pages.json");
const previous = (await readJson(dataPath)) || {};
const failures = [];
const OPTIONS_EXPIRED = "期权: 没有成交量（合约可能已到期，需换月）";
const guard = async (name, fn) => { try { return await fn(); } catch (error) { failures.push(`${name}: ${String(error?.message || error).slice(0, 120)}`); return null; } };

// ── 指数截面（也用来确定交易日）──
const idxRows = await snapshot("index_data", "get_index_price_indicators", INDEX_LIST, "最新交易日,中文简称,最新成交价,涨跌幅,成交额,上涨家数,下跌家数");
const tradeDate = day(idxRows.get("000001.SH")?.["最新交易日"]);
if (!tradeDate) throw new Error("上证指数快照没有最新交易日");
// 原版随时可刷新；这里盘中也能生成（记为盘中），收盘后的定时任务会用收盘数据覆盖
const intraday = tradeDate === now.day && now.minute < 15 * 60 + 5;
if (flags.includes("--skip-if-fresh") && previous.tradeDate === tradeDate && !previous.meta?.intraday && !previous.meta?.failures?.some((item) => item !== OPTIONS_EXPIRED)) {
  console.log(`已有 ${tradeDate} 的完整结果，跳过取数`);
  process.exit(0);
}

const nameOf = (row, label) => String(pk(row, "中文简称") || label);
const indices = INDEX_LIST.map(([code, label]) => {
  const o = idxRows.get(code) || {};
  return { code, name: label, price: num(o["最新成交价"]), chg: num(o["涨跌幅"]), amount: num(o["成交额"]), up: num(o["上涨家数"]), down: num(o["下跌家数"]) };
});
const db = { ...previous, indices };
const sh = indices.find((i) => i.code === "000001.SH"), sz = indices.find((i) => i.code === "399001.SZ");
const up = (sh?.up || 0) + (sz?.up || 0), down = (sh?.down || 0) + (sz?.down || 0);
if (up + down > 0) db.summary = { totalAmount: (sh?.amount || 0) + (sz?.amount || 0), totalUp: up, totalDown: down, upDownRatio: down ? Number((up / down).toFixed(2)) : null };

// ── 行业截面（申万一级名称用清单里的标准名；Wind 简称不同时只记日志）──
const indRows = await guard("行业", () => snapshot("index_data", "get_index_price_indicators", INDUSTRY_LIST, "最新交易日,中文简称,最新成交价,涨跌幅,成交额,换手率"));
if (indRows) {
  const mismatch = [];
  db.industries = INDUSTRY_LIST.map(([code, label]) => {
    const o = indRows.get(code) || {};
    const windName = nameOf(o, label);
    if (o["中文简称"] && windName !== label) mismatch.push(`${code} ${label}→${windName}`);
    return { code, name: label, price: num(o["最新成交价"]), chg: num(o["涨跌幅"]), amount: num(o["成交额"]), turnover: num(o["换手率"]) };
  }).filter((i) => i.chg !== null).sort((a, b) => b.chg - a.chg);
  if (mismatch.length) console.log(`行业 Wind 简称与清单不同（页面用清单名称）：${mismatch.join("；")}`);
}

// ── ETF ──
const etfRows = await guard("ETF", () => snapshot("fund_data", "get_fund_price_indicators", ETF_LIST, "中文简称,最新成交价,涨跌幅,成交额,IOPV,贴水率,基金规模"));
if (etfRows) db.etfs = ETF_LIST.map(([code, label]) => {
  const o = etfRows.get(code) || {};
  return { code, name: label, price: num(o["最新成交价"]), chg: num(o["涨跌幅"]), amount: num(o["成交额"]), premium: num(o["贴水率"]), scale: num(o["基金规模"]) };
});

// ── 个股截面 + 主力资金（一次取）──
const stkRows = await guard("个股", () => snapshot("stock_data", "get_stock_price_indicators", STOCK_LIST,
  "中文简称,最新成交价,涨跌幅,成交额,换手率,量比,市盈率(TTM),市净率,总市值1,流通市值,当日主力净流入额,当日主力净流入占比,近5日主力净流入额,近5日主力净流入占比"));
if (stkRows) {
  db.stocks = STOCK_LIST.map(([code, label]) => {
    const o = stkRows.get(code) || {};
    return { code, name: label, price: num(o["最新成交价"]), chg: num(o["涨跌幅"]), amount: num(o["成交额"]), turnover: num(o["换手率"]), volRatio: num(o["量比"]),
      pe: num(pk(o, "市盈率(TTM)", "市盈率(TTM)(倍)")), pb: num(pk(o, "市净率(LF)", "市净率", "市净率(倍)")), mktCap: num(pk(o, "总市值1", "总市值")), floatCap: num(o["流通市值"]) };
  });
  db.flows = STOCK_LIST.map(([code, label]) => {
    const o = stkRows.get(code) || {};
    return { code, name: label, mainIn: num(o["当日主力净流入额"]), mainInPct: num(o["当日主力净流入占比"]), main5: num(o["近5日主力净流入额"]), main5Pct: num(o["近5日主力净流入占比"]) };
  }).sort((a, b) => (b.mainIn ?? -1e18) - (a.mainIn ?? -1e18));
}

// ── 期权 ──
const optRows = await guard("期权", () => snapshot("stock_data", "get_stock_price_indicators", OPTION_LIST, "中文简称,最新成交价,涨跌幅,成交量"));
if (optRows) {
  const options = OPTION_LIST.map(([code, label, type, underlying]) => {
    const o = optRows.get(code) || {};
    return { code, windName: nameOf(o, label), label, type, underlying, price: num(o["最新成交价"]), chg: num(o["涨跌幅"]), volume: num(o["成交量"]) };
  }).filter((o) => o.price !== null && o.chg !== null && o.volume !== null);
  if (options.length) {
    const pcr = (u) => {
      const g = options.filter((o) => o.underlying === u);
      const put = g.filter((o) => o.type === "认沽").reduce((s, o) => s + (o.volume || 0), 0);
      const call = g.filter((o) => o.type === "认购").reduce((s, o) => s + (o.volume || 0), 0);
      return call ? Number((put / call).toFixed(2)) : null;
    };
    db.options = options;
    db.pcrMap = { "上证50ETF": pcr("上证50ETF"), "沪深300ETF": pcr("沪深300ETF") };
  } else failures.push(OPTIONS_EXPIRED);
}

// ── 日线缓存：指数（迷你图、温度）与行业（5/20/60 日收益）──
const bars = (await readJson(barsPath)) || {};
const wanted = new Set([...INDEX_LIST, ...INDUSTRY_LIST].map(([code]) => code));
for (const code of Object.keys(bars)) if (!wanted.has(code)) delete bars[code];
const begin = compact(addDays(tradeDate, -LOOKBACK_DAYS));
const snapshotBar = (code, chg, amount) => {
  const prior = (bars[code] || []).filter((b) => b.d < tradeDate).at(-1);
  if (!prior || chg === null) return;
  bars[code] = [...bars[code].filter((b) => b.d < tradeDate), { d: tradeDate, c: Number((prior.c * (1 + chg / 100)).toFixed(4)), t: amount }].slice(-KEEP_BARS);
};
for (const [code] of [...INDEX_LIST, ...INDUSTRY_LIST]) {
  const list = bars[code] || [];
  const last = list.filter((b) => b.d < tradeDate).at(-1)?.d;
  // 缓存够长且只差今天：用截面补；否则回填日线
  const fresh = list.length >= 61 && last && last >= addDays(tradeDate, -6);
  if (!fresh) {
    const got = await guard(`日线 ${code}`, () => kline(code, begin, compact(tradeDate)));
    if (got?.length) bars[code] = got.slice(-KEEP_BARS);
  }
  const snap = indices.find((i) => i.code === code) || (db.industries || []).find((i) => i.code === code);
  if (snap && snap.chg !== null && (bars[code] || []).at(-1)?.d !== tradeDate) snapshotBar(code, snap.chg, snap.amount);
}
// 指数迷你图：最后一点用当天收盘价，与卡片价一致
db.sparks = {};
for (const [code] of INDEX_LIST) {
  const list = (bars[code] || []).slice(-SPARK_DAYS).map((b) => ({ ...b }));
  const cur = indices.find((i) => i.code === code);
  if (list.length && cur?.price !== null && list.at(-1).d === tradeDate) list.at(-1).c = cur.price;
  if (list.length) db.sparks[code] = list;
}
db.indPerf = INDUSTRY_LIST.map(([code, label]) => {
  const s = (bars[code] || []).map((b) => b.c);
  if (s.length < 2) return null;
  const last = s.at(-1);
  const ret = (n) => (s.length > n ? Number(((last / s[s.length - 1 - n] - 1) * 100).toFixed(2)) : null);
  const name = (db.industries || []).find((i) => i.code === code)?.name || label;
  return { code, name, r5: ret(5), r20: ret(20), r60: ret(60) };
}).filter((p) => p && p.r20 !== null);

// ── 历史有效性统计（固定，来自 lfjDashboard 实算）与宏观（与 /macro 同一份）──
db.validity = JSON.parse(await readFile(new URL("./validity.json", import.meta.url), "utf8"));
const macroSeries = await guard("宏观", async () => {
  const response = await fetch(`${DATA_RAW_BASE}/macro-data/series.json`, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
});
if (macroSeries) db.macroBoard = buildBoard(macroSeries).decision;

db.tradeDate = tradeDate;
db.generatedAt = new Date().toISOString();
db.meta = { failures, intraday };

// ── 渲染各页 ──
const pages = {};
let summary = null;
for (const [key, page] of Object.entries(PAGES)) {
  const result = await guard(`页面 ${key}`, () => renderPage(page.render, { ...db, position: summary?.position })); // 总览最先渲染，其余各页引用它的总仓位
  if (result) { pages[key] = result.html; if (key === "overview") summary = result.summary; }
}
if (!pages.overview) throw new Error(`总览页渲染失败，未发布\n${failures.join("\n")}`);

await mkdir(dataDir, { recursive: true });
await writeFile(barsPath, JSON.stringify(bars));
await writeFile(dataPath, JSON.stringify(db));
await writeFile(pagesPath, JSON.stringify({ meta: { generatedAt: db.generatedAt, tradeDate, intraday, failures }, summary, pages }));
const stats = windCallStats();
console.log(`A股决策看板 ${tradeDate}：综合分 ${summary?.score}（${summary?.title}）；Wind 调用 ${stats.total} 次、${Math.round(stats.bytes / 1024)}KB，最大单次 ${Math.round((stats.maxBytes?.bytes || 0) / 1024)}KB；缺 ${failures.length} 项`);
if (failures.length) console.log(failures.join("\n"));
