// 第一輪：看工具參數定義，並比對 LFJ 原始寫法實際命中哪些指標（短區間，省額度）
import { mkdirSync, writeFileSync } from 'node:fs';
import { callWindTool, windCallStats } from './wind-client.js';
mkdirSync('out', { recursive: true });
const out = { at: new Date().toISOString(), tools: {}, calls: [] };
const scrub = (s) => String(s).replaceAll(process.env.WIND_API_KEY || '\u0000', '***').slice(0, 300);
async function list(server) {
  const url = `https://mcp.wind.com.cn/vserver_${server}/mcp/`;
  const rpc = async (id, method, params) => {
    const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${process.env.WIND_API_KEY}`, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }), signal: AbortSignal.timeout(20000) });
    const reader = r.body.getReader(); const dec = new TextDecoder(); let t = '';
    while (true) { const { value, done } = await reader.read(); if (value) t += dec.decode(value, { stream: true }); if (done) break;
      const m = t.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()); for (const x of m) { try { const j = JSON.parse(x); if (j.result || j.error) { reader.cancel().catch(() => {}); return j; } } catch {} } }
    return JSON.parse(t);
  };
  await rpc(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'shortemotion', version: '1.7.0' } });
  return (await rpc(2, 'tools/list', {}))?.result?.tools;
}
for (const s of ['economic_data', 'index_data']) {
  try { out.tools[s] = (await list(s) || []).filter((t) => /economic|kline/.test(t.name)).map(({ name, description, inputSchema }) => ({ name, description, inputSchema })); }
  catch (e) { out.tools[s] = scrub(e.message); }
}
const E = (metric, freq, begin) => ['economic_data', 'get_economic_data', { metricIdsStr: metric, freq, beginDate: begin, endDate: '20261210' }];
const jobs = [
  E('美国CPI当月同比', '4', '20260101'), E('美国:CPI:同比', '4', '20260101'),
  E('美国国债收益率2年', '4', '20260801'), E('美国国债收益率10年', '4', '20260801'),
  E('中国DR007', '1', '20261120'), E('美国联邦基金目标利率', '4', '20260101'),
  E('中国:M1:同比,中国:M2:同比', '4', '20260801'), E('CFETS:即期汇率:美元兑人民币', '4', '20260801'),
  ['index_data', 'get_index_kline', { windcode: '000300.SH', begin_date: '20261201', end_date: '20261210' }],
];
for (const [s, t, p] of jobs) {
  try { const r = await callWindTool(s, t, p, { timeoutMs: 60000, fresh: true }); const text = r?.content?.[0]?.text || ''; let d; try { d = JSON.parse(text); } catch { d = text.slice(0, 3000); } out.calls.push({ t, p, bytes: text.length, d: text.length < 12000 ? d : text.slice(0, 5000) }); }
  catch (e) { out.calls.push({ t, p, error: scrub(e.message) }); }
}
out.stats = windCallStats();
writeFileSync('out/probe1.json', JSON.stringify(out, null, 1));
