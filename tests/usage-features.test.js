// 功能统计白名单：前端路由、服务器白名单、数据库约束三处必须一致（2026-12-04 补齐题材二波、金价、事件、MCP 等后加的页面）。
import { readFileSync } from 'node:fs';
import { FEATURES } from '../api/_lib/usage.js';

const usageJs = readFileSync('public/shared/usage.js', 'utf8');
const migration = readFileSync('supabase/migrations/20261229080000_usage_macro_decision_activeetf.sql', 'utf8');

describe('功能统计白名单', () => {
  it('前端路由用到的功能都在服务器白名单里', () => {
    const routes = JSON.parse(usageJs.match(/const routes = (\{[^}]+\})/)[1].replace(/'/g, '"'));
    for (const feature of new Set(Object.values(routes))) expect(FEATURES, feature).toContain(feature);
    for (const extra of ['marketdata', 'kandian', 'article']) expect(FEATURES).toContain(extra);
  });
  it('数据库约束与服务器白名单一致', () => {
    const list = migration.match(/add constraint events_feature_check check\(feature in \(([\s\S]*?)\)\);/)[1].match(/'([a-z]+)'/g).map((s) => s.slice(1, -1));
    expect([...list].sort()).toEqual([...FEATURES].sort());
  });
  it('新上线的一级页面都有路由', () => {
    for (const path of ['/funds', '/themes', '/gold', '/events', '/secondwave', '/ai', '/account/mcp', '/changelog', '/cookies', '/refund', '/macro', '/decision', '/activeetf']) expect(usageJs).toContain(`'${path}':`);
  });
  it('宏观、决策（含子页）、主动ETF 会记录访问；选了「仅必要」则不记录', async () => {
    const { runInNewContext } = await import('node:vm');
    const { randomUUID } = await import('node:crypto');
    const visit = (pathname, cookie = '') => {
      const sent = [];
      const document = { cookie, referrer: '', head: { append() {} }, querySelector: () => ({}), createElement: () => ({ dataset: {} }), addEventListener() {} };
      runInNewContext(usageJs, { document, location: { pathname, search: '', protocol: 'https:' }, crypto: { randomUUID }, URL, URLSearchParams, addEventListener() {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        fetch: (_url, options) => { sent.push(JSON.parse(options.body)); return Promise.resolve({ ok: true }); } });
      return sent.map((e) => `${e.feature}/${e.action}`);
    };
    const pages = { '/macro': 'macro', '/activeetf/': 'activeetf', '/decision': 'decision' };
    for (const page of ['temperature', 'funds', 'rotation', 'options', 'risk']) pages[`/decision/${page}`] = 'decision';
    for (const [path, feature] of Object.entries(pages)) {
      expect(visit(path), path).toEqual([`${feature}/page_view`]);
      expect(visit(path, 'se_consent=necessary'), path).toEqual([]);
    }
  });
});
