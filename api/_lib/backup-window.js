// 数据任务备援用：判断最近一次「主取」的结果是否已经存在。
// GitHub 自带定时常晚数小时，会拖到次日凌晨甚至次日下午；按「今天是否生成过」判断，跨日后会整份重跑，重复消耗 Wind 额度。
const DAY = 86_400_000;
const BEIJING = 8 * 3_600_000; // 北京时间没有夏令时

/**
 * 最近一个已到点的工作日主取，是否已有结果。
 * primaryAt：主取时间；since：当天这个时间之后生成的才算数（默认同主取时间）。单位都是北京时间的分钟数。
 */
export function coveredByPrimary(generatedAt, { primaryAt, since = primaryAt, now = new Date() }) {
  const generated = Date.parse(generatedAt ?? "");
  if (!Number.isFinite(generated)) return false;
  const local = now.getTime() + BEIJING;
  let day = Math.floor(local / DAY) * DAY;
  if (local < day + primaryAt * 60_000) day -= DAY;
  while ([0, 6].includes(new Date(day).getUTCDay())) day -= DAY;
  return generated >= day + since * 60_000 - BEIJING;
}
