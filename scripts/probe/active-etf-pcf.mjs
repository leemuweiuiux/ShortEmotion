// 一次性探查（2026-12-14）：主动 ETF 申购赎回清单（PCF）能否稳定取得。
// 只读，不写任何数据分支；结果写到 probe-output/ 由工作流提交回探查分支。
import fs from "node:fs";
import { callWindTool, getApiKeys } from "../../api/_lib/short-emotion/wind-client.js";

const out = [];
const log = (title, value) => {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  out.push(`\n===== ${title} =====\n${text}`);
  console.log(`\n===== ${title} =====\n${text.slice(0, 4000)}`);
};
const textOf = (result) => (result?.content || []).map((c) => c.text || "").join("\n");

// ── A. Wind fund_data 工具说明（tools/list）──
async function rawRpc(url, key, method, params, sessionId) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      ...(sessionId ? { "Mcp-Session-Id": sessionId } : {})
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params })
  });
  const body = await res.text();
  return { status: res.status, session: res.headers.get("mcp-session-id"), body };
}
try {
  const key = getApiKeys()[0]?.key;
  const url = "https://mcp.wind.com.cn/vserver_fund_data/mcp/";
  const init = await rawRpc(url, key, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "shortemotion-probe", version: "1.7.0" } });
  await new Promise((r) => setTimeout(r, 1200));
  const list = await rawRpc(url, key, "tools/list", {}, init.session);
  const raw = list.body.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).pop() || list.body;
  let tools = [];
  try { tools = JSON.parse(raw).result.tools; } catch {}
  log("A. fund_data tools/list", tools.length
    ? tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }))
    : { status: list.status, body: list.body.slice(0, 3000) });
} catch (e) { log("A. tools/list 失败", String(e)); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function tryWind(title, server, tool, params) {
  await sleep(1500);
  try {
    const r = await callWindTool(server, tool, params, { timeoutMs: 60_000, fresh: true });
    const t = textOf(r);
    log(`${title}（${Buffer.byteLength(t)} bytes）`, t.slice(0, 12000));
    return t;
  } catch (e) {
    log(`${title} 失败`, `${e.code || ""} ${e.message}`);
    return "";
  }
}

// ── B. 找出全部主动 ETF 代码 ──
const list = await tryWind("B. search_funds 主动ETF名单", "fund_data", "search_funds",
  { question: "筛选沪深交易所上市的主动管理型ETF，返回基金代码、基金简称、上市日期、基金管理人" });
const codes = [...new Set((list.match(/\b(?:1[56]\d{4}|5[0-9]\d{4})\.(?:SZ|SH)\b/g) || []))];
log("B2. 解析到的代码", codes);
const sample = codes.length ? codes.slice(0, 2) : ["581010.SH", "581050.SH"];
const szSample = codes.find((c) => c.endsWith(".SZ"));

// ── C. Wind 能否给出持仓 / 申赎清单 ──
for (const code of sample) {
  await tryWind(`C1. get_fund_holdings ${code}（只给代码）`, "fund_data", "get_fund_holdings", { windcode: code });
  await tryWind(`C2. get_fund_holdings ${code}（问申赎清单）`, "fund_data", "get_fund_holdings", { windcode: code, question: "最新申购赎回清单的全部成份股、数量、现金替代标志" });
  await tryWind(`C3. get_fund_info ${code}`, "fund_data", "get_fund_info", { windcode: code });
}
await tryWind("C4. search_funds 问PCF", "fund_data", "search_funds",
  { question: `${sample[0]}最新一个交易日的申购赎回清单成份股、股数` });

// ── D. 交易所官网能否从 GitHub Actions 访问 ──
const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36", Referer: "https://www.sse.com.cn/" };
async function tryUrl(title, url, headers = UA) {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    const buf = Buffer.from(await res.arrayBuffer());
    let text = buf.toString("utf8");
    if (/charset=gb|gbk|gb2312/i.test(res.headers.get("content-type") || "")) text = new TextDecoder("gbk").decode(buf);
    log(`${title} → HTTP ${res.status} ${res.headers.get("content-type")} ${buf.length}B`, text.slice(0, 3000));
    return text;
  } catch (e) { log(`${title} 失败`, String(e)); return ""; }
}
const sseList = await tryUrl("D1. 上交所 ETF 申赎清单列表页", "https://www.sse.com.cn/disclosure/fund/etflist/");
const links = [...new Set((sseList.match(/(?:https?:)?\/\/[^"' ]*(?:etf|ETF)[^"' ]*/g) || []))].slice(0, 40);
log("D1b. 列表页中的 ETF 相关链接", links);
const today = "20261214", prev = "20261211";
for (const code of [szSample?.slice(0, 6), "159919"].filter(Boolean)) {
  for (const d of [today, prev]) {
    await tryUrl(`D2. 深交所 PCF ${code} ${d}`, `https://reportdocs.static.szse.cn/files/text/etf/ETF${code}${d}.txt`, { "User-Agent": UA["User-Agent"] });
  }
}
await tryUrl("D3. 深交所首页（连通性）", "https://www.szse.cn/", { "User-Agent": UA["User-Agent"] });

fs.mkdirSync("probe-output", { recursive: true });
fs.writeFileSync("probe-output/active-etf-pcf.txt", out.join("\n"));
