-- 管理后台总览重做（2026-12-05）：增长漏斗、核心数字对比上周、待办、最近注册用户。
-- 只新增一个只读函数，从现有表即时计算；全部排除管理员与不限额账号（usage_private._staff）。
-- 漏斗各步按「去重人数」独立计算：未登录按浏览器标识，登录后按账号，所以只看量级与趋势，不是严格的同一批人。

create or replace function public.admin_dashboard()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date := (now() at time zone 'Asia/Shanghai')::date;
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return (with staff as (select user_id from usage_private._staff()),
    ev as (
      select coalesce(e.user_id::text, 'v' || e.visitor_id::text) as actor, e.user_id, e.feature, e.action,
             (e.occurred_at at time zone 'Asia/Shanghai')::date as day
      from usage_private.events e
      where e.occurred_at >= public._sh_day_start(13)
        and (e.user_id is null or e.user_id not in (select user_id from staff))
    ),
    signups as (
      select u.id, u.email_confirmed_at as at, (u.email_confirmed_at at time zone 'Asia/Shanghai')::date as day
      from auth.users u
      where u.email_confirmed_at is not null and u.id not in (select user_id from staff)
    ),
    act as (
      select a.user_id, a.day from public.daily_active a
      where a.day >= today - 29 and a.user_id not in (select user_id from staff)
    ),
    win(name, d0, d1) as (values ('today', today, today), ('week', today - 6, today), ('prev', today - 13, today - 7)),
    funnel as (
      select w.name, jsonb_build_object(
        'about', (select count(distinct actor) from ev where feature = 'about' and action = 'page_view' and day between w.d0 and w.d1),
        'login', (select count(distinct actor) from ev where feature = 'login' and action = 'page_view' and day between w.d0 and w.d1),
        'send', (select count(distinct actor) from ev where feature = 'login' and action = 'click:send' and day between w.d0 and w.d1),
        'signup', (select count(*) from signups s where s.day between w.d0 and w.d1),
        'returned', (select count(*) from signups s where s.day between w.d0 and w.d1
                      and exists (select 1 from act a where a.user_id = s.id and a.day > s.day)),
        'active', (select count(distinct user_id) from act where day between w.d0 and w.d1),
        'dauAvg', round((select count(*) from act where day between w.d0 and w.d1)::numeric / (w.d1 - w.d0 + 1), 1),
        'pv', (select count(*) from ev where action = 'page_view' and day between w.d0 and w.d1),
        'visitors', (select count(distinct actor) from ev where action = 'page_view' and day between w.d0 and w.d1)
      ) as v from win w
    )
    select jsonb_build_object(
      'generatedAt', now(),
      'today', today,
      'totalUsers', (select count(*) from signups),
      'windows', (select jsonb_object_agg(name, v) from funnel),
      'recentUsers', coalesce((select jsonb_agg(r order by r->>'signedUpAt' desc) from (
        select jsonb_build_object(
          'code', public._user_code(s.id),
          'signedUpAt', s.at,
          'source', (select ss.source from usage_private.signup_source ss where ss.user_id = s.id),
          'lastActive', (select max(a.day) from public.daily_active a where a.user_id = s.id),
          'activeDays30', (select count(*) from act a where a.user_id = s.id),
          'watch', (select count(*) from public.exp_watchlist_stocks w where w.user_id = s.id),
          'features', coalesce((select jsonb_agg(f.feature order by f.n desc) from (
              select e.feature, count(*) as n from usage_private.events e
              where e.user_id = s.id and e.action = 'page_view' and e.occurred_at >= public._sh_day_start(29)
                and e.feature not in ('about', 'login', 'home', 'account', 'settings', 'legal', 'profile', 'signin', 'points')
              group by 1 order by 2 desc limit 3) f), '[]'::jsonb)
        ) as r
        from signups s order by s.at desc limit 20) x), '[]'::jsonb),
      'todo', jsonb_build_object(
        'bannersLive', (select count(*) from public.site_banners b where b.active and b.starts_at <= now() and (b.ends_at is null or b.ends_at > now())),
        'bannersEnding', (select count(*) from public.site_banners b where b.active and b.ends_at > now() and b.ends_at <= now() + interval '3 days'),
        'codesActive', (select count(*) from redemption_private.codes c where c.disabled_at is null and (c.expires_at is null or c.expires_at > now())),
        'codesEnding', (select count(*) from redemption_private.codes c where c.disabled_at is null and c.expires_at > now() and c.expires_at <= now() + interval '3 days')
      )
    ));
end $$;
revoke all on function public.admin_dashboard() from public, anon;
grant execute on function public.admin_dashboard() to authenticated;
