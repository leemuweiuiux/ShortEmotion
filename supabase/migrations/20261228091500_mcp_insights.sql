-- No request bodies, client strings, or keys in analytics. Raw events expire with calls.
alter table mcp_private.calls add column client_family text,
  add column outcome text, add column receipt uuid;
create unique index calls_pending_receipt on mcp_private.calls(receipt) where receipt is not null;

-- Reuse the existing limits and single call insert. currval is session-local.
create function public.mcp_begin_tool(p_key text,p_method text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a jsonb; ticket uuid := gen_random_uuid();
begin
  a := public.mcp_authorize(p_key,p_method);
  if a->>'ok'='true' and p_method like 'tools/call:%' then
    update mcp_private.calls set receipt=ticket
      where id=currval(pg_get_serial_sequence('mcp_private.calls','id'))
        and key_id=(a->>'keyId')::bigint;
    if found then return a || jsonb_build_object('receipt',ticket); end if;
  end if;
  return a;
end $$;

create function public.mcp_finish_tool(p_receipt uuid,p_client text,p_result text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  update mcp_private.calls set receipt=null,
    client_family=case when p_client in ('ChatGPT','Claude','Cursor','Codex','Cherry Studio','Cline','Windsurf','Kimi') then p_client end,
    outcome=case when p_result in ('ok','rpc','points','input','data','tool','transport') then p_result end
    where receipt=p_receipt and created_at>now()-interval '1 hour';
  return found;
end $$;
revoke all on function public.mcp_begin_tool(text,text),public.mcp_finish_tool(uuid,text,text) from public;
grant execute on function public.mcp_begin_tool(text,text),public.mcp_finish_tool(uuid,text,text) to anon,authenticated;

create table mcp_private.daily_usage(
  day date primary key, calls bigint, users bigint, known bigint, successes bigint, net_points bigint
);
-- Recompute recent complete days before the raw log expires. Keep only anonymous totals.
create function mcp_private.refresh_daily() returns void language sql set search_path='' as $$
  with staff as materialized (select user_id from usage_private._staff()),
  c as (
    select (created_at at time zone 'Asia/Shanghai')::date as day,count(*) calls,count(distinct user_id) users,
      count(outcome) known,count(*) filter(where outcome='ok') successes
    from mcp_private.calls where method like 'tools/call:%' and created_at>=public._sh_day_start(29)
      and user_id not in (select user_id from staff) group by 1
  ), p as (
    select (created_at at time zone 'Asia/Shanghai')::date as day,-sum(delta) net_points
    from public.point_ledger where kind in ('mcp','mcp_refund') and created_at>=public._sh_day_start(29)
      and user_id not in (select user_id from staff) group by 1
  )
  insert into mcp_private.daily_usage
  select day,coalesce(calls,0),coalesce(users,0),coalesce(known,0),coalesce(successes,0),coalesce(net_points,0)
    from (select (now() at time zone 'Asia/Shanghai')::date-i as day from generate_series(1,29) i) d
    left join c using(day) left join p using(day) where day>=date '2026-12-04'
  on conflict(day) do update set calls=excluded.calls,users=excluded.users,known=excluded.known,
    successes=excluded.successes,net_points=excluded.net_points;
$$;
revoke all on function mcp_private.refresh_daily() from public,anon,authenticated;
select mcp_private.refresh_daily();
select cron.schedule('mcp-daily-usage','15 16 * * *','select mcp_private.refresh_daily()');

create function public.admin_insights_mcp(p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  n integer := case when p_days=7 then 7 else 30 end;
  since_ts timestamptz := public._sh_day_start(n-1);
  today date := (now() at time zone 'Asia/Shanghai')::date;
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode='42501'; end if;
  return (
    with staff as materialized (select user_id from usage_private._staff()),
    raw as materialized (
      select user_id,created_at,(created_at at time zone 'Asia/Shanghai')::date as day,
        substr(method,12) tool,client_family,outcome
      from mcp_private.calls where created_at>=public._sh_day_start(29)
        and method like 'tools/call:%' and length(method)>11 and user_id not in (select user_id from staff)
    ), c as materialized (select * from raw where created_at>=since_ts),
    first_key as (
      select user_id,min(created_at) t from mcp_private.keys where user_id not in (select user_id from staff) group by 1
    ), visits as (
      select user_id,min(occurred_at) t from usage_private.events
      where feature in ('ai','mcp') and action='page_view' and occurred_at>=since_ts
        and user_id is not null and user_id not in (select user_id from staff) group by 1
    ), ledger as (
      select user_id,created_at,delta from public.point_ledger where kind in ('mcp','mcp_refund')
        and created_at>=since_ts and user_id not in (select user_id from staff)
    ), cohort as (
      select k.user_id,v.t<=k.t visited,count(c.user_id) calls,count(distinct c.day) days,
        (select -sum(delta) from ledger l where l.user_id=k.user_id and l.created_at>=k.t) spent
      from first_key k left join visits v using(user_id) left join c on c.user_id=k.user_id and c.created_at>=k.t
      where k.t>=since_ts group by k.user_id,k.t,v.t
    ), retention as (
      select user_id,bool_or(day>=today-6) active from raw where day>=today-13
      group by user_id having bool_or(day<today-6)
    )
    select jsonb_build_object(
      'days',n,'today',today,'calls',count(*),'users',count(distinct user_id),
      'known',count(outcome),'ok',count(*) filter(where outcome='ok'),
      'spent',coalesce((select -sum(delta) from ledger where delta<0),0),
      'refund',coalesce((select sum(delta) from ledger where delta>0),0),
      'newUsers',(select count(*) from cohort),'activated',(select count(*) from cohort where calls>0),
      'keys',(select count(*) from mcp_private.keys where created_at>=since_ts and user_id not in (select user_id from staff)),
      'visits',(select count(*) from visits),
      'funnel',(select jsonb_build_array(count(*),count(*) filter(where calls>0),count(*) filter(where calls>=2),
        count(*) filter(where days>=2),count(*) filter(where days>=2 and spent>0)) from cohort where visited),
      'prior',(select count(*) from retention),'retained',(select count(*) from retention where active),
      'trend',(select jsonb_agg(d order by day) from (
        select today-i as day,count(c.user_id) calls,count(distinct c.user_id) users
        from generate_series(0,n-1) i left join c on c.day=today-i group by i) d),
      'history',(select jsonb_agg(h order by day) from mcp_private.daily_usage h where day>=today-90),
      'tools',(select jsonb_agg(t order by calls desc,tool) from (
        select tool,count(*) calls,count(distinct user_id) users,count(outcome) known,count(*) filter(where outcome='ok') ok
        from c group by tool order by calls desc,tool limit 100) t),
      'clients',(select jsonb_agg(t order by calls desc) from (
        select coalesce(client_family,'未识别') label,count(*) calls,count(distinct user_id) users from c group by 1) t),
      'errors',(select jsonb_agg(t order by calls desc) from (
        select outcome label,count(*) calls,count(distinct user_id) users from c where outcome<>'ok' group by 1) t)
    ) from c
  );
end $$;
revoke all on function public.admin_insights_mcp(integer) from public,anon;
grant execute on function public.admin_insights_mcp(integer) to authenticated;

