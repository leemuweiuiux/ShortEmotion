-- Market Emotion MCP Key（2026-12-04 与产品确认）
--   用户仍用邮箱验证码登录网站；在个人中心生成 MCP Key，复制到自己的 AI 客户端使用。
--   生成 Key 前必须在 10 分钟内重新验证一次邮箱（看 JWT 的 amr 时间），每人最多 3 把，可随时撤销。
--   数据库只存 Key 的 SHA-256，完整 Key 只在生成那一刻返回一次。
--   每次 MCP 请求由服务器用 Publishable key 调用 mcp_authorize：Key 本身就是凭证，不需要 secret key。
--   限流：每把 Key 每分钟 30 次、每个用户每天 1000 次；调用记录只保留 30 天。

create schema if not exists mcp_private;
revoke all on schema mcp_private from public, anon, authenticated;

create table if not exists mcp_private.keys (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 20),
  prefix text not null,                 -- 给用户辨认用的前几位，例如 me_3f9a2c
  key_hash bytea not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists mcp_keys_user_idx on mcp_private.keys (user_id) where revoked_at is null;

create table if not exists mcp_private.calls (
  id bigint generated always as identity primary key,
  key_id bigint not null references mcp_private.keys (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  method text not null,                 -- JSON-RPC 方法；tools/call 时记工具名，例如 tools/call:get_market_sentiment
  created_at timestamptz not null default now()
);
create index if not exists mcp_calls_key_time_idx on mcp_private.calls (key_id, created_at desc);
create index if not exists mcp_calls_user_time_idx on mcp_private.calls (user_id, created_at desc);
create index if not exists mcp_calls_time_idx on mcp_private.calls (created_at);

-- 最近一次邮箱验证码验证是否在 p_seconds 秒内（JWT amr）
create or replace function mcp_private.recently_verified(p_seconds integer default 600)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((
    select max((entry ->> 'timestamp')::bigint)
    from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) entry
    where jsonb_typeof(entry) = 'object'
      and entry ->> 'method' in ('otp', 'magiclink', 'email/signup')
  ) >= extract(epoch from now())::bigint - p_seconds, false);
$$;

-- 我的 Key 列表（不含完整 Key）
create or replace function public.mcp_keys_list()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'login required' using errcode = '28000'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'prefix', k.prefix,
      'createdAt', k.created_at, 'lastUsedAt', k.last_used_at) order by k.id desc)
    from mcp_private.keys k where k.user_id = uid and k.revoked_at is null), '[]'::jsonb);
end;
$$;

-- 生成 Key：需要 10 分钟内验证过邮箱；最多 3 把
create or replace function public.mcp_key_create(p_name text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  clean_name text := left(nullif(btrim(coalesce(p_name, '')), ''), 20);
  raw text;
  new_id bigint;
begin
  if uid is null then raise exception 'login required' using errcode = '28000'; end if;
  if not mcp_private.recently_verified(600) then
    return jsonb_build_object('ok', false, 'reason', 'reverify');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('mcp_keys:' || uid::text, 0));
  if (select count(*) from mcp_private.keys where user_id = uid and revoked_at is null) >= 3 then
    return jsonb_build_object('ok', false, 'reason', 'limit', 'limit', 3);
  end if;
  raw := 'me_' || encode(extensions.gen_random_bytes(24), 'hex');
  insert into mcp_private.keys (user_id, name, prefix, key_hash)
  values (uid, coalesce(clean_name, 'MCP Key'), left(raw, 9), sha256(convert_to(raw, 'UTF8')))
  returning id into new_id;
  return jsonb_build_object('ok', true, 'id', new_id, 'key', raw, 'prefix', left(raw, 9), 'name', coalesce(clean_name, 'MCP Key'));
end;
$$;

-- 撤销 Key（立即失效）
create or replace function public.mcp_key_revoke(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'login required' using errcode = '28000'; end if;
  update mcp_private.keys set revoked_at = now() where id = p_id and user_id = uid and revoked_at is null;
  return jsonb_build_object('ok', found);
end;
$$;

-- 每次 MCP 请求：校验 Key、限流、记一笔调用。服务器用 Publishable key 调用（anon 角色），Key 本身就是凭证。
create or replace function public.mcp_authorize(p_key text, p_method text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  k mcp_private.keys;
  minute_calls integer;
  day_calls integer;
  is_unlimited boolean;
begin
  if p_key is null or p_key !~ '^me_[0-9a-f]{48}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_key');
  end if;
  select * into k from mcp_private.keys where key_hash = sha256(convert_to(p_key, 'UTF8')) and revoked_at is null;
  if not found then return jsonb_build_object('ok', false, 'reason', 'invalid_key'); end if;

  select count(*) into minute_calls from mcp_private.calls where key_id = k.id and created_at > now() - interval '1 minute';
  if minute_calls >= 30 then return jsonb_build_object('ok', false, 'reason', 'rate_limited', 'retryAfter', 60); end if;
  select count(*) into day_calls from mcp_private.calls
    where user_id = k.user_id and created_at >= ((now() at time zone 'Asia/Shanghai')::date::timestamp at time zone 'Asia/Shanghai');
  if day_calls >= 1000 then return jsonb_build_object('ok', false, 'reason', 'daily_limit'); end if;

  insert into mcp_private.calls (key_id, user_id, method) values (k.id, k.user_id, left(coalesce(nullif(p_method, ''), 'unknown'), 80));
  if k.last_used_at is null or k.last_used_at < now() - interval '5 minutes' then
    update mcp_private.keys set last_used_at = now() where id = k.id;
  end if;
  select coalesce(a.unlimited, false) into is_unlimited from public.point_accounts a where a.user_id = k.user_id;
  return jsonb_build_object('ok', true, 'userId', k.user_id, 'keyId', k.id, 'unlimited', coalesce(is_unlimited, false));
end;
$$;

revoke all on function mcp_private.recently_verified(integer) from public, anon, authenticated;
revoke all on function public.mcp_keys_list(), public.mcp_key_create(text), public.mcp_key_revoke(bigint), public.mcp_authorize(text, text) from public;
grant execute on function public.mcp_keys_list(), public.mcp_key_create(text), public.mcp_key_revoke(bigint) to authenticated;
grant execute on function public.mcp_authorize(text, text) to anon, authenticated;

-- 调用记录保留 30 天（每天北京时间 03:17 清理）
select cron.schedule('mcp-calls-retention', '17 19 * * *', $$delete from mcp_private.calls where created_at < now() - interval '30 days'$$);
