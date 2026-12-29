-- 功能统计补上宏观流动性、A股投资决策、主动ETF持仓三个看板（2026-12-29）。只放宽功能标识约束，不改已有数据。
-- 先在 Supabase SQL Editor 执行，再合并代码；没执行之前这三页的统计写不进去，其他页面不受影响。
begin;
alter table usage_private.events drop constraint events_feature_check;
alter table usage_private.events add constraint events_feature_check check(feature in (
  'home','about','login','shortemotion','anomalies','technicalanalysis','sectorflow','etfflow','qdii','watchlist','redemption',
  'limitup','kandian','article','account','signin','points','settings','profile','invite','legal',
  'market','themes','gold','events','secondwave','marketdata','ai','mcp','buypoints','download','changelog',
  'macro','decision','activeetf'));
commit;
