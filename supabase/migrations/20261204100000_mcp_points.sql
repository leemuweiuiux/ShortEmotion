-- Market Emotion MCP 扣积分（2026-12-04 与产品确认）
--   用 MCP Key 调用的收费工具：先扣分、执行失败退回；不限额账号记 0 分流水。
--   积分流水新增 mcp（MCP 调用，note 记工具名）与 mcp_refund（MCP 调用失败，退回）。
--   函数用 Publishable key 调用（anon 角色），由 Key 本身证明身份，不需要 secret key。

alter table public.point_ledger drop constraint if exists point_ledger_kind_check;
alter table public.point_ledger add constraint point_ledger_kind_check
  check (kind in ('signup', 'signin', 'refresh', 'unlock', 'refund', 'analysis', 'analysis_refund', 'invite_reward', 'invite_bonus',
                  'admin_grant', 'admin_revoke', 'unlock_limitup', 'unlock_sectorflow', 'unlock_etfflow', 'redemption', 'mcp', 'mcp_refund'));

-- Key → 用户（只认未撤销的 Key）
create or replace function mcp_private.key_user(p_key text)
returns uuid
language sql
stable
set search_path = ''
as $$
  select k.user_id from mcp_private.keys k
  where p_key ~ '^me_[0-9a-f]{48}$' and k.key_hash = sha256(convert_to(p_key, 'UTF8')) and k.revoked_at is null;
$$;
revoke all on function mcp_private.key_user(text) from public, anon, authenticated;

-- 余额、是否不限额、今天的 MCP 调用次数
create or replace function public.mcp_account(p_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := mcp_private.key_user(p_key);
  acc public.point_accounts;
begin
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'invalid_key'); end if;
  acc := public._points_account(uid);
  return jsonb_build_object('ok', true, 'balance', acc.balance, 'unlimited', acc.unlimited,
    'callsToday', (select count(*) from mcp_private.calls c where c.user_id = uid
      and c.created_at >= ((now() at time zone 'Asia/Shanghai')::date::timestamp at time zone 'Asia/Shanghai')));
end;
$$;

-- 扣分：余额不足时不扣；不限额账号记 0 分
create or replace function public.mcp_charge(p_key text, p_tool text, p_cost integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := mcp_private.key_user(p_key);
  acc public.point_accounts;
  cost integer := greatest(0, least(coalesce(p_cost, 0), 100));
  ledger_id bigint;
begin
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'invalid_key'); end if;
  acc := public._points_account(uid);
  if acc.unlimited then cost := 0; end if;
  if acc.balance < cost then
    return jsonb_build_object('ok', false, 'reason', 'insufficient', 'balance', acc.balance, 'cost', cost);
  end if;
  ledger_id := public._points_change(uid, 'mcp', -cost);
  update public.point_ledger set note = left(nullif(btrim(coalesce(p_tool, '')), ''), 40) where id = ledger_id;
  return jsonb_build_object('ok', true, 'charged', cost, 'balance', acc.balance - cost, 'unlimited', acc.unlimited, 'ledgerId', ledger_id);
end;
$$;

-- 退回：只退这把 Key 的用户自己、尚未退过的那一笔 mcp 扣分
create or replace function public.mcp_refund(p_key text, p_ledger_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := mcp_private.key_user(p_key);
  charged public.point_ledger;
  refund_id bigint;
begin
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'invalid_key'); end if;
  perform public._points_account(uid);
  select * into charged from public.point_ledger where id = p_ledger_id and user_id = uid and kind = 'mcp';
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if charged.delta = 0 then return jsonb_build_object('ok', true, 'refunded', 0); end if;
  if exists (select 1 from public.point_ledger where ref = p_ledger_id and kind = 'mcp_refund') then
    return jsonb_build_object('ok', true, 'refunded', 0);
  end if;
  refund_id := public._points_change(uid, 'mcp_refund', -charged.delta, p_ledger_id);
  update public.point_ledger set note = charged.note where id = refund_id;
  return jsonb_build_object('ok', true, 'refunded', -charged.delta);
end;
$$;

revoke all on function public.mcp_account(text), public.mcp_charge(text, text, integer), public.mcp_refund(text, bigint) from public;
grant execute on function public.mcp_account(text), public.mcp_charge(text, text, integer), public.mcp_refund(text, bigint) to anon, authenticated;
