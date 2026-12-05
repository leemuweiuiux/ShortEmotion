// 临时探针（不合并）：周六能否拿到周五夜盘（上金所 / 上期所 20:00/21:00–02:30）的价格
import { callWindTool } from "../../api/_lib/short-emotion/wind-client.js";
const show = (label, result) => {
  const payload = JSON.parse(result?.content?.[0]?.text ?? "null");
  const v = payload?.data?.data ?? payload?.data;
  const tables = Array.isArray(v) ? v : [v];
  for (const t of tables) {
    if (!t?.columns) { console.log(label, "无表", JSON.stringify(payload).slice(0, 400)); continue; }
    console.log(`${label} 列=${t.columns.map((c) => c.name).join(",")} 行数=${t.rows.length}`);
    const rows = t.rows.length > 8 ? [...t.rows.slice(0, 3), "...", ...t.rows.slice(-5)] : t.rows;
    for (const r of rows) console.log("   ", JSON.stringify(r));
  }
};
for (const code of ["AU9999.SGE", "AU.SHF", "GC.CMX"]) {
  for (const [tool, params] of [
    ["get_index_kline", { windcode: code, begin_date: "20261202", end_date: "20261208" }],
    ["get_index_quote", { windcode: code }]
  ]) {
    try { show(`${code} ${tool}`, await callWindTool("index_data", tool, params, { timeoutMs: 60_000, fresh: true })); }
    catch (e) { console.log(`${code} ${tool} 失败`, String(e?.message || e).slice(0, 300)); }
  }
}
