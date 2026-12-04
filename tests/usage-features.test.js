// 功能统计白名单：前端路由、服务器白名单、数据库约束三处必须一致（2026-12-04 补齐题材二波、金价、事件、MCP 等后加的页面）。
import { readFileSync } from 'node:fs';
import { FEATURES } from '../api/_lib/usage.js';

const usageJs = readFileSync('public/shared/usage.js', 'utf8');
const migration = readFileSync('supabase/migrations/20261204120000_admin_insights_ops_legal.sql', 'utf8');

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
    for (const path of ['/funds', '/themes', '/gold', '/events', '/secondwave', '/ai', '/account/mcp', '/changelog', '/cookies', '/refund']) expect(usageJs).toContain(`'${path}':`);
  });
});
