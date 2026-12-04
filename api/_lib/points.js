// 积分（见 supabase/migrations/20261020_points.sql；不限额账号见 20261020b_points_unlimited.sql；个股分析见 20261021_points_analysis.sql）：
// 用登录用户自己的凭证调用 Supabase 的 points_* 函数，
// 余额与扣分都在数据库里一次完成（同一用户的并发请求排队），这里只负责转发与整理结果。
//   获取：注册赠送 +50、每日签到 +5、邀请好友：好友第一次签到时双方各 +50（20261021c_invites.sql）
//   消耗：手动刷新 −5、解锁当日题材异动 −10（12 小时内有效）、个股技术分析 −10（每次发起都扣，分析失败退回）、
//         解锁涨停情绪 −10（12 小时内有效，与题材异动分开；20261027090000_limitup_unlock.sql）
// 2026-11-19 用户决定解除积分限制（SE_POINTS_MODE=paid 时恢复旧的扣分规则，测试默认用 paid 覆盖原流程）：
//   看资料类的解锁（题材异动、涨停情绪、资金流向、宽基ETF）全部免费——只读已抓好的数据，不增加 Wind 调用；
//   刷新数据不扣积分，仍保留非交易时段、10 分钟内刚更新过不触发的规则；
//   个股分析免费，每人每天（北京时间）最多 10 次（见 20261119090000_analysis_daily_quota.sql）。
const PAID_POINTS = process.env.SE_POINTS_MODE === "paid";
export const FREE_VIEWING = !PAID_POINTS;
export const FREE_REFRESH = !PAID_POINTS;
export const FREE_ANALYSIS = !PAID_POINTS;
export const ANALYSIS_DAILY_LIMIT = 10;
export const POINTS = { signup: 50, signin: 5, refresh: 5, unlock: 10, unlockHours: 12, analysis: 10, invite: 50, unlockLimitup: 10, unlockSectorflow: 5, unlockEtfflow: 5 };
export const POINT_KINDS = { signup: "注册赠送", signin: "每日签到", refresh: "刷新数据", unlock: "解锁题材异动", refund: "刷新未执行，退回", analysis: "个股分析", analysis_refund: "分析未完成，退回", invite_reward: "邀请好友奖励", invite_bonus: "受邀奖励", redemption: "兑换码领取", admin_grant: "平台发放", admin_revoke: "平台发放撤销", unlock_limitup: "解锁涨停情绪", unlock_sectorflow: "解锁板块资金", unlock_etfflow: "解锁宽基ETF资金", mcp: "MCP 调用", mcp_refund: "MCP 调用失败，退回" };

/** 调用一个 points_* 函数；失败时抛出带 statusCode 的错误。 */
export async function pointsRpc(config, accessToken, name, args = {}) {
  if (!config || !accessToken) throw Object.assign(new Error("积分服务暂时不可用，请稍后再试"), { code: "points_unavailable", statusCode: 503 });
  let response;
  try {
    response = await fetch(`${config.url}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: { apikey: config.key, Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(6_000)
    });
  } catch (error) {
    throw Object.assign(new Error("积分服务暂时不可用，请稍后再试"), { code: "points_unavailable", statusCode: 503, cause: error });
  }
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    console.error(`short-emotion points ${name} ${response.status}: ${text.slice(0, 200)}`);
    throw Object.assign(new Error("积分服务暂时不可用，请稍后再试"), { code: "points_unavailable", statusCode: response.status === 401 ? 401 : 503 });
  }
  return response.json();
}

/** 只接受合法的 IANA 时区名，例如 Asia/Shanghai。 */
export function cleanTimezone(value) {
  const text = String(value || "").trim();
  if (!/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(text) || text.length > 64) return null;
  try { new Intl.DateTimeFormat("en-US", { timeZone: text }); return text; } catch { return null; }
}

export const pointsStatus = (config, token, timezone) => pointsRpc(config, token, "points_status", { p_timezone: cleanTimezone(timezone) });
export const pointsSignin = (config, token, timezone) => pointsRpc(config, token, "points_signin", { p_timezone: cleanTimezone(timezone) });
export const pointsUnlockAnomalies = (config, token) => pointsRpc(config, token, "points_unlock_anomalies");
export const pointsLimitupStatus = (config, token) => pointsRpc(config, token, "points_limitup_status");
export const pointsEtfflowStatus = (config, token) => pointsRpc(config, token, "points_etfflow_status");
export const pointsUnlockEtfflow = (config, token) => pointsRpc(config, token, "points_unlock_etfflow");
export const pointsSectorflowStatus = (config, token) => pointsRpc(config, token, "points_sectorflow_status");
export const pointsUnlockSectorflow = (config, token) => pointsRpc(config, token, "points_unlock_sectorflow");
export const pointsUnlockLimitup = (config, token) => pointsRpc(config, token, "points_unlock_limitup");
export const pointsChargeRefresh = (config, token) => pointsRpc(config, token, "points_charge_refresh");
export const pointsRefundRefresh = (config, token, ledgerId) => pointsRpc(config, token, "points_refund_refresh", { p_ledger_id: ledgerId });
export const pointsChargeAnalysis = (config, token, note) => pointsRpc(config, token, "points_charge_analysis", { p_note: String(note || "").slice(0, 40) || null });
export const pointsAnalysisQuota = (config, token) => pointsRpc(config, token, "points_analysis_quota");
export const pointsChargeAnalysisQuota = (config, token, note) => pointsRpc(config, token, "points_charge_analysis_quota", { p_note: String(note || "").slice(0, 40) || null });
export const pointsRefundAnalysis = (config, token, ledgerId) => pointsRpc(config, token, "points_refund_analysis", { p_ledger_id: ledgerId });

export async function pointsHistory(config, token, { before = null, limit = 20 } = {}) {
  const beforeId = Number.isSafeInteger(Number(before)) && Number(before) > 0 ? Number(before) : null;
  const rows = await pointsRpc(config, token, "points_history", { p_limit: Math.min(50, Math.max(1, Number(limit) || 20)), p_before: beforeId });
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    id: row.id,
    kind: row.kind,
    label: row.delta === 0 && ["refresh", "analysis", "mcp"].includes(row.kind) ? `${POINT_KINDS[row.kind]}（不限额）` : POINT_KINDS[row.kind] || row.kind,
    note: row.note || null,
    delta: row.delta,
    balanceAfter: row.balance_after,
    createdAt: row.created_at
  }));
}

export class AnalysisQuotaError extends Error {
  constructor(used, limit = ANALYSIS_DAILY_LIMIT) {
    super(`今天的 ${limit} 次个股分析已用完，明天再来`);
    this.code = "analysis_quota";
    this.statusCode = 429;
    this.used = used;
    this.limit = limit;
  }
}

export class InsufficientPointsError extends Error {
  constructor(balance) {
    super(`积分不足，每日签到可得 +${POINTS.signin} 积分`);
    this.code = "insufficient_points";
    this.statusCode = 402;
    this.balance = balance;
  }
}
