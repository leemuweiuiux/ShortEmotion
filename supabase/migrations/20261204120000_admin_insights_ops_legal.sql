-- 管理后台数据页 + 运营功能 + 正式版法律同意（2026-12-04 决定）
--   1. 功能统计白名单补齐；明细事件仍只保留 30 天，不新增长期快照。
--   2. 注册渠道：注册时记一次首次来源（随账号保存，注销即删除）。
--   3. 数据页（用户 / 渠道 / 模块 / 路径 / 积分收支）：都从现有表即时计算，排除管理员与不限额账号。
--   4. 首页与介绍页 Banner、ChangeLog、产品更新邮件：三个独立模块。
--   5. 同意记录（协议、隐私政策、境外处理单独同意、产品更新邮件）、自助注销。

-- ── 1. 功能统计白名单 ──
alter table usage_private.events drop constraint events_feature_check;
alter table usage_private.events add constraint events_feature_check check(feature in (
  'home','about','login','shortemotion','anomalies','technicalanalysis','sectorflow','etfflow','qdii','watchlist','redemption',
  'limitup','kandian','article','account','signin','points','settings','profile','invite','legal',
  'market','themes','gold','events','secondwave','marketdata','ai','mcp','buypoints','download','changelog'));

-- 管理员与不限额账号：统计时排除，避免把自己的使用算进去。
create or replace function usage_private._staff()
returns table(user_id uuid) language sql stable security definer set search_path='' as $$
  select a.user_id from public.admin_users a
  union select p.user_id from public.point_accounts p where p.unlimited;
$$;
revoke all on function usage_private._staff() from public, anon, authenticated;

-- ── 2. 注册渠道 ──
create table if not exists usage_private.signup_source (
  user_id uuid primary key references auth.users(id) on delete cascade,
  source text not null check (source ~ '^[a-z0-9][a-z0-9_.-]{0,39}$'),
  captured_at timestamptz not null default now()
);
alter table usage_private.signup_source enable row level security;
revoke all on usage_private.signup_source from public, anon, authenticated;

-- 只给注册 1 天内的新账号写一次；老用户再次登录不覆盖。
create or replace function public.record_signup_source(p_source text)
returns boolean language plpgsql security definer set search_path='' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or p_source is null or p_source !~ '^[a-z0-9][a-z0-9_.-]{0,39}$' then return false; end if;
  if not exists (select 1 from auth.users where id = uid and created_at > now() - interval '1 day') then return false; end if;
  insert into usage_private.signup_source(user_id, source) values (uid, p_source) on conflict (user_id) do nothing;
  return true;
end $$;
revoke all on function public.record_signup_source(text) from public, anon;
grant execute on function public.record_signup_source(text) to authenticated;

-- ── 3. 数据页 ──
-- 用户与渠道：累计注册（全部历史，由账号建立时间推算）、近 30 日活跃、留存、渠道。
create or replace function public.admin_insights_users()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date := (now() at time zone 'Asia/Shanghai')::date;
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'generatedAt', now(),
    'today', today,
    'registrations', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'new', n, 'total', total) order by day) from (
      select day, n, sum(n) over (order by day) as total from (
        select (email_confirmed_at at time zone 'Asia/Shanghai')::date as day, count(*) as n
        from auth.users where email_confirmed_at is not null group by 1) d) t), '[]'::jsonb),
    'active', coalesce((select jsonb_agg(jsonb_build_object('day', d::date, 'users', (
        select count(*) from public.daily_active a where a.day = d::date and a.user_id not in (select user_id from usage_private._staff()))) order by d)
      from generate_series(today - 29, today, interval '1 day') d), '[]'::jsonb),
    'retention', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'users', n, 'd1', d1, 'd7', d7) order by day) from (
      select (u.email_confirmed_at at time zone 'Asia/Shanghai')::date as day, count(*) as n,
        case when (u.email_confirmed_at at time zone 'Asia/Shanghai')::date + 1 <= today then
          count(*) filter (where exists (select 1 from public.daily_active a where a.user_id = u.id and a.day = (u.email_confirmed_at at time zone 'Asia/Shanghai')::date + 1)) end as d1,
        case when (u.email_confirmed_at at time zone 'Asia/Shanghai')::date + 7 <= today then
          count(*) filter (where exists (select 1 from public.daily_active a where a.user_id = u.id and a.day = (u.email_confirmed_at at time zone 'Asia/Shanghai')::date + 7)) end as d7
      from auth.users u
      where u.email_confirmed_at is not null and (u.email_confirmed_at at time zone 'Asia/Shanghai')::date >= today - 29
        and u.id not in (select user_id from usage_private._staff())
      group by 1) r), '[]'::jsonb),
    'channels', coalesce((select jsonb_agg(jsonb_build_object('source', source, 'total', total, 'recent', recent, 'd1', d1, 'd1Base', d1_base, 'd7', d7, 'd7Base', d7_base) order by total desc) from (
      select coalesce(s.source, 'unknown') as source, count(*) as total,
        count(*) filter (where c.day >= today - 29) as recent,
        count(*) filter (where c.day >= today - 29 and c.day + 1 <= today) as d1_base,
        count(*) filter (where c.day >= today - 29 and c.day + 1 <= today and exists (select 1 from public.daily_active a where a.user_id = u.id and a.day = c.day + 1)) as d1,
        count(*) filter (where c.day >= today - 29 and c.day + 7 <= today) as d7_base,
        count(*) filter (where c.day >= today - 29 and c.day + 7 <= today and exists (select 1 from public.daily_active a where a.user_id = u.id and a.day = c.day + 7)) as d7
      from auth.users u
      cross join lateral (select (u.email_confirmed_at at time zone 'Asia/Shanghai')::date as day) c
      left join usage_private.signup_source s on s.user_id = u.id
      where u.email_confirmed_at is not null and u.id not in (select user_id from usage_private._staff())
      group by 1) ch), '[]'::jsonb),
    'sourceSince', (select min(captured_at) from usage_private.signup_source)
  );
end $$;

-- 模块使用：页面浏览次数（PV）与去重人数（UV），今天 / 近 7 日 / 近 30 日，附 30 日每日 PV。
create or replace function public.admin_insights_modules()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date := (now() at time zone 'Asia/Shanghai')::date;
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'generatedAt', now(),
    'since', (select min(occurred_at) from usage_private.events),
    'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.pv30 desc) from (
      select e.feature,
        count(*) filter (where e.day = today) as "pvToday",
        count(distinct e.actor) filter (where e.day = today) as "uvToday",
        count(*) filter (where e.day >= today - 6) as pv7,
        count(distinct e.actor) filter (where e.day >= today - 6) as uv7,
        count(*) as pv30,
        count(distinct e.actor) as uv30,
        count(distinct e.user_id) as users30,
        (select jsonb_agg((select count(*) from usage_private.events x
            where x.feature = e.feature and x.action = 'page_view'
              and (x.occurred_at at time zone 'Asia/Shanghai')::date = d::date
              and (x.user_id is null or x.user_id not in (select user_id from usage_private._staff()))) order by d)
          from generate_series(today - 29, today, interval '1 day') d) as daily
      from (select ev.feature, ev.user_id, coalesce(ev.user_id::text, 'v' || ev.visitor_id::text) as actor,
              (ev.occurred_at at time zone 'Asia/Shanghai')::date as day
            from usage_private.events ev
            where ev.action = 'page_view' and ev.occurred_at >= public._sh_day_start(29)
              and (ev.user_id is null or ev.user_id not in (select user_id from usage_private._staff()))) e
      group by e.feature) r), '[]'::jsonb)
  );
end $$;

-- 用户路径：按访问者切分会话（间隔 30 分钟算新会话），合并连续重复页面，统计前 N 步的流向；'_exit' 表示在此离开。
create or replace function public.admin_insights_paths(p_days integer default 7, p_steps integer default 4)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare days integer := least(greatest(coalesce(p_days, 7), 1), 30);
        steps integer := least(greatest(coalesce(p_steps, 4), 2), 6);
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return (with pv as (
      select coalesce(ev.user_id::text, 'v' || ev.visitor_id::text) as actor, ev.feature, ev.occurred_at
      from usage_private.events ev
      where ev.action = 'page_view' and ev.occurred_at >= public._sh_day_start(days - 1)
        and (ev.user_id is null or ev.user_id not in (select user_id from usage_private._staff()))
    ), marked as (
      select *, case when lag(occurred_at) over w is null or occurred_at - lag(occurred_at) over w > interval '30 minutes' then 1 else 0 end as fresh
      from pv window w as (partition by actor order by occurred_at)
    ), sessions as (
      select *, sum(fresh) over (partition by actor order by occurred_at) as sess from marked
    ), deduped as (
      select actor, sess, feature, occurred_at from (
        select *, lag(feature) over (partition by actor, sess order by occurred_at) as prev from sessions) x
      where prev is null or prev <> feature
    ), numbered as (
      select actor, sess, feature, row_number() over (partition by actor, sess order by occurred_at) as step from deduped
    ), links as (
      select a.step, a.feature as source, coalesce(b.feature, '_exit') as target, count(*) as value
      from numbered a left join numbered b on b.actor = a.actor and b.sess = a.sess and b.step = a.step + 1
      where a.step < steps group by 1, 2, 3
    )
    select jsonb_build_object(
      'generatedAt', now(), 'days', days, 'steps', steps,
      'sessions', (select count(*) from numbered where step = 1),
      'actors', (select count(distinct actor) from numbered),
      'entries', coalesce((select jsonb_agg(jsonb_build_object('feature', feature, 'value', n) order by n desc) from (select feature, count(*) n from numbered where step = 1 group by 1) e), '[]'::jsonb),
      'nodes', coalesce((select jsonb_agg(jsonb_build_object('step', step, 'feature', feature, 'value', n) order by step, n desc) from (select step, feature, count(*) n from numbered where step <= steps group by 1, 2) nd), '[]'::jsonb),
      'links', coalesce((select jsonb_agg(to_jsonb(l) order by l.step, l.value desc) from links l), '[]'::jsonb)));
end $$;

-- 积分收支：近 30 日每日入账 / 扣分（按类型）、MCP 各工具调用次数；排除管理员与不限额账号。
create or replace function public.admin_insights_points()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date := (now() at time zone 'Asia/Shanghai')::date;
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'generatedAt', now(),
    'circulating', (select coalesce(sum(balance), 0) from public.point_accounts where not unlimited),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d::date,
        'issued', (select coalesce(sum(delta), 0) from public.point_ledger l where l.delta > 0 and (l.created_at at time zone 'Asia/Shanghai')::date = d::date and l.user_id not in (select user_id from usage_private._staff())),
        'spent', (select coalesce(-sum(delta), 0) from public.point_ledger l where l.delta < 0 and (l.created_at at time zone 'Asia/Shanghai')::date = d::date and l.user_id not in (select user_id from usage_private._staff()))) order by d)
      from generate_series(today - 29, today, interval '1 day') d), '[]'::jsonb),
    'kinds', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'issued', issued, 'spent', spent, 'count', n, 'users', users) order by kind) from (
      select kind, sum(greatest(delta, 0)) issued, -sum(least(delta, 0)) spent, count(*) n, count(distinct user_id) users
      from public.point_ledger where created_at >= public._sh_day_start(29) and user_id not in (select user_id from usage_private._staff())
      group by kind) k), '[]'::jsonb),
    'mcp', coalesce((select jsonb_agg(jsonb_build_object('method', method, 'calls', n, 'users', users, 'calls7', n7) order by n desc) from (
      select method, count(*) n, count(distinct user_id) users, count(*) filter (where created_at >= public._sh_day_start(6)) n7
      from mcp_private.calls where user_id not in (select user_id from usage_private._staff()) group by method) m), '[]'::jsonb)
  );
end $$;

revoke all on function public.admin_insights_users(), public.admin_insights_modules(), public.admin_insights_paths(integer, integer), public.admin_insights_points() from public, anon;
grant execute on function public.admin_insights_users(), public.admin_insights_modules(), public.admin_insights_paths(integer, integer), public.admin_insights_points() to authenticated;

-- ── 4a. Banner（首页 / 介绍页） ──
create table if not exists public.site_banners (
  id bigint generated always as identity primary key,
  title text not null check (char_length(title) between 1 and 40),
  body text not null default '' check (char_length(body) <= 120),
  image_url text check (image_url is null or image_url ~ '^https://[a-z0-9.-]+\.supabase\.co/storage/v1/object/public/site-media/'),
  link_url text check (link_url is null or link_url ~ '^(/[A-Za-z0-9/_?=&.#-]*|https://(www\.)?lfjmwl\.com/[A-Za-z0-9/_?=&.#-]*)$'),
  link_label text check (link_label is null or char_length(link_label) <= 12),
  placements text[] not null default array['home'] check (placements <@ array['home','about'] and cardinality(placements) > 0),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);
alter table public.site_banners enable row level security;
revoke all on public.site_banners from public, anon, authenticated;

-- 公开读取：某个位置当前生效的一条（最新开始的优先）。
create or replace function public.site_banner_current(p_placement text)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce((select jsonb_build_object('id', id, 'title', title, 'body', body, 'imageUrl', image_url, 'linkUrl', link_url, 'linkLabel', link_label, 'updatedAt', updated_at)
    from public.site_banners
    where active and p_placement = any(placements) and starts_at <= now() and (ends_at is null or ends_at > now())
    order by starts_at desc, id desc limit 1), 'null'::jsonb);
$$;
revoke all on function public.site_banner_current(text) from public;
grant execute on function public.site_banner_current(text) to anon, authenticated;

create or replace function public.admin_banner_list()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'body', body, 'imageUrl', image_url, 'linkUrl', link_url, 'linkLabel', link_label,
      'placements', placements, 'startsAt', starts_at, 'endsAt', ends_at, 'active', active, 'updatedAt', updated_at,
      'live', active and starts_at <= now() and (ends_at is null or ends_at > now())) order by created_at desc)
    from public.site_banners), '[]'::jsonb);
end $$;

create or replace function public.admin_banner_save(p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare rid bigint := nullif(p->>'id', '')::bigint;
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if rid is null then
    insert into public.site_banners(title, body, image_url, link_url, link_label, placements, starts_at, ends_at, active, created_by)
    values (p->>'title', coalesce(p->>'body', ''), nullif(p->>'imageUrl', ''), nullif(p->>'linkUrl', ''), nullif(p->>'linkLabel', ''),
      coalesce((select array_agg(x) from jsonb_array_elements_text(p->'placements') x), array['home']),
      coalesce(nullif(p->>'startsAt', '')::timestamptz, now()), nullif(p->>'endsAt', '')::timestamptz, coalesce((p->>'active')::boolean, true), auth.uid())
    returning id into rid;
  else
    update public.site_banners set title = p->>'title', body = coalesce(p->>'body', ''), image_url = nullif(p->>'imageUrl', ''),
      link_url = nullif(p->>'linkUrl', ''), link_label = nullif(p->>'linkLabel', ''),
      placements = coalesce((select array_agg(x) from jsonb_array_elements_text(p->'placements') x), placements),
      starts_at = coalesce(nullif(p->>'startsAt', '')::timestamptz, starts_at), ends_at = nullif(p->>'endsAt', '')::timestamptz,
      active = coalesce((p->>'active')::boolean, active), updated_at = now()
    where id = rid;
    if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  end if;
  return jsonb_build_object('ok', true, 'id', rid);
end $$;

create or replace function public.admin_banner_delete(p_id bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.site_banners where id = p_id;
  return jsonb_build_object('ok', found);
end $$;

-- ── 4b. ChangeLog ──
create table if not exists public.changelog_entries (
  id bigint generated always as identity primary key,
  title text not null check (char_length(title) between 1 and 60),
  body text not null default '' check (char_length(body) <= 4000),
  tag text not null default 'feature' check (tag in ('feature', 'improve', 'fix')),
  published_on date not null default (now() at time zone 'Asia/Shanghai')::date,
  status text not null default 'draft' check (status in ('draft', 'published')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.changelog_entries enable row level security;
revoke all on public.changelog_entries from public, anon, authenticated;

create or replace function public.changelog_published(p_limit integer default 50)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'body', body, 'tag', tag, 'date', published_on) order by published_on desc, id desc), '[]'::jsonb)
  from (select * from public.changelog_entries where status = 'published' order by published_on desc, id desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) c;
$$;
revoke all on function public.changelog_published(integer) from public;
grant execute on function public.changelog_published(integer) to anon, authenticated;

create or replace function public.admin_changelog_list()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'body', body, 'tag', tag, 'date', published_on, 'status', status, 'updatedAt', updated_at)
    order by published_on desc, id desc) from public.changelog_entries), '[]'::jsonb);
end $$;

create or replace function public.admin_changelog_save(p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare rid bigint := nullif(p->>'id', '')::bigint;
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if rid is null then
    insert into public.changelog_entries(title, body, tag, published_on, status, created_by)
    values (p->>'title', coalesce(p->>'body', ''), coalesce(p->>'tag', 'feature'),
      coalesce(nullif(p->>'date', '')::date, (now() at time zone 'Asia/Shanghai')::date), coalesce(p->>'status', 'draft'), auth.uid())
    returning id into rid;
  else
    update public.changelog_entries set title = p->>'title', body = coalesce(p->>'body', ''), tag = coalesce(p->>'tag', tag),
      published_on = coalesce(nullif(p->>'date', '')::date, published_on), status = coalesce(p->>'status', status), updated_at = now()
    where id = rid;
    if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  end if;
  return jsonb_build_object('ok', true, 'id', rid);
end $$;

create or replace function public.admin_changelog_delete(p_id bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.changelog_entries where id = p_id;
  return jsonb_build_object('ok', found);
end $$;

revoke all on function public.admin_banner_list(), public.admin_banner_save(jsonb), public.admin_banner_delete(bigint),
  public.admin_changelog_list(), public.admin_changelog_save(jsonb), public.admin_changelog_delete(bigint) from public, anon;
grant execute on function public.admin_banner_list(), public.admin_banner_save(jsonb), public.admin_banner_delete(bigint),
  public.admin_changelog_list(), public.admin_changelog_save(jsonb), public.admin_changelog_delete(bigint) to authenticated;

-- Banner 图片：公开读取，只有管理员能上传 / 删除。
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site-media', 'site-media', true, 2097152, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do nothing;
create policy "site media admin insert" on storage.objects for insert to authenticated with check (bucket_id = 'site-media' and public._is_admin());
create policy "site media admin delete" on storage.objects for delete to authenticated using (bucket_id = 'site-media' and public._is_admin());
grant execute on function public._is_admin() to authenticated; -- 存储策略在用户身份下调用

-- ── 5. 同意记录 ──
-- 每次同意或撤回都追加一行，随账号保存；注销时一并删除。
create table if not exists public.user_consents (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('terms', 'privacy', 'cross_border', 'marketing')),
  version text not null check (version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  granted boolean not null,
  channel text not null default 'web' check (channel in ('web', 'login', 'settings', 'update', 'unsubscribe')),
  created_at timestamptz not null default now()
);
create index if not exists user_consents_user on public.user_consents(user_id, kind, created_at desc);
alter table public.user_consents enable row level security;
revoke all on public.user_consents from public, anon, authenticated;

-- 现行版本：改协议时只改这里（并更新 public/legal/versions.js）。
create or replace function public.legal_versions()
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('terms', '2026-12-05', 'privacy', '2026-12-05', 'cross_border', '2026-12-05', 'marketing', '2026-12-05');
$$;
grant execute on function public.legal_versions() to anon, authenticated;

create or replace function public.my_consents()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid := auth.uid(); v jsonb := public.legal_versions(); result jsonb := '{}'::jsonb; k text; row record;
begin
  if uid is null then return null; end if;
  foreach k in array array['terms', 'privacy', 'cross_border', 'marketing'] loop
    select version, granted, created_at into row from public.user_consents where user_id = uid and kind = k order by created_at desc, id desc limit 1;
    result := result || jsonb_build_object(k, jsonb_build_object('version', row.version, 'granted', coalesce(row.granted, false), 'at', row.created_at, 'current', v->>k));
  end loop;
  return jsonb_build_object('items', result,
    'needsUpdate', not ((result->'terms'->>'granted')::boolean and result->'terms'->>'version' = v->>'terms'
                    and (result->'privacy'->>'granted')::boolean and result->'privacy'->>'version' = v->>'privacy'
                    and (result->'cross_border'->>'granted')::boolean and result->'cross_border'->>'version' = v->>'cross_border'));
end $$;

-- p_items: [{kind, granted}]；版本一律取现行版本，不接受客户端传入的版本。
create or replace function public.record_consents(p_items jsonb, p_channel text default 'web')
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid := auth.uid(); v jsonb := public.legal_versions(); item jsonb; n integer := 0;
begin
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'login_required'); end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 4 then return jsonb_build_object('ok', false, 'reason', 'bad_request'); end if;
  for item in select * from jsonb_array_elements(p_items) loop
    if not (item->>'kind' in ('terms', 'privacy', 'cross_border', 'marketing')) or jsonb_typeof(item->'granted') <> 'boolean' then
      return jsonb_build_object('ok', false, 'reason', 'bad_request'); end if;
    insert into public.user_consents(user_id, kind, version, granted, channel)
    values (uid, item->>'kind', v->>(item->>'kind'), (item->>'granted')::boolean, coalesce(nullif(p_channel, ''), 'web'));
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'recorded', n);
end $$;

-- 自助注销：只在接口完成邮箱验证码复核后调用；删除账号即级联删除积分、关注、分析记录、发布内容、同意记录等。
create or replace function public.delete_my_account()
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'login_required'); end if;
  if exists (select 1 from public.admin_users where user_id = uid) then return jsonb_build_object('ok', false, 'reason', 'admin'); end if;
  delete from auth.users where id = uid;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.my_consents(), public.record_consents(jsonb, text), public.delete_my_account() from public, anon;
grant execute on function public.my_consents(), public.record_consents(jsonb, text), public.delete_my_account() to authenticated;

-- ── 4c. 产品更新邮件 ──
create schema if not exists mail_private;
revoke all on schema mail_private from public;
create table if not exists mail_private.broadcasts (
  id bigint generated always as identity primary key,
  subject text not null check (char_length(subject) between 1 and 80),
  body text not null check (char_length(body) <= 20000),
  audience text not null check (audience in ('all', 'active30', 'inactive30', 'test')),
  recipients integer not null default 0,
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed', 'test')),
  provider_id text,
  error text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create table if not exists mail_private.settings (key text primary key, value text not null);
alter table mail_private.broadcasts enable row level security;
alter table mail_private.settings enable row level security;
revoke all on mail_private.broadcasts, mail_private.settings from public, anon, authenticated;

-- 收件人：最近一次「产品更新邮件」同意为 true 的用户；可再按近 30 日是否活跃筛选。
create or replace function public.admin_mail_recipients(p_audience text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date := (now() at time zone 'Asia/Shanghai')::date;
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(u.email order by u.email) from auth.users u
    where u.email is not null and u.email_confirmed_at is not null
      and (select c.granted from public.user_consents c where c.user_id = u.id and c.kind = 'marketing' order by c.created_at desc, c.id desc limit 1)
      and case p_audience
        when 'active30' then exists (select 1 from public.daily_active a where a.user_id = u.id and a.day >= today - 29)
        when 'inactive30' then not exists (select 1 from public.daily_active a where a.user_id = u.id and a.day >= today - 29)
        else true end), '[]'::jsonb);
end $$;

create or replace function public.admin_mail_counts()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object('all', jsonb_array_length(public.admin_mail_recipients('all')),
    'active30', jsonb_array_length(public.admin_mail_recipients('active30')),
    'inactive30', jsonb_array_length(public.admin_mail_recipients('inactive30')),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'subject', subject, 'audience', audience, 'recipients', recipients, 'status', status, 'error', error, 'createdAt', created_at, 'finishedAt', finished_at) order by created_at desc)
      from (select * from mail_private.broadcasts order by created_at desc limit 30) b), '[]'::jsonb));
end $$;

create or replace function public.admin_mail_log(p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare rid bigint := nullif(p->>'id', '')::bigint;
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if rid is null then
    insert into mail_private.broadcasts(subject, body, audience, recipients, status, created_by)
    values (p->>'subject', p->>'body', p->>'audience', coalesce((p->>'recipients')::integer, 0), coalesce(p->>'status', 'sending'), auth.uid())
    returning id into rid;
  else
    update mail_private.broadcasts set status = coalesce(p->>'status', status), provider_id = coalesce(p->>'providerId', provider_id),
      error = left(p->>'error', 300), recipients = coalesce((p->>'recipients')::integer, recipients),
      finished_at = case when p->>'status' in ('sent', 'failed', 'test') then now() else finished_at end
    where id = rid;
  end if;
  return jsonb_build_object('ok', true, 'id', rid);
end $$;

create or replace function public.admin_mail_setting(p_key text, p_value text default null)
returns text language plpgsql security definer set search_path='' as $$
begin
  if not public._is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_key !~ '^[a-z_]{1,40}$' then return null; end if;
  if p_value is not null then
    insert into mail_private.settings(key, value) values (p_key, p_value) on conflict (key) do update set value = excluded.value;
  end if;
  return (select value from mail_private.settings where key = p_key);
end $$;

revoke all on function public.admin_mail_recipients(text), public.admin_mail_counts(), public.admin_mail_log(jsonb), public.admin_mail_setting(text, text) from public, anon;
grant execute on function public.admin_mail_recipients(text), public.admin_mail_counts(), public.admin_mail_log(jsonb), public.admin_mail_setting(text, text) to authenticated;
