// 短线打法（打板／低吸／观望）：情绪阶段定打法，决策总览的立场定上限，两者取较保守的。
// 只在服务端计算；页面只收到结论和依据。
import { POSITIONS } from "../decision/position.js";

const ORDER = ["wait", "dip", "board"]; // 由保守到积极
const TACTICS = {
  wait: { name: "观望", copy: "短线不开新仓，已有持仓按原计划管理。" },
  dip: { name: "低吸", copy: "等核心股回落再分批买，不追涨。" },
  board: { name: "打板", copy: "只做主线最强的涨停股，不碰后排。" }
};
//            进攻      中性     防守
const TABLE = {
  冰点: ["wait", "wait", "wait"],
  退潮: ["wait", "wait", "wait"],
  分歧: ["dip", "dip", "wait"],
  修复: ["dip", "dip", "wait"],
  启动: ["board", "dip", "wait"],
  主升: ["board", "dip", "wait"],
  高潮: ["dip", "wait", "wait"]
};
const STANCES = ["offensive", "neutral", "defensive"];
const MAX_DECISION_AGE_DAYS = 12; // 覆盖春节、国庆长假；再旧就不采用

const pick = (phase, stance) => TABLE[phase]?.[STANCES.indexOf(stance)] || null;
const isNegative = (value) => value !== null && value !== undefined && Number(value) < 0;
const resolve = (record, stance) => {
  const key = pick(record?.phase, stance);
  return key === "board" && isNegative(record.premium) ? "dip" : key;
};
const dayNumber = (value) => {
  const [, y, m, d] = String(value || "").match(/^(\d{4})-?(\d{2})-?(\d{2})/) || [];
  return y ? Date.UTC(+y, +m - 1, +d) / 86_400_000 : NaN;
};

/**
 * @param today     { tradingDate, phase, premium }
 * @param previous  上一交易日收盘的 { phase, premium }；没有则只看今天
 * @param decision  pages.json 的 { meta, summary }；没有或太旧时按中性处理，并且不给总仓位
 */
export function tacticOf({ today, previous = null, decision = null }) {
  const age = dayNumber(today?.tradingDate) - dayNumber(decision?.meta?.tradeDate);
  const usable = Boolean(POSITIONS[decision?.summary?.stance]) && Math.abs(age) <= MAX_DECISION_AGE_DAYS;
  const stance = usable ? decision.summary.stance : "neutral";
  const now = resolve(today, stance);
  if (!now) return null;
  // 转弱当天就降，转强要上一交易日收盘也支持才升，避免打法一天一变
  const before = resolve(previous, stance);
  const held = Boolean(before) && ORDER.indexOf(before) < ORDER.indexOf(now);
  const key = held ? before : now;

  const reason = [`今天情绪处于${today.phase}${usable ? `，决策总览为${POSITIONS[stance].label}` : ""}。`];
  if (held) reason.push(`今天的情绪支持${TACTICS[now].name}，但上一交易日收盘还不支持，先按${TACTICS[key].name}处理。`);
  else if (now === "dip" && pick(today.phase, stance) === "board") reason.push("昨日涨停溢价为负，打板改为低吸。");
  return {
    key, ...TACTICS[key], reason: reason.join(""),
    position: usable ? { range: POSITIONS[stance].range, date: decision.meta.tradeDate } : null
  };
}
