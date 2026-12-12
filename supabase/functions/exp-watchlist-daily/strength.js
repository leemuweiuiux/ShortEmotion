// 关注预测 v2「强势综合分」：近5日涨幅、离20日高点的距离、相对申万二级行业的强弱、当日振幅（越小越好）。
// 四项在当天整个候选池（所有关注股 + 各自行业的成交额前列）里分别标准化后相加。
// 回测 2026-04-17～12-09、162 只、150 组 10 只的模拟关注、次日开盘买第三日收盘卖
// （scripts/watchlist/backtest-strength.mjs）：主选命中 51.7%（随机 48.3%），
// 同行业且分数更高的推荐 53.4%，关注里最弱的看跌（下跌）53.3%。
export const STRENGTH_HIT = { main: 51.7, recommend: 53.4, avoid: 53.3 };
export const STRENGTH_VERSION = "strength-1";

const pct = (from, to) => (to / from - 1) * 100;
const rounded = (value, digits = 1) => Number(value.toFixed(digits));
const signed = (value) => (value > 0 ? "+" : "") + value.toFixed(1) + "%";

/** 当天的四项原始值；当天没有交易（停牌）或历史不足 21 根时返回 null。 */
export function strengthFeatures(bars, sectorBars, day) {
  const i = bars.length - 1;
  if (i < 20 || bars[i].day !== day) return null;
  const bar = bars[i], prior = bars.slice(i - 20, i);
  const r5 = pct(bars[i - 5].close, bar.close);
  let s5 = null;
  const j = sectorBars?.length ? sectorBars.findLastIndex((row) => row.day === day) : -1;
  if (j >= 5) s5 = pct(sectorBars[j - 5].close, sectorBars[j].close);
  return {
    r5, s5, xs5: s5 == null ? null : r5 - s5,
    hi20: pct(Math.max(...prior.map((row) => row.high)), bar.close),
    rng: pct(bar.low, bar.high)
  };
}

/** 横截面标准化后相加；缺值按 0（平均水平）处理。 */
export function strengthScores(features) {
  const entries = [...features].filter(([, value]) => value);
  const z = (key) => {
    const values = entries.map(([, value]) => value[key]).filter((value) => value != null && Number.isFinite(value));
    if (values.length < 2) return () => 0;
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const sd = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1));
    return (value) => (value == null || !Number.isFinite(value) || !sd ? 0 : (value - mean) / sd);
  };
  const [zr5, zhi, zxs, zrng] = ["r5", "hi20", "xs5", "rng"].map(z);
  return new Map(entries.map(([code, value]) => [code, {
    score: zr5(value.r5) + zhi(value.hi20) + zxs(value.xs5) - zrng(value.rng), ...value
  }]));
}

function describe(value) {
  const parts = ["近5日" + signed(value.r5), "距20日高点" + signed(value.hi20)];
  if (value.xs5 != null) parts.push((value.xs5 >= 0 ? "强于" : "弱于") + "行业" + Math.abs(value.xs5).toFixed(1) + "%");
  return parts.join("，");
}

/**
 * 主选：关注里分数最高；推荐：同申万二级行业、不在关注里、分数高于主选的最高一只；
 * 看跌：关注里分数最低（至少两只时才给，避免和主选是同一只）。
 */
export function pickStrength(pool, scores, { sectorOf, names }) {
  const by = (a, b) => scores.get(b).score - scores.get(a).score || a.localeCompare(b);
  const ranked = pool.filter((code) => scores.has(code)).sort(by);
  if (!ranked.length) return null;
  const pick = (code, role) => {
    const value = scores.get(code), sector = sectorOf.get(code);
    return { code, name: names.get(code) || code, score: rounded(value.score, 2), reason: describe(value),
      hit: STRENGTH_HIT[role], ...(sector ? { sector } : {}) };
  };
  const main = ranked[0], held = new Set(pool), sw = sectorOf.get(main)?.code;
  const peers = sw ? [...scores.keys()].filter((code) => !held.has(code) && sectorOf.get(code)?.code === sw &&
    scores.get(code).score > scores.get(main).score).sort(by) : [];
  return {
    version: STRENGTH_VERSION,
    main: pick(main, "main"),
    recommend: peers.length ? pick(peers[0], "recommend") : null,
    avoid: ranked.length >= 2 ? pick(ranked.at(-1), "avoid") : null
  };
}
