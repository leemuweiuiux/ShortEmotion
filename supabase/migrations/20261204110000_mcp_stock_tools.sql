-- Market Emotion MCP 个股工具（2026-12-04）：个股分析、关注列表、每日预测
--   用 MCP Key 证明身份后，以该用户身份调用网站现有的函数（每日配额、共用报告、发布、退回），规则只有一份。
--   关注列表直接读写 exp_watchlist_* 表（与网站同一份数据），最多 10 只。

-- Key → 用户，并把本次事务的 JWT 身份设为该用户（auth.uid() 读这两个设置）
create or replace function mcp_private.act_as(p_key text)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  uid uuid := mcp_private.key_user(p_key);
begin
  if uid is null then raise exception 'invalid mcp key' using errcode = '28000'; end if;
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated')::text, true);
  return uid;
end;
$$;
revoke all on function mcp_private.act_as(text) from public, anon, authenticated;

-- 个股分析
create or replace function public.mcp_analysis_quota(p_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin perform mcp_private.act_as(p_key); return public.points_analysis_quota(); end; $$;

create or replace function public.mcp_analysis_shared(p_key text, p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin perform mcp_private.act_as(p_key); return public.analysis_shared(p_code); end; $$;

create or replace function public.mcp_analysis_charge(p_key text, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin perform mcp_private.act_as(p_key); return public.points_charge_analysis_quota(p_note); end; $$;

create or replace function public.mcp_analysis_publish(p_key text, p_code text, p_name text, p_result jsonb, p_ledger_id bigint)
returns bigint language plpgsql security definer set search_path = '' as $$
begin perform mcp_private.act_as(p_key); return public.analysis_publish(p_code, p_name, p_result, p_ledger_id); end; $$;

create or replace function public.mcp_analysis_refund(p_key text, p_ledger_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin perform mcp_private.act_as(p_key); return public.points_refund_analysis(p_ledger_id); end; $$;

-- 关注列表：读取（股票、最近的预测与结果、行情快照）
create or replace function public.mcp_watchlist_read(p_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := mcp_private.act_as(p_key);
begin
  return jsonb_build_object(
    'stocks', coalesce((select jsonb_agg(jsonb_build_object('code', s.code, 'name', s.name, 'slot', s.slot) order by s.slot)
      from public.exp_watchlist_stocks s where s.user_id = uid), '[]'::jsonb),
    'forecasts', coalesce((select jsonb_agg(jsonb_build_object('source_day', f.source_day, 'picks', f.picks) order by f.source_day desc)
      from (select * from public.exp_watchlist_forecasts where user_id = uid order by source_day desc limit 13) f), '[]'::jsonb),
    'outcomes', coalesce((select jsonb_agg(jsonb_build_object('source_day', o.source_day, 'direction', o.direction, 'result', o.result) order by o.source_day desc)
      from (select * from public.exp_watchlist_outcomes where user_id = uid order by source_day desc limit 26) o), '[]'::jsonb),
    'cached', coalesce((select jsonb_agg(jsonb_build_object('code', m.code, 'quote', m.quote))
      from public.exp_watchlist_market m where m.code in (select code from public.exp_watchlist_stocks where user_id = uid)), '[]'::jsonb)
  );
end; $$;

-- 关注列表：加入（最多 10 只；已在列表里视为成功）
create or replace function public.mcp_watchlist_add(p_key text, p_code text, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := mcp_private.act_as(p_key);
  free_slot smallint;
begin
  if p_code !~ '^(6\d{5}\.SH|[03]\d{5}\.SZ|[489]\d{5}\.BJ)$' then return jsonb_build_object('ok', false, 'reason', 'invalid_code'); end if;
  perform pg_advisory_xact_lock(hashtextextended('watchlist:' || uid::text, 0));
  if exists (select 1 from public.exp_watchlist_stocks where user_id = uid and code = p_code) then
    return jsonb_build_object('ok', true, 'added', false);
  end if;
  select min(n)::smallint into free_slot from generate_series(1, 10) n
    where n not in (select slot from public.exp_watchlist_stocks where user_id = uid);
  if free_slot is null then return jsonb_build_object('ok', false, 'reason', 'full', 'limit', 10); end if;
  insert into public.exp_watchlist_stocks (user_id, code, name, slot) values (uid, p_code, left(coalesce(nullif(p_name, ''), p_code), 40), free_slot);
  return jsonb_build_object('ok', true, 'added', true);
end; $$;

-- 关注列表：移除
create or replace function public.mcp_watchlist_remove(p_key text, p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := mcp_private.act_as(p_key);
begin
  delete from public.exp_watchlist_stocks where user_id = uid and code = p_code;
  return jsonb_build_object('ok', true, 'removed', found);
end; $$;

revoke all on function public.mcp_analysis_quota(text), public.mcp_analysis_shared(text, text), public.mcp_analysis_charge(text, text),
  public.mcp_analysis_publish(text, text, text, jsonb, bigint), public.mcp_analysis_refund(text, bigint),
  public.mcp_watchlist_read(text), public.mcp_watchlist_add(text, text, text), public.mcp_watchlist_remove(text, text) from public;
grant execute on function public.mcp_analysis_quota(text), public.mcp_analysis_shared(text, text), public.mcp_analysis_charge(text, text),
  public.mcp_analysis_publish(text, text, text, jsonb, bigint), public.mcp_analysis_refund(text, bigint),
  public.mcp_watchlist_read(text), public.mcp_watchlist_add(text, text, text), public.mcp_watchlist_remove(text, text) to anon, authenticated;
