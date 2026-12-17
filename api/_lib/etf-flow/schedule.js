// ETF 日频取数（2026-12-17 改）：主取 T+1 日 07:00、备援 08:30，都归属上一交易日；周五的数据在周六取。
// 原来 T 日 21:00 主取：Wind 晚间给的当日份额仍是前一日的（12-09 起每晚都是），12-17 因 171 只都有当日记录，发布了全为 0 的当日。
// 由 Supabase 准点触发时传 slot（primary / backup）；GitHub 自带定时只作后备。
const NEXT_MORNING = new Set(['primary', 'backup', '30 0 * * 2-6', '50 0 * * 2-6']);
export function scheduledMarketDate(schedule, now = new Date()) {
 if (!schedule) return null; // Manual runs and repair runs retain their existing behavior.
 const day = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 if (NEXT_MORNING.has(schedule)) {
  const prior = new Date(`${day}T00:00:00Z`); prior.setUTCDate(prior.getUTCDate()-1);
  return prior.toISOString().slice(0,10).replace(/-/g,'');
 }
 throw new Error('未知ETF定时任务，未执行采集');
}
/** 由 GitHub 自带定时（后备）触发、且目标日已完整发布时，不再取数。Supabase 的主取与备援照常各取一次。 */
export function fallbackAlreadyDone(trigger, snapshot, requiredDate) {
 return trigger === 'github-schedule' && Boolean(requiredDate) && Array.isArray(snapshot?.dates) && snapshot.dates.includes(requiredDate);
}
