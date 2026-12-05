// Market Emotion MCP 看板工具（2026-12-04 与产品确认）
//   原则：只回传看板页面上看得到的结果（我们的分析结果与看板展示的数据），不回传页面没有的原始取数；
//   长序列只给摘要，列表设上限。全部只读网站已经算好的快照，不调用 Wind。每次调用 1 积分（见 public-tools.js TOOL_COST）。
import { obj, list, num, int, str, bool, any, strs, common, stockShape } from "./schema.js";
import { getStore } from "../short-emotion/store.js";
import { readResource } from "../short-emotion/service.js";
import { readLimitUp, summarizeLimitUp, compactLadder } from "../limitup/service.js";
import { readSectorFlow } from "../sectorflow/service.js";
import { readGold } from "../gold/handler.js";
import { summarizeGold } from "../gold/compute.js";
import { readSnapshot as readQdii } from "../qdii/handler.js";
import { readSnapshot as readEtf } from "../etf-flow/handler.js";
import { buildDashboard as buildEtf } from "../etf-flow/metrics.js";
import { readSecondWave } from "../second-wave/handler.js";
import { candidatesOf } from "../second-wave/compute.js";
import { readEvents, publicEvents, summarizeEvents } from "../events/handler.js";

export const BOARD_TOOLS = ["get_limit_up_emotion", "get_theme_anomalies", "get_sector_flows", "get_etf_flows", "get_global_linkage",
  "get_qdii_thermometer", "get_gold_outlook", "get_second_wave", "get_events"];

export const defaultReaders = {
  limitup: () => readLimitUp(getStore("cn"), "full"),
  anomalies: () => readResource("anomalies", "cn"),
  sectorflow: () => readSectorFlow(getStore("cn"), "full"),
  etf: async () => { const data = await readEtf(); return data ? buildEtf(data) : null; },
  linkage: () => readResource("global-linkage", "cn"),
  qdii: () => readQdii(),
  gold: () => readGold(),
  secondWave: () => readSecondWave(),
  events: () => readEvents()
};

const timezone = "Asia/Shanghai";
const round = (value, digits = 2) => value == null || !Number.isFinite(Number(value)) ? null : Number(Number(value).toFixed(digits));
const iso = (day) => /^\d{8}$/.test(String(day || "")) ? `${String(day).slice(0, 4)}-${String(day).slice(4, 6)}-${String(day).slice(6)}` : day || null;
const stock = (item) => item ? { code: item.code || null, name: item.name || null, ...(item.changePct != null ? { changePct: round(item.changePct) } : {}) } : null;
const sum = (points = [], count) => round(points.slice(-count).reduce((total, point) => total + (Number(point.amount) || 0), 0));

/** 每个看板工具：读取 → 只取页面展示的内容。返回 null 表示暂无数据。 */
export const BOARD_SPECS = {
  get_limit_up_emotion: {
    title: "涨停情绪",
    path: "/limitup",
    description: "读取最新的涨停情绪看板：涨停/跌停家数、最高连板、晋级率与各级晋级、昨日涨停溢价、题材强弱、看板结论与连板天梯。",
    read: "limitup",
    build(board) {
      if (!board) return null;
      const summary = summarizeLimitUp(board, board.previous, { unlocked: true });
      const pending = summary.pending?.ladder || summary.pending?.relay;
      return {
        tradingDate: iso(summary.tradingDate), asOf: summary.quoteTime,
        metrics: summary.metrics, previous: summary.previous ? { ...summary.previous, tradingDate: iso(summary.previous.tradingDate) } : null,
        dataPending: pending ? "部分明细待补齐，天梯与晋级相关指标暂不提供" : null,
        conclusions: (board.highlights || []).map(({ tone, title, detail }) => ({ tone, title, detail })),
        promotion: pending ? null : (board.promotion?.tiers || []).map(({ label, baseCount, promotedCount, rate }) => ({ label, baseCount, promotedCount, rate: round(rate, 4) })),
        premium: board.premium ? { medianPct: round(board.premium.median), upRatio: round(board.premium.upRatio, 4), sampleSize: board.premium.sampleSize ?? null } : null,
        themes: (board.themeStrength || []).slice(0, 10).map(({ name, upCount, downCount, maxUpStreak, brokenCount, status }) => ({ name, upCount, downCount, maxUpStreak, brokenCount, status })),
        ladder: pending ? null : compactLadder(board, 6).map(({ label, count, stocks }) => ({ label, count, stocks: (stocks || []).map(({ code, name, concept }) => ({ code, name, concept: concept || null })) }))
      };
    }
  },

  get_theme_anomalies: {
    title: "题材异动",
    path: "/themes",
    description: "读取最新的题材异动：资金正在攻击的题材（最多 10 个）、强度分与状态，以及每个题材的个股分层（点火、核心、跟风、候选）。",
    read: "anomalies",
    build(data) {
      if (!data?.items) return null;
      const few = (list, n = 5) => (list || []).slice(0, n).map(stock);
      return {
        tradingDate: iso(data.tradingDate), asOf: data.asOf || null, themeCount: data.items.length,
        themes: data.items.slice(0, 10).map((item) => ({
          name: item.name, score: item.score ?? null, status: item.status || null, signals: item.signals || [],
          branches: (item.branches || []).map((branch) => branch.name).slice(0, 6),
          maxStreak: item.ladder?.maxStreak ?? null,
          ignition: (item.ignition || []).slice(0, 6).map(({ code, name, streakLabel, primaryConcept }) => ({ code, name, streakLabel, concept: primaryConcept || null })),
          core: [...(item.lead || []), ...(item.leader || []), ...(item.mid || [])].slice(0, 6).map((entry) => ({ ...stock(entry), role: entry.roleLabel || null, reason: entry.reason || null })),
          followers: few(item.followers),
          candidates: few(item.rideable)
        }))
      };
    }
  },

  get_sector_flows: {
    title: "资金流向",
    path: "/sectorflow",
    description: "读取行业与概念板块的主力资金流向（单位亿元）：今日净流入前十与流出前五、相对 5 日均值的增速榜，以及近 5 日、20 日累计流入前十。",
    read: "sectorflow",
    build(data) {
      if (!data?.ready || !data.rows) return null;
      const row = ({ code, name, today, avg5, vsAvg, n5, n20, streak }) => ({ code, name, today: round(today), avg5: round(avg5), vsAvg5: round(vsAvg), sum5d: round(n5), sum20d: round(n20), streak: streak ?? null });
      const by = (key, desc = true) => [...data.rows].filter((item) => Number.isFinite(Number(item[key]))).sort((a, b) => desc ? b[key] - a[key] : a[key] - b[key]);
      return {
        tradingDate: iso(data.rank?.day || data.close?.day), asOf: data.quoteTime || data.close?.quoteTime || null, live: Boolean(data.live), unit: "亿元",
        acceleration: (data.rank?.top || []).slice(0, 5).map(row),
        inflowToday: by("today").slice(0, 10).map(row),
        outflowToday: by("today", false).slice(0, 5).map(row),
        inflow5d: by("n5").slice(0, 10).map(row),
        inflow20d: by("n20").slice(0, 10).map(row)
      };
    }
  },

  get_etf_flows: {
    title: "宽基 ETF 资金",
    path: "/etfflow",
    description: "读取宽基 ETF（沪深300、中证500、中证1000 等）的资金净流入（单位亿元）：最新一日、近 5 日与近 20 日合计，按指数分组。",
    read: "etf",
    build(data) {
      if (!data?.ready) return null;
      const group = (item) => ({ name: item.name, fundCount: item.fundCount ?? null, latest: sum(item.points, 1), sum5d: sum(item.points, 5), sum20d: sum(item.points, 20) });
      return { tradingDate: iso(data.date), asOf: data.updatedAt || null, unit: data.unit || "亿元", total: group(data.total), groups: (data.series || []).map(group) };
    }
  },

  get_global_linkage: {
    title: "全球联动",
    path: "/home",
    description: "读取海外市场与 A 股的联动配对（中美、中韩）：按近 30 个交易日新闻热度排序的题材与个股配对、两边的日涨跌与周涨跌、产业关系说明。",
    read: "linkage",
    build(data) {
      if (!data?.groups) return null;
      const side = (item) => item ? { code: item.code, name: item.name, dayPct: round(item.perf?.day), weekPct: round(item.perf?.week) } : null;
      return {
        tradingDate: iso(data.tradingDate), asOf: data.asOf || null,
        groups: data.groups.map((group) => ({
          market: group.market, label: group.label,
          themes: (group.themes || []).slice(0, 10).map((theme) => ({
            theme: theme.theme,
            pairs: (theme.pairs || []).slice(0, 4).map((pair) => ({ aShare: side(pair.cn), overseas: side(pair.peer), relation: pair.relation || null, heat: round(pair.heat?.average, 1), syncRate: round(pair.direction?.syncRate, 4), lagDays: pair.lag ?? null }))
          }))
        }))
      };
    }
  },

  get_qdii_thermometer: {
    title: "QDII 温度计",
    path: "/qdiitrend",
    description: "读取纳指、标普 QDII 限购松紧的温度：当前等级（过热、偏热、正常、布局、进场）与持续天数，以及各等级信号在 T+5/10/20/60 的历史胜率。",
    read: "qdii",
    build(data) {
      if (!data?.now) return null;
      const levels = Object.fromEntries((data.signals || []).map((signal) => [signal.id, signal]));
      const current = levels[data.now.state];
      const winRate = (signal, index, horizon) => {
        if (!signal.expect) return null;
        const returns = signal.events.map((event) => event.returns?.[index]?.[horizon]).filter((value) => Number.isFinite(value));
        if (!returns.length) return null;
        const hits = returns.filter((value) => signal.expect === "down" ? value < 0 : value > 0).length;
        return { winRate: round(hits / returns.length, 4), samples: returns.length };
      };
      const indices = data.indices || [];
      return {
        asOf: data.now.date || null, indexThrough: data.indexThrough || null,
        current: { level: current?.label || data.now.state, meaning: current?.line || null, since: data.now.since || null, days: data.now.age ?? null },
        levels: (data.signals || []).map((signal) => ({
          level: signal.label, meaning: signal.line, expect: signal.expect === "down" ? "下跌" : signal.expect === "up" ? "上涨" : null,
          signals: signal.events.length,
          winRates: Object.fromEntries(indices.map((index) => [index.short || index.id, Object.fromEntries((data.horizons || []).map((h) => [`T+${h}`, winRate(signal, index.id, h)]))]))
        })),
        baseline: Object.fromEntries(indices.map((index) => [index.short || index.id, Object.fromEntries(Object.entries(index.reference || {}).map(([h, ref]) => [`T+${h}`, { downRatio: round(ref.down / ref.total, 4), upRatio: round(ref.up / ref.total, 4) }]))]))
      };
    }
  },

  get_gold_outlook: {
    title: "金价看板",
    path: "/gold",
    description: "读取金价看板：COMEX 与沪金最新价、当期 4 周预测（目标区间、上涨概率、是否在预测区间内）、每周 1 周预测、模型合理价与偏离、主要因子影响、风险/机会信号与内外盘价差。",
    read: "gold",
    build(snapshot) {
      if (!snapshot?.meta) return null;
      const summary = summarizeGold(snapshot);
      const model = snapshot.model?.ready ? { fairPrice: snapshot.model.fair ?? null, deviationPct: round(snapshot.model.deviationPct), pUp: summary.model.pUp, direction: summary.model.direction, backtestHitRate: snapshot.model.backtestHitRate ?? null } : null;
      return {
        tradeDate: snapshot.meta.tradeDate || null, asOf: snapshot.meta.generatedAt || null, horizonWeeks: snapshot.meta.horizonWeeks ?? 4,
        price: summary.price, signal: summary.signal, forecast4w: summary.forecast, model,
        forecast1w: (snapshot.weekly?.items || []).slice(-1).map(({ startDate, targetDate, frozenAt, startPrice, mean, low, high, pUp, direction, actual, deviationPct, hit }) => ({ startDate, targetDate, frozenAt, startPrice, mean, low, high, pUp, direction, actual, deviationPct, hit }))[0] || null,
        factors: (snapshot.factors || []).map(({ name, unit, value, change4w, changeUnit, impact4w, direction }) => ({ name, unit, value, change4w, changeUnit, impact4wPct: impact4w, direction })),
        premium: summary.premium ? { date: summary.premium.d, au9999: summary.premium.au, comexInCny: round(summary.premium.comexCny), premiumPct: round(summary.premium.total, 3) } : null
      };
    }
  },

  get_second_wave: {
    title: "题材二波",
    path: "/secondwave",
    description: "读取题材二波看板：第一波放量后缩量、比大盘抗跌、等待再度放量的概念指数，各档数量，以及已启动与待确认的指数清单。",
    read: "secondWave",
    build(data) {
      if (!data?.meta) return null;
      const list = candidatesOf(data).slice(0, 15).map(({ name, code, band, score, chg, retCum, drawdown, note }) => ({ name, code, band, score: round(score, 1), dayPct: round(chg), windowReturnPct: round(retCum), drawdownPct: round(drawdown), note: note || null }));
      const { total, started, watch, observe, fade } = data.stats || {};
      return { tradeDate: data.meta.tradeDate || null, asOf: data.meta.generatedAt || null, counts: { total, started, watch, observe, fade }, candidates: list };
    }
  },

  get_events: {
    title: "事件看板",
    path: "/events",
    description: "读取已登记的事件（会议、政策、技术突破、产业链）：所处阶段与判断理由、相关指数表现与估值水平、观察指标、产业链变量、相关个股，以及即将开始的事件。",
    read: "events",
    build(data) {
      if (!data?.cards) return null;
      const open = publicEvents(data);
      const summary = summarizeEvents(data);
      return {
        tradingDate: iso(open.day), asOf: open.generatedAt || null,
        upcoming: summary.upcoming,
        events: open.cards.map((card) => ({
          id: card.id, title: card.title, type: card.typeLabel, theme: card.theme || null, index: card.indexName || null,
          startDate: card.startDate || null, endDate: card.endDate || null,
          phase: card.phase ? { label: card.phase.label, reason: card.phase.reason || null, confidence: card.phase.confidence ?? null, daysToStart: card.phase.daysToStart ?? null, daysAfter: card.phase.daysAfter ?? null, daysElapsed: card.phase.daysElapsed ?? null } : null,
          indexPerformance: card.quote?.ok ? { dayPct: round(card.quote.changePct), d5Pct: round(card.quote.change5d), d20Pct: round(card.quote.change20d), aboveMa20: card.quote.aboveMa20 ?? null, aboveMa60: card.quote.aboveMa60 ?? null, drawdownPct: round(card.quote.drawdown) } : null,
          valuation: card.valuation?.ok ? { level: card.valuation.level?.label || null, pePercentile: card.valuation.pePercentile ?? null, peMedian: card.valuation.peMedian ?? null } : null,
          newsHeat: card.news?.heat ?? null,
          keyPoints: (card.news?.sentences || []).slice(0, 3),
          watch: (card.watch || []).map(({ name, metric, current }) => ({ name, metric, current })),
          chain: (card.chain || []).map((stage) => ({ stage: stage.name, variables: (stage.variables || []).map(({ name, statusLabel, directionLabel }) => ({ name, status: statusLabel || null, direction: directionLabel || null })) })),
          stocks: (card.stocks?.stocks || []).slice(0, 6).map((item) => ({ code: item.code, role: item.role?.label || null, d5Pct: round(item.change5d), d20Pct: round(item.change20d), score: item.score ?? null }))
        }))
      };
    }
  }
};

const CATEGORY = {
  get_limit_up_emotion: "市场", get_etf_flows: "市场", get_global_linkage: "市场", get_qdii_thermometer: "市场", get_gold_outlook: "市场",
  get_theme_anomalies: "题材", get_sector_flows: "题材", get_second_wave: "题材", get_events: "题材"
};

const flowRow = { code: str("板块代码"), name: str("板块名称"), today: num("今日主力净流入（亿元）"), avg5: num("近 5 日日均（亿元）"), vsAvg5: num("今日相对 5 日均值（亿元）"), sum5d: num("近 5 日累计（亿元）"), sum20d: num("近 20 日累计（亿元）"), streak: int("连续流入（正）或流出（负）天数") };
const etfGroup = { name: str("指数分组"), fundCount: int("基金数量"), latest: num("最新一日净流入（亿元）"), sum5d: num("近 5 日合计（亿元）"), sum20d: num("近 20 日合计（亿元）") };
const linkSide = { code: str("代码"), name: str("名称"), dayPct: num("日涨跌（%）"), weekPct: num("周涨跌（%）") };

/** 各看板回传格式（宽松：字段可缺、可为 null）。 */
export const BOARD_OUTPUTS = {
  get_limit_up_emotion: obj({
    tradingDate: str("交易日"), asOf: common.asOf, metrics: any("涨停、跌停、最高连板、晋级率等核心指标"), previous: any("上一交易日的同一组指标"),
    dataPending: str("部分明细待补齐时的说明（此时天梯与晋级相关指标不提供）"),
    conclusions: list({ tone: str("正面 / 中性 / 负面"), title: str("结论"), detail: str("说明") }, "看板结论"),
    promotion: list({ label: str("晋级档位"), baseCount: int("昨日家数"), promotedCount: int("今日晋级家数"), rate: num("晋级率（0–1）") }, "各级晋级"),
    premium: obj({ medianPct: num("昨日涨停今日涨幅中位数（%）"), upRatio: num("上涨比例（0–1）"), sampleSize: int("样本数") }, "昨日涨停溢价"),
    themes: list({ name: str("题材"), upCount: int("涨停家数"), downCount: int("跌停家数"), maxUpStreak: int("最高连板"), brokenCount: int("炸板家数"), status: str("强弱判断") }, "题材强弱（前 10）"),
    ladder: list({ label: str("连板档位"), count: int("家数"), stocks: list({ code: str("代码"), name: str("名称"), concept: str("所属题材") }) }, "连板天梯"),
    ...common
  }),
  get_theme_anomalies: obj({
    tradingDate: str("交易日"), asOf: common.asOf, themeCount: int("异动题材数"),
    themes: list({
      name: str("题材"), score: num("强度分"), status: str("状态"), signals: strs("异动信号"), branches: strs("细分方向"), maxStreak: int("最高连板"),
      ignition: list({ code: str("代码"), name: str("名称"), streakLabel: str("连板"), concept: str("所属题材") }, "点火"),
      core: list({ ...stockShape, role: str("领涨 / 龙头 / 中军"), reason: str("理由") }, "核心"),
      followers: list(stockShape, "跟风"), candidates: list(stockShape, "候选")
    }, "最多 10 个题材"),
    ...common
  }),
  get_sector_flows: obj({
    tradingDate: str("交易日"), asOf: common.asOf, live: bool("是否为盘中数据"), unit: str("单位"),
    acceleration: list(flowRow, "增速榜（今日相对 5 日均值）"), inflowToday: list(flowRow, "今日净流入前十"), outflowToday: list(flowRow, "今日净流出前五"),
    inflow5d: list(flowRow, "近 5 日累计前十"), inflow20d: list(flowRow, "近 20 日累计前十"), ...common
  }),
  get_etf_flows: obj({ tradingDate: str("交易日"), asOf: common.asOf, unit: str("单位"), total: obj(etfGroup, "全部宽基合计"), groups: list(etfGroup, "按指数分组"), ...common }),
  get_global_linkage: obj({
    tradingDate: str("交易日"), asOf: common.asOf,
    groups: list({ market: str("海外市场"), label: str("名称"), themes: list({ theme: str("题材"), pairs: list({ aShare: obj(linkSide), overseas: obj(linkSide), relation: str("产业关系"), heat: num("近 30 个交易日新闻热度"), syncRate: num("同向率（0–1）"), lagDays: int("领先或滞后天数") }) }) }, "中美、中韩配对"),
    ...common
  }),
  get_qdii_thermometer: obj({
    asOf: str("数据日期"), indexThrough: str("指数数据截至"),
    current: obj({ level: str("过热 / 偏热 / 正常 / 布局 / 进场"), meaning: str("含义"), since: str("开始日期"), days: int("持续天数") }, "当前温度"),
    levels: list({ level: str("温度等级"), meaning: str("含义"), expect: str("预期方向（下跌 / 上涨）"), signals: int("历史信号次数"), winRates: any("各指数在 T+5/10/20/60 的胜率与样本数") }, "各等级历史胜率"),
    baseline: any("各指数平时的下跌 / 上涨比例，作为胜率参照"), ...common
  }),
  get_gold_outlook: obj({
    tradeDate: str("交易日"), asOf: common.asOf, horizonWeeks: int("预测周期（周）"),
    price: any("COMEX 与沪金最新价"), signal: any("风险 / 机会信号"), forecast4w: any("当期 4 周预测：目标区间、上涨概率、是否在预测区间内"),
    model: obj({ fairPrice: num("模型合理价"), deviationPct: num("现价相对合理价偏离（%）"), pUp: num("上涨概率"), direction: str("方向"), backtestHitRate: num("回测命中率") }),
    forecast1w: any("最新一期 1 周预测与核对结果"),
    factors: list({ name: str("因子"), unit: str("单位"), value: num("当前值"), change4w: num("4 周变化"), changeUnit: str("变化单位"), impact4wPct: num("对金价的 4 周影响（%）"), direction: str("利多 / 利空") }, "主要因子"),
    premium: obj({ date: str("日期"), au9999: num("沪金 AU9999"), comexInCny: num("COMEX 折人民币"), premiumPct: num("内外盘价差（%）") }, "内外盘价差"),
    ...common
  }),
  get_second_wave: obj({
    tradeDate: str("交易日"), asOf: common.asOf, counts: obj({ total: int("总数"), started: int("已启动"), watch: int("待确认"), observe: int("观察"), fade: int("走弱") }),
    candidates: list({ name: str("概念指数"), code: str("代码"), band: str("已启动 / 待确认"), score: num("评分"), dayPct: num("当日涨跌（%）"), windowReturnPct: num("区间涨跌（%）"), drawdownPct: num("回撤（%）"), note: str("说明") }, "已启动与待确认，最多 15 个"),
    ...common
  }),
  get_events: obj({
    tradingDate: str("交易日"), asOf: common.asOf, upcoming: any("即将开始的事件"),
    events: list({
      id: str("事件 ID"), title: str("事件"), type: str("会议 / 政策 / 技术突破 / 产业链"), theme: str("题材"), index: str("相关指数"), startDate: str("开始日期"), endDate: str("结束日期"),
      phase: any("所处阶段、判断理由与置信度"), indexPerformance: any("相关指数的日、5 日、20 日表现与均线位置"), valuation: any("估值水平"),
      newsHeat: num("新闻热度"), keyPoints: strs("要点"), watch: any("观察指标"), chain: any("产业链变量"), stocks: any("相关个股")
    }, "已登记的事件"),
    ...common
  })
};

/** 注册表用的看板工具条目。 */
export function boardEntries() {
  return Object.fromEntries(BOARD_TOOLS.map((name) => {
    const spec = BOARD_SPECS[name];
    return [name, {
      title: spec.title, category: CATEGORY[name], description: spec.description, input: {}, output: BOARD_OUTPUTS[name],
      handler: ({ site, readers, toolOutput, unavailable }) => async () => {
        const data = spec.build(await readers[spec.read]());
        if (!data) return unavailable(`${spec.title}暂无已发布的数据。`, "no_snapshot");
        return toolOutput({ ...data, timezone, sourceUrl: `${site}${spec.path}` });
      }
    }];
  }));
}
