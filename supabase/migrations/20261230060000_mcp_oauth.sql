-- MCP 登录授权（OAuth 2.1 授权码 + PKCE）：让 ChatGPT 与 Claude 网页版不用复制 Key 就能连接。
--   用户在 /oauth/authorize 同意后产生一次性授权码（5 分钟有效，只存 SHA-256）；
--   AI 客户端用授权码与 PKCE 验证值换到凭证。凭证就是一把 MCP Key（mcp_private.keys，oauth_client 记客户端名称），
--   所以限流、积分、调用记录、撤销都沿用现有规则，既有的 Key 与函数不受影响。
--   同意前与生成 Key 一样，要在 10 分钟内验证过邮箱。

alter table mcp_private.keys add column if not exists oauth_client text check (char_length(oauth_client) between 1 and 40);

create table if not exists mcp_private.oauth_codes (
  code_hash bytea primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  client_id text not null,
  client_name text not null,
  redirect_uri text not null,
  code_challenge text not null,
  resource text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  key_id bigint references mcp_private.keys (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists mcp_oauth_codes_time_idx on mcp_private.oauth_codes (created_at);
create index if not exists mcp_oauth_codes_user_idx on mcp_private.oauth_codes (user_id);

-- 用户同意：产生一次性授权码
create or replace function public.mcp_oauth_approve(p_client_id text, p_client_name text, p_redirect_uri text, p_challenge text, p_resource text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  raw text;
begin
  if uid is null then raise exception 'login required' using errcode = '28000'; end if;
  if coalesce(p_challenge, '') !~ '^[A-Za-z0-9_-]{43}$' or coalesce(char_length(p_client_id), 0) not between 1 and 2000
    or coalesce(char_length(p_redirect_uri), 0) not between 1 and 500 or coalesce(char_length(p_resource), 0) not between 1 and 200
    or coalesce(btrim(p_client_name), '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_request');
  end if;
  if not mcp_private.recently_verified(600) then return jsonb_build_object('ok', false, 'reason', 'reverify'); end if;
  raw := encode(extensions.gen_random_bytes(32), 'hex');
  insert into mcp_private.oauth_codes (code_hash, user_id, client_id, client_name, redirect_uri, code_challenge, resource, expires_at)
  values (sha256(convert_to(raw, 'UTF8')), uid, p_client_id, left(btrim(p_client_name), 40), p_redirect_uri, p_challenge, p_resource, now() + interval '5 minutes');
  return jsonb_build_object('ok', true, 'code', raw);
end;
$$;

-- 授权码换凭证：授权码本身加上 PKCE 验证值就是凭证，服务器用 Publishable key 调用。
-- 授权码只能用一次；再次使用视为外泄，撤销之前换出的凭证。同一客户端最多保留 3 个连接，超出时撤销最早的。
create or replace function public.mcp_oauth_exchange(p_code text, p_client_id text, p_redirect_uri text, p_verifier text, p_resource text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c mcp_private.oauth_codes;
  raw text;
  new_id bigint;
begin
  if p_code is null or p_code !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok', false); end if;
  select * into c from mcp_private.oauth_codes where code_hash = sha256(convert_to(p_code, 'UTF8')) for update;
  if not found then return jsonb_build_object('ok', false); end if;
  if c.used_at is not null then
    update mcp_private.keys set revoked_at = now() where id = c.key_id and revoked_at is null;
    return jsonb_build_object('ok', false);
  end if;
  update mcp_private.oauth_codes set used_at = now() where code_hash = c.code_hash;
  if c.expires_at < now() or c.client_id is distinct from p_client_id or c.redirect_uri is distinct from p_redirect_uri
    or c.resource is distinct from p_resource or coalesce(p_verifier, '') !~ '^[A-Za-z0-9._~-]{43,128}$'
    or c.code_challenge <> rtrim(translate(encode(sha256(convert_to(p_verifier, 'UTF8')), 'base64'), '+/', '-_'), '=') then
    return jsonb_build_object('ok', false);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('mcp_keys:' || c.user_id::text, 0));
  update mcp_private.keys set revoked_at = now() where id in (
    select id from mcp_private.keys where user_id = c.user_id and oauth_client = c.client_name and revoked_at is null order by id desc offset 2);
  raw := 'me_' || encode(extensions.gen_random_bytes(24), 'hex');
  insert into mcp_private.keys (user_id, name, prefix, key_hash, oauth_client)
  values (c.user_id, left(c.client_name, 20), left(raw, 9), sha256(convert_to(raw, 'UTF8')), c.client_name)
  returning id into new_id;
  update mcp_private.oauth_codes set key_id = new_id where code_hash = c.code_hash;
  return jsonb_build_object('ok', true, 'key', raw, 'userId', c.user_id, 'keyId', new_id);
end;
$$;

-- 列表多一个 oauth 标记；手动生成的 Key 仍最多 3 把，登录授权的连接不占名额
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
    select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'prefix', k.prefix, 'oauth', k.oauth_client is not null,
      'createdAt', k.created_at, 'lastUsedAt', k.last_used_at) order by k.id desc)
    from mcp_private.keys k where k.user_id = uid and k.revoked_at is null), '[]'::jsonb);
end;
$$;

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
  if (select count(*) from mcp_private.keys where user_id = uid and revoked_at is null and oauth_client is null) >= 3 then
    return jsonb_build_object('ok', false, 'reason', 'limit', 'limit', 3);
  end if;
  raw := 'me_' || encode(extensions.gen_random_bytes(24), 'hex');
  insert into mcp_private.keys (user_id, name, prefix, key_hash)
  values (uid, coalesce(clean_name, 'MCP Key'), left(raw, 9), sha256(convert_to(raw, 'UTF8')))
  returning id into new_id;
  return jsonb_build_object('ok', true, 'id', new_id, 'key', raw, 'prefix', left(raw, 9), 'name', coalesce(clean_name, 'MCP Key'));
end;
$$;

revoke all on mcp_private.oauth_codes from public, anon, authenticated;
revoke all on function public.mcp_oauth_approve(text, text, text, text, text), public.mcp_oauth_exchange(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.mcp_oauth_approve(text, text, text, text, text) to authenticated;
grant execute on function public.mcp_oauth_exchange(text, text, text, text, text) to anon, authenticated;

-- 用过或过期的授权码保留 1 天后清除（每天北京时间 03:22）
select cron.schedule('mcp-oauth-codes-retention', '22 19 * * *', $$delete from mcp_private.oauth_codes where created_at < now() - interval '1 day'$$);
