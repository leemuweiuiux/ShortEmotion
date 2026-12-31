// Wind 取数上限（2026-12-29）：单次返回目标 50KB；每个数据任务单次运行的调用次数有上限。
// 上限约为日常用量的两倍、并容得下首次回填，只用来挡住异常循环；超过后本次运行不再调用，由各任务沿用上次数据。
// 环境变量 WIND_MAX_CALLS 可临时改上限（0 = 不限）。网站接口（个股分析等）不经过 scripts/，不受此限制。
export const WIND_TARGET_BYTES = 50 * 1024;

const MAX_CALLS = {
  events: 600, // 日常约 50，首次建立历史约 480
  "second-wave": 450, // 日常约 10，首次回填约 390
  "short-emotion": 300, // 日常约 65；涨停很多、逐段拆分时会增加
  limitup: 400, // 手动补跑历史
  decision: 100,
  "etf-flow": 250,
  gold: 60,
  "active-etf": 40,
  qdii: 40,
  "morning-report": 30,
  macro: 20
};

export function windTaskName(argv = process.argv) {
  return /[\\/]scripts[\\/]([\w-]+)[\\/][\w-]+\.mjs$/.exec(String(argv[1] || ""))?.[1] || null;
}
export function maxWindCalls(task = windTaskName(), env = process.env) {
  const custom = Number(env.WIND_MAX_CALLS);
  if (env.WIND_MAX_CALLS && Number.isFinite(custom) && custom >= 0) return custom || Infinity;
  return MAX_CALLS[task] || Infinity;
}

/** 日志里的一行用量：次数、数据量、单次最大、超过 50KB 的调用、失败原因。 */
export function windUsageLine(stats, limit = Infinity) {
  const kb = (bytes) => Math.round((bytes || 0) / 1024);
  const failures = Object.entries(stats.failures || {}).map(([code, count]) => `${code} ${count}`).join("、");
  return `[wind] 调用 ${stats.total} 次${Number.isFinite(limit) ? `（上限 ${limit}）` : ""}，返回 ${kb(stats.bytes)}KB；`
    + `单次最大 ${kb(stats.maxBytes?.bytes)}KB${stats.maxBytes ? `（${stats.maxBytes.tool}）` : ""}；超过 50KB ${stats.overTarget || 0} 次；`
    + `失败 ${stats.failed} 次${failures ? `（${failures}）` : ""}${stats.blocked ? `；达到上限后拦下 ${stats.blocked} 次` : ""}`;
}
