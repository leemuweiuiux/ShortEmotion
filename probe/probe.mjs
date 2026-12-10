// 第二輪：用指標代碼 / 完整指標名取月頻長歷史 + 指數月線。結果加密後寫回（倉庫是公開的，不放明文數據）。
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { randomBytes, createCipheriv, publicEncrypt, constants } from 'node:crypto';
import { callWindTool, windCallStats } from './wind-client.js';
const out = { at: new Date().toISOString(), calls: [] };
const scrub = (s) => String(s).replaceAll(process.env.WIND_API_KEY || '\u0000', '***').slice(0, 300);
const E = (metric, freq = '4', begin = '20090101', end = '20261231') => ['economic_data', 'get_economic_data', { metricIdsStr: metric, freq, beginDate: begin, endDate: end }];
const K = (c) => ['index_data', 'get_index_kline', { windcode: c, begin_date: '2009-01-01', end_date: '2026-12-10', period: '12' }];
const jobs = [
  E('美国:CBOE波动率指数VIX', '1', '20261201', '20261210'), E('SPDR黄金ETF持有量', '1', '20261201', '20261210'), E('COMEX黄金非商业净持仓', '1', '20261001', '20261210'),
  E('COMEX黄金管理基金净多头', '1', '20261001', '20261210'), E('美国国债实际收益率10年', '1', '20261201', '20261210'), E('美国10年期盈亏平衡通胀率', '1', '20261201', '20261210'),
  E('伦敦现货黄金价格', '1', '20261201', '20261210'), E('M0000271,G0000887', '2', '20261101', '20261210'), E('M0000271,G0000887', '3', '20261101', '20261210'),
  ['index_data', 'get_index_kline', { windcode: 'GC.CMX', begin_date: '2006-06-01', end_date: '2006-09-01', period: '11' }],
  ['index_data', 'get_index_kline', { windcode: 'VIX.GI', begin_date: '2026-11-01', end_date: '2026-12-10', period: '11' }],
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
writeFileSync('out/g1.json', JSON.stringify({ k: publicEncrypt({ key: readFileSync(new URL('./pub.pem', import.meta.url)), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key).toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), b: body.toString('base64') }));
console.log('calls', out.calls.length, 'failed', out.calls.filter((x) => x.error).length, 'bytes', out.stats.bytes);
