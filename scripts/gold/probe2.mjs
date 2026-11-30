// 第二轮：宏观/持仓指标（经济数据库不接受自然语言，改用 analytics_data 反查）+ economic_data 全部工具参数说明
import { callWindTool, getApiKeys } from "../../api/_lib/short-emotion/wind-client.js";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const key = getApiKeys()[0]?.key;
async function rpc(method, params) {
  const res = await fetch("https://mcp.wind.com.cn/vserver_economic_data/mcp/", { method: "POST",
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }) });
  const text = await res.text();
  const last = text.trim().startsWith("{") ? text : text.split(/\r?\n/).filter((l) => l.startsWith("data: ")).at(-1)?.slice(6);
  return JSON.parse(last || "{}");
}
await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "gold-probe", version: "1.0" } });
for (const t of (await rpc("tools/list", {}))?.result?.tools || []) {
  console.log(`[economic_data.${t.name}] ${String(t.description || "").replace(/\s+/g, " ").slice(0, 400)}`);
  console.log(`  参数: ${JSON.stringify(t.inputSchema?.properties || {}).slice(0, 1200)}`);
  console.log(`  必填: ${JSON.stringify(t.inputSchema?.required || [])}`);
}
const Q = [
  ["M1", "美国10年期国债实际收益率TIPS最近10个交易日数据"],
  ["M2", "美国2年期国债收益率最近10个交易日数据"],
  ["M5", "SPDR黄金ETF持仓量最近10个交易日数据"],
  ["M6", "CFTC黄金非商业净多头持仓最近8周数据"],
  ["M7", "中国央行黄金储备最近12个月数据"],
  ["M8", "全球央行黄金储备或央行购金量最近8个季度数据"],
  ["F5", "美元兑人民币即期汇率CFETS收盘价最近10个交易日"]
];
for (const [id, question] of Q) {
  console.log(`\n──── ${id} ${question} ────`);
  try {
    const raw = await callWindTool("analytics_data", "get_financial_data", { question }, { timeoutMs: 45_000 });
    const text = raw?.content?.find?.((i) => i.type === "text")?.text || JSON.stringify(raw);
    console.log(`  体积 ${(Buffer.byteLength(text) / 1024).toFixed(1)}KB`);
    console.log(`  ${text.replace(/\s+/g, " ").slice(0, 1500)}`);
  } catch (e) { console.log(`  ✗ ${String(e?.message || e).slice(0, 200)}`); if (/QUOTA_ERROR/.test(String(e))) break; }
  await sleep(1500);
}
