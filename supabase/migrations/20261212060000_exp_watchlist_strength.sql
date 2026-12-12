-- 关注预测 v2「强势综合分」影子运行（2026-12-12）：
--   exp_watchlist_sectors     关注股 → 申万二级行业（30 天复查）
--   exp_watchlist_industries  申万二级行业 → 成交额前 8 的同业（每周更新）
--   exp_watchlist_outcomes_v2 v2 主选 / 同行业推荐 / 看跌的结算，与 v1 分表，避免挤占 v1 历史的读取条数
--   v2 选股写在 exp_watchlist_forecasts.picks.v2，页面与 MCP 暂不读取。
create table if not exists public.exp_watchlist_sectors (
  code text primary key check (code ~ '^[0-9]{6}\.(SH|SZ|BJ)$'),
  sw_code text,
  sw_name text,
  checked date not null
);
alter table public.exp_watchlist_sectors enable row level security;
revoke all on public.exp_watchlist_sectors from anon, authenticated;
grant select, insert, update on public.exp_watchlist_sectors to service_role;

create table if not exists public.exp_watchlist_industries (
  sw_code text primary key,
  sw_name text not null,
  peers jsonb not null default '[]'::jsonb,
  refreshed date not null
);
alter table public.exp_watchlist_industries enable row level security;
revoke all on public.exp_watchlist_industries from anon, authenticated;
grant select, insert, update on public.exp_watchlist_industries to service_role;

create table if not exists public.exp_watchlist_outcomes_v2 (
  user_id uuid not null,
  source_day date not null,
  role text not null check (role in ('main', 'recommend', 'avoid')),
  result jsonb not null,
  primary key (user_id, source_day, role),
  foreign key (user_id, source_day) references public.exp_watchlist_forecasts(user_id, source_day) on delete cascade
);
alter table public.exp_watchlist_outcomes_v2 enable row level security;
revoke all on public.exp_watchlist_outcomes_v2 from anon, authenticated;
grant select on public.exp_watchlist_outcomes_v2 to authenticated;
grant select, insert, update on public.exp_watchlist_outcomes_v2 to service_role;
create policy "exp outcomes v2 select own" on public.exp_watchlist_outcomes_v2 for select to authenticated
  using ((select auth.uid()) = user_id);
