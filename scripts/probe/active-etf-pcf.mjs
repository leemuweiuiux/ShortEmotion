// 探查 v5（2026-12-15 10:10）：只调用 Wind 1 次，记录原始回应，确认额度状态
import fs from "node:fs";
const key = process.env.WIND_API_KEY;
const url = "https://mcp.wind.com.cn/vserver_index_data/mcp/";
const rpc = async (method, params, session) => {
  const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${key}`, Accept: "application/json, text/event-stream", "Content-Type": "application/json", ...(session ? { "Mcp-Session-Id": session } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }) });
  return { status: res.status, session: res.headers.get("mcp-session-id"), body: (await res.text()).slice(0, 3000) };
};
const out = { at: new Date().toISOString(), keyLength: key ? key.length : 0 };
out.init = await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "shortemotion-probe", version: "1.7.0" } });
await new Promise((r) => setTimeout(r, 1500));
out.call = await rpc("tools/call", { name: "get_index_kline", arguments: { windcode: "000906.SH", begin_date: "2026-12-12", end_date: "2026-12-15", period: "1d" }, _meta: { clientVersion: "1.7.0" } }, out.init.session);
fs.mkdirSync("probe-output", { recursive: true });
fs.writeFileSync("probe-output/wind-check.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
