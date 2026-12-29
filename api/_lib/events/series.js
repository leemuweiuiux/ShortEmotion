// 事件看板的个股历史缓存（2026-12-29）：日 K 与每月 PE 存在数据分支的 series.json，每天只补新的一天。
//
// 原来每次更新都逐只重取约 140 天日 K 与两年 PE（约 446 次 Wind 调用），实际新增的只有一天。现在：
//   - 已补到最近交易日：直接用，不调用 Wind；
//   - 只缺今天：一次问一批（最多 30 只）的最新成交价、涨跌幅与当日 PE；
//   - 首次、漏跑、除权、财报后口径变化，或批量结果对不上：该股单独整段重取。
// 批量结果是自然语言取数，可能被理解跑偏，所以逐只核对后才采信：
//   成交价 ÷ 上一收盘 必须等于涨跌幅；今日 PE ÷ 昨日 PE 必须与涨跌幅相符。
import { tables, objects } from "./wind.js";

const VERSION = 1;
const BATCH = 30;
const KEEP_BARS = 110; // 约 140 个日历日内的交易日不超过 100 根
const KEEP_POINTS = 30;
const CLOSE_READY_MINUTE = 15 * 60 + 5;
const PRICE_TOLERANCE = 0.002; // 涨跌幅只有两位小数，低价股按分取整误差最大约 0.2%
const PE_TOLERANCE = 0.03;
const FATAL = /CALL_LIMIT|额度(?:已)?(?:用完|耗尽|不足)|额度均已耗尽|配额|quota|余额不足|未授权|unauthorized|invalid.*token/i;

const toNumber = (value) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const dayKey = (value) => String(value ?? "").match(/^(\d{4})-?(\d{2})-?(\d{2})/)?.slice(1).join("") || null;

function beijing(now) {
  const text = new Date(now.getTime() + 8 * 3_600_000).toISOString();
  return { day: text.slice(0, 10).replaceAll("-", ""), minute: Number(text.slice(11, 13)) * 60 + Number(text.slice(14, 16)) };
}

let closes = {}; // code -> { through, name, bars: [[日期, 收盘价]] }
let ratios = {}; // code -> { through 或 month, points: [[日期, PE]] }，新的在前；有 month 表示 Wind 只给到上月末，当月内不变

export function loadSeriesCache(value) {
  const valid = value?.version === VERSION;
  closes = valid ? { ...value.closes } : {};
  ratios = valid ? { ...value.ratios } : {};
}
/** 只保留仍在用的股票，避免成分股调整后越存越多。 */
export function exportSeriesCache(codes = null) {
  const keep = codes && new Set(codes);
  const pick = (source, trim) => Object.fromEntries(Object.entries(source).filter(([code]) => !keep || keep.has(code)).map(([code, entry]) => [code, trim(entry)]));
  return {
    version: VERSION,
    closes: pick(closes, (entry) => ({ ...entry, bars: entry.bars.slice(-KEEP_BARS) })),
    ratios: pick(ratios, (entry) => ({ ...entry, points: entry.points.slice(0, KEEP_POINTS) }))
  };
}

/** 指数日 K 的最后两根：最近交易日与前一交易日。 */
export function calendarOf(days, now = new Date()) {
  const sorted = [...new Set(days.map(dayKey).filter(Boolean))].sort();
  const tradeDate = sorted.at(-1) || null;
  const clock = beijing(now);
  return {
    tradeDate,
    prevDate: sorted.at(-2) || null,
    // 盘中的价格不能当收盘价存；「最新成交价」只在当天收盘后才等于该交易日收盘价
    closed: Boolean(tradeDate) && (clock.day > tradeDate || clock.minute >= CLOSE_READY_MINUTE),
    latestIsClose: clock.day === tradeDate && clock.minute >= CLOSE_READY_MINUTE
  };
}

async function askBatch(call, question) {
  try {
    return tables(await call("analytics_data", "get_financial_data", { question })).flatMap(objects);
  } catch (error) {
    if (FATAL.test(String(error?.message))) throw error;
    return []; // 批量失败时逐只重取，不影响结果
  }
}
/** 已存收盘价算出的当日涨跌（小数）；停牌或未补到当天时为 null。 */
function dayChange(code, tradeDate) {
  const [previous, last] = closes[code]?.bars.slice(-2) || [];
  return last?.[0] === tradeDate && previous?.[1] ? last[1] / previous[1] - 1 : null;
}
const codeOf = (row) => String(row["Wind代码"] || "").toUpperCase();
const columnValue = (row, pattern) => {
  const keys = Object.keys(row).filter((key) => pattern.test(key));
  return keys.length === 1 ? toNumber(row[keys[0]]) : null;
};

/** 只缺当天的股票：批量补上收盘价。对不上的不动，由 stockCloses 整段重取。 */
export async function advanceCloses(codes, { call, calendar }) {
  const { tradeDate, prevDate, latestIsClose } = calendar;
  if (!latestIsClose || !prevDate) return;
  const due = codes.filter((code) => closes[code]?.through === prevDate && closes[code].bars.at(-1)?.[0] === prevDate);
  for (let i = 0; i < due.length; i += BATCH) {
    const batch = due.slice(i, i + BATCH);
    const rows = await askBatch(call, `以下沪深A股最新成交价和涨跌幅：${batch.join(",")}，返回Wind代码、最新成交价、涨跌幅`);
    for (const row of rows) {
      const code = codeOf(row);
      const entry = batch.includes(code) ? closes[code] : null;
      const price = columnValue(row, /最新成交价(?:\(元\))?$/);
      const percent = columnValue(row, /涨跌幅(?:\(%\)|%)?$/);
      if (!entry || entry.through === tradeDate || !(price > 0) || percent == null) continue;
      const change = percent / 100;
      const previous = entry.bars.at(-1)[1];
      if (Math.abs(price / previous - 1 - change) > PRICE_TOLERANCE + 0.005 / previous) continue;
      closes[code] = { ...entry, through: tradeDate, bars: [...entry.bars, [tradeDate, price]] };
    }
  }
}

/** 单只股票自 begin 起的收盘价（旧到新）与名称。 */
export async function stockCloses(code, { call, calendar, begin, end }) {
  const { tradeDate, prevDate, closed } = calendar;
  const cached = closes[code];
  if (tradeDate && cached?.through === tradeDate && cached.since <= begin) {
    return { name: cached.name, closes: cached.bars.filter(([day]) => day >= begin).map(([, close]) => close) };
  }
  const rows = tables(await call("stock_data", "get_stock_kline", {
    windcode: code, begin_date: begin, end_date: end, question: "日K线收盘价成交量"
  })).flatMap(objects);
  const bars = rows.map((row) => [dayKey(row.TIME), toNumber(row.MATCH)]).filter(([, close]) => close != null);
  const name = rows[0]?.NAME || rows[0]?.["证券简称"] || code;
  const through = closed ? tradeDate : prevDate;
  if (through && bars.length && bars.every(([day]) => day)) {
    const saved = bars.filter(([day]) => day <= through);
    closes[code] = { through, since: begin, name, bars: saved };
  }
  return { name, closes: bars.map(([, close]) => close) };
}

/** 只缺当天的股票：批量补上今日 PE；同月覆盖、跨月新增一点。须先补好收盘价，才有涨跌可核对。 */
export async function advanceRatios(codes, { call, calendar }) {
  const { tradeDate, prevDate, latestIsClose } = calendar;
  if (!latestIsClose || !prevDate) return;
  const due = codes.filter((code) => ratios[code]?.through === prevDate && ratios[code].points[0]?.[1] && dayChange(code, tradeDate) != null);
  for (let i = 0; i < due.length; i += BATCH) {
    const batch = due.slice(i, i + BATCH);
    const rows = await askBatch(call, `${batch.join("、")}${tradeDate}市盈率PE`);
    for (const row of rows) {
      const code = codeOf(row);
      const entry = batch.includes(code) ? ratios[code] : null;
      const pe = columnValue(row, /市盈率PE$/);
      if (!entry || entry.through === tradeDate || !pe) continue;
      const [latest, ...older] = entry.points;
      if (Math.abs(pe / latest[1] / (1 + dayChange(code, tradeDate)) - 1) > PE_TOLERANCE) continue;
      const points = latest[0].slice(0, 6) === tradeDate.slice(0, 6) ? [[tradeDate, pe], ...older] : [[tradeDate, pe], ...entry.points];
      ratios[code] = { ...entry, through: tradeDate, points };
    }
  }
}

/** 单只股票近两年每月末 PE（新到旧，当月为最近交易日）；取不到 PE 列时返回 null。 */
export async function stockRatios(code, { call, calendar, begin, end }) {
  const { tradeDate, closed } = calendar;
  const cached = ratios[code];
  const current = cached && tradeDate && (cached.through === tradeDate || (cached.month && cached.month === tradeDate.slice(0, 6)));
  if (current) return cached.points.filter(([day]) => day >= begin).map(([, pe]) => pe);
  const rows = tables(await call("analytics_data", "get_financial_data", {
    question: `${code}${begin}至${end}每月的最后一个交易日市盈率PE`
  })).flatMap(objects);
  // 列名形如「2024年12月到2026年11月每月的最后一个交易日市盈率PE」，另有「…市盈率PE时间」列
  const names = rows.length ? Object.keys(rows[0]) : [];
  const peKey = names.find((key) => /市盈率PE$/.test(key));
  if (!peKey) return null;
  const timeKey = names.find((key) => /市盈率PE时间$/.test(key));
  const points = rows.map((row) => [dayKey(timeKey && row[timeKey]), toNumber(row[peKey])]).filter(([, pe]) => pe != null);
  if (closed) delete ratios[code];
  // 日期齐全且新到旧才缓存；否则每次照旧整段重取
  const ordered = points.length && points.every(([day], i) => day && (!i || day < points[i - 1][0]));
  if (ordered && closed) {
    if (points[0][0] === tradeDate) ratios[code] = { through: tradeDate, points };
    else if (points[0][0].slice(0, 6) < tradeDate.slice(0, 6)) ratios[code] = { month: tradeDate.slice(0, 6), points };
  }
  return points.map(([, pe]) => pe);
}
