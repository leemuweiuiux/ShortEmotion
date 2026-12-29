// 事件看板的个股历史缓存（2026-12-29）：日 K 与每月 PE 存在数据分支的 series.json，每天只补新的一天。
//
// 原来每次更新都逐只重取约 140 天日 K 与两年 PE（约 446 次 Wind 调用），实际新增的只有一天。现在：
//   - 已补到最近交易日：直接用，不调用 Wind；
//   - 日 K 只缺今天：一次问一批（最多 30 只）的最新成交价与涨跌幅；
//   - 首次、漏跑、除权，或批量结果对不上：该股单独整段重取；
//   - PE 只到上月末，每只每月取一次。
// 批量结果是自然语言取数，可能被理解跑偏，所以逐只核对后才采信：成交价 ÷ 上一收盘 必须等于涨跌幅。
import { tables, objects } from "./wind.js";

const VERSION = 1;
const BATCH = 30;
const KEEP_BARS = 110; // 约 140 个日历日内的交易日不超过 100 根
const KEEP_POINTS = 30;
const CLOSE_READY_MINUTE = 15 * 60 + 5;
const PRICE_TOLERANCE = 0.002; // 涨跌幅只有两位小数，低价股按分取整误差最大约 0.2%
const FATAL = /CALL_LIMIT|额度(?:已)?(?:用完|耗尽|不足)|额度均已耗尽|配额|quota|余额不足|未授权|unauthorized|invalid.*token/i;

const toNumber = (value) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const dayKey = (value) => String(value ?? "").match(/^(\d{4})-?(\d{2})-?(\d{2})/)?.slice(1).join("") || null;

function beijing(now) {
  const text = new Date(now.getTime() + 8 * 3_600_000).toISOString();
  return { day: text.slice(0, 10).replaceAll("-", ""), minute: Number(text.slice(11, 13)) * 60 + Number(text.slice(14, 16)) };
}

let closes = {}; // code -> { through, name, bars: [[日期, 收盘价]] }
let ratios = {}; // code -> { month, points: [[日期, PE]] }，新的在前；month 是取数的月份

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
      if (row["日期"] && dayKey(row["日期"]) !== tradeDate) continue; // 停牌股会给更早的日期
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

const previousMonth = (day) => {
  const [year, month] = [Number(day.slice(0, 4)), Number(day.slice(4, 6))];
  return month === 1 ? `${year - 1}12` : `${year}${String(month - 1).padStart(2, "0")}`;
};
/**
 * 单只股票近两年每月末 PE（新到旧）；取不到 PE 列时返回 null。
 * Wind 只给到上月末（2026-12-29 探针：最新一点是 11 月底），当月内不变，所以每只每月只取一次。
 */
export async function stockRatios(code, { call, calendar, begin, end }) {
  const month = calendar.tradeDate?.slice(0, 6) || null;
  const cached = ratios[code];
  if (month && cached?.month === month) return cached.points.filter(([day]) => day >= begin).map(([, pe]) => pe);
  const rows = tables(await call("analytics_data", "get_financial_data", {
    question: `${code}${begin}至${end}每月的最后一个交易日市盈率PE`
  })).flatMap(objects);
  // 栏位：「2024年12月29日至2026年12月29日每月的最后一个交易日市盈率PE」与「日期」（旧格式为「…市盈率PE时间」）
  const names = rows.length ? Object.keys(rows[0]) : [];
  const peKey = names.find((key) => /市盈率PE$/.test(key));
  if (!peKey) return null;
  const timeKey = names.find((key) => key === "日期" || /市盈率PE时间$/.test(key));
  const points = rows.map((row) => [dayKey(timeKey && row[timeKey]), toNumber(row[peKey])]).filter(([, pe]) => pe != null);
  // 日期齐全、新到旧、且上月那一点已经出来，才当作这个月的定值存下；否则下次照旧重取
  const ordered = points.length && points.every(([day], i) => day && (!i || day < points[i - 1][0]));
  if (month && ordered && points[0][0].slice(0, 6) === previousMonth(month)) ratios[code] = { month, points };
  return points.map(([, pe]) => pe);
}
