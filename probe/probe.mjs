// 第二輪：用指標代碼 / 完整指標名取月頻長歷史 + 指數月線。結果加密後寫回（倉庫是公開的，不放明文數據）。
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { randomBytes, createCipheriv, publicEncrypt, constants } from 'node:crypto';
import { callWindTool, windCallStats } from './wind-client.js';
const out = { at: new Date().toISOString(), calls: [] };
const scrub = (s) => String(s).replaceAll(process.env.WIND_API_KEY || '\u0000', '***').slice(0, 300);
const E = (metric, freq = '4', begin = '20090101', end = '20261231') => ['economic_data', 'get_economic_data', { metricIdsStr: metric, freq, beginDate: begin, endDate: end }];
const K = (c) => ['index_data', 'get_index_kline', { windcode: c, begin_date: '2009-01-01', end_date: '2026-12-10', period: '12' }];
const CODES = 'S0031645,G0005428,G0000887,M0000271,U0929600,G1122643,S0105520';
const jobs = [
  ...[['20060601', '20100331'], ['20100401', '20140331'], ['20140401', '20180331'], ['20180401', '20220331'], ['20220401', '20261231']].map(([b, e]) => E(CODES, '2', b, e)),
  E('COMEX:持仓数量:非商业多头持仓:黄金', '3', '20060601', '20261231'), E('COMEX:持仓数量:非商业空头持仓:黄金', '3', '20060601', '20261231'),
];
for (const [s, t, p] of jobs) {
  try { const r = await callWindTool(s, t, p, { timeoutMs: 90000, fresh: true }); const text = r?.content?.[0]?.text || ''; let d; try { d = JSON.parse(text); } catch { d = text.slice(0, 2000); } out.calls.push({ t, p, bytes: text.length, d }); }
  catch (e) { out.calls.push({ t, p, error: scrub(e.message) }); }
}
out.stats = windCallStats();
const key = randomBytes(32), iv = randomBytes(12);
const c = createCipheriv('aes-256-gcm', key, iv);
const body = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
mkdirSync('out', { recursive: true });
writeFileSync('out/g2.json', JSON.stringify({ k: publicEncrypt({ key: readFileSync(new URL('./pub.pem', import.meta.url)), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key).toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), b: body.toString('base64') }));
console.log('calls', out.calls.length, 'failed', out.calls.filter((x) => x.error).length, 'bytes', out.stats.bytes);
