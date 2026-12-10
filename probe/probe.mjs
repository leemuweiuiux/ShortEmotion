// 第二輪：用指標代碼 / 完整指標名取月頻長歷史 + 指數月線。結果加密後寫回（倉庫是公開的，不放明文數據）。
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { randomBytes, createCipheriv, publicEncrypt, constants } from 'node:crypto';
import { callWindTool, windCallStats } from './wind-client.js';
const out = { at: new Date().toISOString(), calls: [] };
const scrub = (s) => String(s).replaceAll(process.env.WIND_API_KEY || '\u0000', '***').slice(0, 300);
const E = (metric, freq = '4', begin = '20090101', end = '20261231') => ['economic_data', 'get_economic_data', { metricIdsStr: metric, freq, beginDate: begin, endDate: end }];
const K = (c) => ['index_data', 'get_index_kline', { windcode: c, begin_date: '2009-01-01', end_date: '2026-12-10', period: '12' }];
const jobs = [
  E('M0001383,M0001385'), E('G0000887,G0000891,G0000027'), E('M1006337,M0067855'), E('M0000162', '1', '20090101'),
  E('中国:社会融资规模存量:同比'), E('中国:制造业PMI'), E('中国:CPI:当月同比'), E('中国:PPI:当月同比'),
  E('中国:产成品存货:规模以上工业企业:同比'), E('中国:营业收入:规模以上工业企业:累计同比'), E('中国:中债国债到期收益率:10年'),
  E('美国:ISM制造业PMI'), E('美元指数'), E('中国:贷款市场报价利率(LPR):1年'), E('中国:逆回购利率:7天'),
  E('G0000887', '1', '20261101', '20261210'),
  K('000300.SH'), K('881001.WI'),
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
writeFileSync('out/r2.json', JSON.stringify({ k: publicEncrypt({ key: readFileSync(new URL('./pub.pem', import.meta.url)), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key).toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), b: body.toString('base64') }));
console.log('calls', out.calls.length, 'failed', out.calls.filter((x) => x.error).length, 'bytes', out.stats.bytes);
