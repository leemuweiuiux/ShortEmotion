-- 关注页「关联板块」标签（2026-12-16）：每只关注股票的申万二级行业与概念板块。
-- 读取关注列表时，缺少或超过 30 天的由接口在后台向 Wind 取（每次最多 2 只），写在用户自己的那一行。
alter table public.exp_watchlist_stocks add column if not exists profile jsonb;
grant update (profile) on public.exp_watchlist_stocks to authenticated;
drop policy if exists "exp watchlist update own profile" on public.exp_watchlist_stocks;
create policy "exp watchlist update own profile" on public.exp_watchlist_stocks for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
