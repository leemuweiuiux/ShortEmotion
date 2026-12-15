-- 登录漏斗监控（2026-12-15）：用户遇到「发送验证码超时」但服务器与 Supabase 都没有记录——请求在网络上就断了。
-- 1. 浏览器可记录 client:* 事件（只记失败类型，如 client:send_timeout），网络断时先存在浏览器，下次能打开任一页时补报。
-- 2. admin_login_funnel()：今日 / 近 7 日 / 近 30 日的登录各步（去重人数）与失败次数；排除管理员与不限额账号。
-- 明细仍只保留 30 天（沿用 usage-events-retention）。

create or replace function usage_private.record(p_id uuid,p_feature text,p_action text,p_outcome text,p_source text,p_visitor uuid,p_token text)
returns boolean language plpgsql security definer set search_path='' as $$
declare uid uuid := auth.uid(); actor text;
begin
  if uid is null and p_visitor is null then return false; end if;
  -- API执行结果只接受服务器凭证，浏览器只能记录观察事件。复用现有cron服务凭证，不向浏览器暴露。
  if p_source='api' and (coalesce(p_token,'')='' or not exists(
    select 1 from vault.decrypted_secrets where name='shortemotion_cron_secret' and decrypted_secret=p_token
  )) then return false; end if;
  if p_source='browser' and (p_outcome<>'observed' or p_action !~ '^(page_view|click|submit|change|client)(:[a-z0-9_-]{1,48})?$') then return false; end if;
  actor := coalesce(uid::text,p_visitor::text);
  perform pg_advisory_xact_lock(hashtextextended(actor,0));
  if exists(select 1 from usage_private.events where id=p_id) then return true; end if;
  if (select count(*) from usage_private.events where occurred_at>now()-interval '1 minute' and
      ((uid is not null and user_id=uid) or (uid is null and visitor_id=p_visitor and user_id is null)))>=120 then return false; end if;
  insert into usage_private.events(id,user_id,visitor_id,feature,action,source,outcome)
    values(p_id,uid,p_visitor,p_feature,p_action,p_source,p_outcome);
  return true;
end $$;
revoke all on function usage_private.record(uuid,text,text,text,text,uuid,text) from public;
grant execute on function usage_private.record(uuid,text,text,text,text,uuid,text) to anon,authenticated;

create or replace function public.admin_login_funnel()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return (with staff as (select user_id from usage_private._staff()),
    ev as (
      select e.occurred_at as at, coalesce(e.user_id::text, 'v' || e.visitor_id::text) as actor, e.visitor_id, e.action, e.source, e.outcome
      from usage_private.events e
      where e.feature = 'login' and e.occurred_at >= public._sh_day_start(29)
        and (e.user_id is null or e.user_id not in (select user_id from staff))
    ),
    w as (select * from (values ('today', public._sh_day_start(0)), ('d7', public._sh_day_start(6)), ('d30', public._sh_day_start(29))) as t(k, since))
    select jsonb_object_agg(w.k, jsonb_build_object(
      'pageView', (select count(distinct actor) from ev where at >= w.since and action = 'page_view'),
      'sendClick', (select count(distinct actor) from ev where at >= w.since and action = 'click:send'),
      'sendOk', (select count(*) from ev where at >= w.since and source = 'api' and action = 'send_code' and outcome = 'success'),
      'sendFail', (select count(*) from ev where at >= w.since and source = 'api' and action = 'send_code' and outcome = 'failure'),
      'clientTimeout', (select count(*) from ev where at >= w.since and action in ('client:send_timeout', 'client:verify_timeout')),
      'clientNetwork', (select count(*) from ev where at >= w.since and action in ('client:send_network', 'client:verify_network')),
      'clientSlow', (select count(*) from ev where at >= w.since and action = 'client:send_slow'),
      'verifyOk', (select count(*) from ev where at >= w.since and source = 'api' and action = 'login' and outcome = 'success'),
      'verifyFail', (select count(*) from ev where at >= w.since and source = 'api' and action = 'login' and outcome = 'failure'),
      -- 发出验证码后 1 小时内同一浏览器没有登录成功（可能没收到信、进了垃圾邮件或放弃）
      'notVerified', (select count(*) from ev s where s.at >= w.since and s.at < now() - interval '1 hour' and s.source = 'api' and s.action = 'send_code' and s.outcome = 'success'
        and s.visitor_id is not null and not exists (select 1 from ev v where v.visitor_id = s.visitor_id and v.action = 'login' and v.outcome = 'success' and v.at between s.at and s.at + interval '1 hour'))
    )) || jsonb_build_object('generatedAt', now())
    from w);
end $$;
revoke all on function public.admin_login_funnel() from public, anon;
grant execute on function public.admin_login_funnel() to authenticated;
