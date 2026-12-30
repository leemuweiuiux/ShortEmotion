// Market Emotion MCP 看板工具（2026-12-04 与产品确认）
//   原则：只回传看板页面上看得到的结果（我们的分析结果与看板展示的数据），不回传页面没有的原始取数；
//   长序列只给摘要，列表设上限。全部只读网站已经算好的快照，不调用 Wind。每次调用 1 积分（见 public-tools.js TOOL_COST）。
import { obj, list, num, int, str, bool, any, strs, common, stockShape } from "./schema.js";
import { getStore } from "../short-emotion/store.js";
import { readResource } from "../short-emotion/service.js";
import { readLimitUp, summarizeLimitUp, compactLadder } from "../limitup/service.js";
import { readSectorFlow } from "../sectorflow/service.js";
import { readGold } from "../gold/handler.js";
import { summarizeGold } from "../gold/outlook.js";
import { readSnapshot as readQdii } from "../qdii/handler.js";
import { readSnapshot as readEtf } from "../etf-flow/handler.js";
import { buildDashboard as buildEtf } from "../etf-flow/metrics.js";
import { readSecondWave } from "../second-wave/handler.js";
import { candidatesOf } from "../second-wave/compute.js";
import { readEvents, publicEvents, summarizeEvents } from "../events/handler.js";
import { readMacro } from "../macro/handler.js";
import { readDecision } from "../decision/handler.js";
import { readActiveEtf } from "../active-etf/handler.js";

export const BOARD_TOOLS = ["get_limit_up_emotion", "get_theme_anomalies", "get_sector_flows", "get_etf_flows", "get_global_linkage",
  "get_qdii_thermometer", "get_gold_outlook", "get_second_wave", "get_events", "get_macro_outlook", "get_decision_board", "get_active_etf"];

export const defaultReaders = {
  limitup: () => readLimitUp(getStore("cn"), "full"),
  anomalies: () => readResource("anomalies", "cn"),
  sectorflow: () => readSectorFlow(getStore("cn"), "full"),
  etf: async () => { const data = await readEtf(); return data ? buildEtf(data) : null; },
  linkage: () => readResource("global-linkage", "cn"),
  qdii: () => readQdii(),
  gold: () => readGold(),
  secondWave: () => readSecondWave(),
  events: () => readEvents(),
  macro: () => readMacro(),
  decision: () => readDecision(),
  activeEtf: () => readActiveEtf()
};

const timezone = "Asia/Shanghai";
const round = (value, digits = 2) => value == null || !Number.isFinite(Number(value)) ? null : Number(Number(value).toFixed(digits));
const iso = (day) => /^\d{8}$/.test(String(day || "")) ? `${String(day).slice(0, 4)}-${String(day).slice(4, 6)}-${String(day).slice(6)}` : day || null;
const stock = (item) => item ? { code: item.code || null, name: item.name || null, ...(item.changePct != null ? { changePct: round(item.changePct) } : {}) } : null;
const plain = (html) => html == null ? null : String(html).replace(/<\/?[a-z][^>]*>/gi, "");
const isNumber = (value) => value !== null && value !== undefined && Number.isFinite(Number(value));
const signed = (value) => `${Number(value) > 0 ? "+" : ""}${value}`;
const sum = (points = [], count) => round(points.slice(-count).reduce((total, point) => total + (Number(point.amount) || 0), 0));

/** 天梯与 /limitup 页面相同：板高降序，同档按首次封板时间排列；首板最多 12 只，其余档位最多 24 只，另有总数 count。 */
const streakText = (streak) => Number(streak) >= 2 ? `${Number(streak)}板` : "首板";
const ladderOf = (board) => compactLadder(board, Infinity).sort((a, b) => b.streak - a.streak).map(({ streak, label, count, stocks }) => ({ label, count,
  stocks: stocks.sort((a, b) => String(a.sealTime || "99").localeCompare(String(b.sealTime || "99"))).slice(0, streak === 1 ? 12 : 24)
    .map(({ code, name, concept, sealTime }) => ({ code, name, concept, sealTime: sealTime ? String(sealTime).slice(0, 5) : null })) }));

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
      const pending = summary.pending?.ladder || summary.pending?.relay, broken = board.brokenStreaks;
      return {
        tradingDate: iso(summary.tradingDate), asOf: summary.quoteTime,
        metrics: summary.metrics, previous: summary.previous ? { ...summary.previous, tradingDate: iso(summary.previous.tradingDate) } : null,
        dataPending: pending ? "部分明细暂缺，天梯与晋级相关指标暂不提供" : null,
        conclusions: (board.highlights || []).map(({ tone, title, detail }) => ({ tone, title, detail })),
        promotion: pending ? null : (board.promotion?.tiers || []).map(({ label, baseCount, promotedCount, rate }) => ({ label, baseCount, promotedCount, rate: round(rate, 4) })),
        premium: board.premium ? { medianPct: round(board.premium.median), upRatio: round(board.premium.upRatio, 4), sampleSize: board.premium.sampleSize ?? null } : null,
        themes: (board.themeStrength || []).slice(0, 10).map(({ name, upCount, downCount, maxUpStreak, brokenCount, status }) => ({ name, upCount, downCount, maxUpStreak, brokenCount, status })),
        ladder: pending ? null : ladderOf(board),
        ladderDepth: pending ? null : summary.metrics.ladderDepth,
        brokenStreaks: pending || !(broken?.brokenCount > 0) ? null : { label: streakText(broken.streak), brokenCount: broken.brokenCount, totalCount: broken.totalCount,
          outcome: `高度${(summary.metrics.maxStreak || 0) < broken.streak ? "回落" : "止步"}于 ${streakText(summary.metrics.maxStreak)}`,
          stocks: (broken.broken || []).slice(0, 12).map((item) => typeof item === "string" ? { code: item, name: null, concept: null } : { code: item.code, name: item.name || null, concept: item.concept || null }) }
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
      const lines = [...by("today").slice(0, 6), ...by("today", false).slice(0, 4).reverse()];
      const series = data.intraday?.series || {};
      return {
        trend: data.intraday?.times?.length ? { times: data.intraday.times, lines: lines.filter(({ code }) => series[code]).map(({ code, name }) => ({ code, name, values: series[code].map((value) => round(value)) })) } : null,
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
      const group = (item) => ({ name: item.name, fundCount: item.fundCount ?? null, latest: sum(item.points, 1), sum5d: sum(item.points, 5), sum20d: sum(item.points, 20),
        vsDayPct: round(item.comparison?.day?.pct, 1), vsWeekPct: round(item.comparison?.week?.pct, 1), vsMonthPct: round(item.comparison?.month?.pct, 1) });
      const days = (data.total?.points || []).slice(-10).map((point) => point.date).reverse(), amount = (item, day) => round(item.points?.find((point) => point.date === day)?.amount);
      const daily = { names: ["合计", ...(data.series || []).map((item) => item.name)], rows: days.map((day) => ({ day: iso(day), values: [data.total, ...(data.series || [])].map((item) => amount(item, day)) })) };
      return { daily, tradingDate: iso(data.date), asOf: data.updatedAt || null, unit: data.unit || "亿元", total: group(data.total), groups: (data.series || []).map(group) };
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
    description: "读取金价看板：现货黄金与沪金最新价、4 周与 1 周预测范围（核心区约一半、可能区约 8 成落在里面）与偏移、本期涨跌中利率与美元能解释多少、利率与美元变化的情景，以及内外盘价差。只预测范围，不预测方向。",
    read: "gold",
    build(snapshot) {
      if (!snapshot?.meta) return null;
      const s = summarizeGold(snapshot);
      return {
        tradeDate: s.price.gold?.day || snapshot.meta.tradeDate || null, asOf: snapshot.meta.generatedAt || null, horizonWeeks: snapshot.meta.horizonWeeks ?? 4,
        chart: snapshot.outlook ? { history: (snapshot.outlook.daily || []).slice(-60).map(({ d, c }) => [d, round(c, 1)]), forecast: snapshot.outlook.month?.fan || [] } : null,
        price: s.price, forecast4w: s.month, forecast1w: s.week, record1w: s.record, scenarios: s.scenarios,
        factors: (snapshot.factors || []).map(({ name, unit, value, change4w, changeUnit, impact4w, direction }) => ({ name, unit, value, change4w, changeUnit, impact4wPct: impact4w, direction })),
        premium: s.premium ? { date: s.premium.d, au9999: s.premium.au, spotInCny: round(s.premium.comexCny), premiumPct: round(s.premium.total, 3) } : null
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
  },

  get_macro_outlook: {
    title: "宏观看板",
    path: "/macro",
    description: "读取宏观流动性看板：宏观评分与仓位上限、库存／信用／美林时钟／美联储／康波五个周期所处的阶段，以及 PMI、剪刀差、社融、PPI、国债收益率、美元指数六项指标。",
    read: "macro",
    build(data) {
      if (!data?.verdict) return null;
      const { score, level, title, action, ceiling } = data.verdict;
      return {
        month: data.meta?.month ? `${String(data.meta.month).slice(0, 4)}-${String(data.meta.month).slice(4, 6)}` : null, asOf: data.meta?.generatedAt || null,
        verdict: { score: score ?? null, level: level || null, title: plain(title), action: plain(action), ceiling: ceiling || null },
        cycles: (data.cycleCards || []).map((card) => ({ name: card.name, horizon: card.horizon || null, stage: card.value, tone: card.tone || null, note: plain(card.sub),
          stages: (card.stages || card.quad || []).map(({ t, on }) => ({ name: t, current: Boolean(on) })) })),
        indicators: (data.econCards || []).map((card) => ({ name: card.name, value: card.value, unit: card.unit || null, tone: card.tone || null, note: plain(card.sub),
          trend: (card.spark || []).slice(-24).map(({ m, v }) => ({ month: `${String(m).slice(0, 4)}-${String(m).slice(4, 6)}`, value: v })) }))
      };
    }
  },

  get_decision_board: {
    title: "决策看板",
    path: "/decision",
    description: "读取 A 股决策看板的结论：综合分与应对方式，以及环境、情绪、执行、仓位四层各自的判断。",
    read: "decision",
    build(data) {
      if (!data?.summary) return null;
      const { score, level, title, layers } = data.summary;
      const missing = [...new Set((data.meta?.failures || []).map((item) => String(item).split(/[:：]/)[0].trim()).filter(Boolean))];
      return {
        tradeDate: data.meta?.tradeDate || null, asOf: data.meta?.generatedAt || null, live: Boolean(data.meta?.intraday),
        dataPending: missing.length ? `部分数据暂缺：${missing.join("、")}` : null,
        verdict: { score: score ?? null, level: level || null, title: title || null },
        layers: (layers || []).map((layer) => ({ name: layer.name, level: layer.level || null, verdict: plain(layer.verdict) }))
      };
    }
  },

  get_active_etf: {
    title: "主动 ETF 持仓",
    path: "/activeetf",
    description: "读取主动 ETF 持仓看板：近 5 日基金买入与卖出较多的个股、不同风格基金的行业增减，以及跟踪信号发出后的表现。",
    read: "activeEtf",
    build(data) {
      if (!data?.meta || !data.funds) return null;
      const d5 = data.buying?.d5;
      // 与看板同一口径：主动选股的基金与量化基金分开数；各基金的动作按看板的基金顺序排列。
      const styles = { 红利: 0, 价值: 1, 均衡: 2, 成长: 3 }, quant = (fund) => fund.method === "量化";
      const order = [...data.funds].sort((a, b) => quant(a) - quant(b) || (styles[a.style] ?? 9) - (styles[b.style] ?? 9) || a.code.localeCompare(b.code));
      const held = new Map((data.holdings || []).map((item) => [item.code, item.funds || []]));
      const change = (item, side) => isNumber(item.size) ? `${signed(item.size.toFixed(2))} 个百分点`
        : side === "up" && item.built && item.subjective === 1 ? "新建仓" : side === "down" && item.exited && item.subjective === 1 ? "清仓" : isNumber(item.shares) ? `持股 ${signed((item.shares * 100).toFixed(0))}%` : null;
      const pick = (items, side) => (items || []).slice(0, 8).map((item) => ({ code: item.code, name: item.name, industry: item.industry || null, fundCount: item.subjective ?? 0, quantCount: (item.funds?.length ?? 0) - (item.subjective ?? 0), days: item.days ?? null, streak: item.streak ?? null, change: change(item, side), relPct: isNumber(item.rel) ? round(item.rel * 100, 1) : null, building: Boolean(item.building),
        actions: order.map(({ code }) => item.funds?.includes(code) ? (side === "up" ? "buy" : "sell") : item.opposite?.includes(code) ? (side === "up" ? "sell" : "buy") : held.get(item.code)?.includes(code) ? "hold" : "none") }));
      const result = (item) => item?.n ? { samples: item.n, hitRate: round(item.hit, 4), avgPct: round(item.avg * 100) } : null;
      return {
        tradeDate: iso(data.meta.latest), asOf: data.meta.generatedAt || null,
        funds: { total: data.funds.length, quant: data.funds.filter(quant).length, names: order.map((fund) => fund.name), activeToday: data.periods?.find((period) => period.key === "d1")?.active ?? 0 },
        period: d5 ? { from: iso(d5.from), to: iso(d5.to) } : null,
        buying: pick(d5?.up, "up"), selling: pick(d5?.down, "down"),
        industryFlows: (data.flows?.rows || []).map(({ key, funds, up, down }) => ({ style: key, fundCount: funds, up: up || [], down: down || [] })),
        tracking: (data.tracking || []).map(({ group, logged, t5, t20 }) => ({ signal: { build: "疑似建仓", buy: "多只基金买入", sell: "多只基金卖出" }[group] || group, logged, t5: result(t5), t20: result(t20) }))
      };
    }
  }
};

const CATEGORY = {
  get_limit_up_emotion: "市场", get_etf_flows: "市场", get_global_linkage: "市场", get_qdii_thermometer: "市场", get_gold_outlook: "市场", get_macro_outlook: "市场", get_decision_board: "市场", get_active_etf: "市场",
  get_theme_anomalies: "题材", get_sector_flows: "题材", get_second_wave: "题材", get_events: "题材"
};

const flowRow = { code: str("板块代码"), name: str("板块名称"), today: num("今日主力净流入（亿元）"), avg5: num("近 5 日日均（亿元）"), vsAvg5: num("今日相对 5 日均值（亿元）"), sum5d: num("近 5 日累计（亿元）"), sum20d: num("近 20 日累计（亿元）"), streak: int("连续流入（正）或流出（负）天数") };
const etfGroup = { name: str("指数分组"), fundCount: int("基金数量"), latest: num("最新一日净流入（亿元）"), sum5d: num("近 5 日合计（亿元）"), sum20d: num("近 20 日合计（亿元）"), vsDayPct: num("最新一日较前一日（%）"), vsWeekPct: num("较近一周均值（%）"), vsMonthPct: num("较近一月均值（%）") };
const linkSide = { code: str("代码"), name: str("名称"), dayPct: num("日涨跌（%）"), weekPct: num("周涨跌（%）") };

/** 各看板回传格式（宽松：字段可缺、可为 null）。 */
export const BOARD_OUTPUTS = {
  get_limit_up_emotion: obj({
    tradingDate: str("交易日"), asOf: common.asOf, metrics: any("涨停、跌停、最高连板、晋级率等核心指标"), previous: any("上一交易日的同一组指标"),
    dataPending: str("部分明细暂缺时的说明（此时天梯与晋级相关指标不提供）"),
    conclusions: list({ tone: str("正面 / 中性 / 负面"), title: str("结论"), detail: str("说明") }, "看板结论"),
    promotion: list({ label: str("晋级档位"), baseCount: int("昨日家数"), promotedCount: int("今日晋级家数"), rate: num("晋级率（0–1）") }, "各级晋级"),
    premium: obj({ medianPct: num("昨日涨停今日涨幅中位数（%）"), upRatio: num("上涨比例（0–1）"), sampleSize: int("样本数") }, "昨日涨停溢价"),
    themes: list({ name: str("题材"), upCount: int("涨停家数"), downCount: int("跌停家数"), maxUpStreak: int("最高连板"), brokenCount: int("炸板家数"), status: str("强弱判断") }, "题材强弱（前 10）"),
    ladder: list({ label: str("连板档位"), count: int("家数"), stocks: list({ code: str("代码"), name: str("名称"), concept: str("所属题材"), sealTime: str("首次封板时间") }) }, "连板天梯：同档按封板时间排列"),
    ladderDepth: int("梯队深度"),
    brokenStreaks: obj({ label: str("昨日最高板"), brokenCount: int("未晋级家数"), totalCount: int("昨日家数"), outcome: str("今日高度"), stocks: any("断板个股") }, "断板"),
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
    trend: obj({ times: strs("时间点"), lines: any("流入前六与流出前四板块在各时间点的累计净流入（亿元）") }, "当日累计净流入走势"),
    acceleration: list(flowRow, "增速榜（今日相对 5 日均值）"), inflowToday: list(flowRow, "今日净流入前十"), outflowToday: list(flowRow, "今日净流出前五"),
    inflow5d: list(flowRow, "近 5 日累计前十"), inflow20d: list(flowRow, "近 20 日累计前十"), ...common
  }),
  get_etf_flows: obj({ tradingDate: str("交易日"), asOf: common.asOf, unit: str("单位"), total: obj(etfGroup, "全部宽基合计"), groups: list(etfGroup, "按指数分组"), daily: obj({ names: strs("各列名称"), rows: list({ day: str("交易日"), values: any("各列当日净流入（亿元），顺序同 names") }) }, "近 10 个交易日每日净流入"), ...common }),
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
    chart: any("金价走势图：近 60 个交易日收盘价与 4 周预测范围"), price: any("现货黄金与沪金最新价"), forecast4w: any("当期 4 周预测范围：核心区 core（约一半）、可能区 low/high（约 8 成），现在是否在核心区 inCore / 可能区 status，本期涨跌与利率美元的解释"),
    forecast1w: any("本周预测范围：核心区（约一半）、可能区（约 8 成），以及现价相对预测中线的偏移"),
    record1w: obj({ weeks: int("已到期周数"), inCore: int("落在核心区的周数"), inBand: int("落在可能区的周数") }, "1 周预测的实际记录"),
    scenarios: any("美元或实际利率变化时金价大约怎么变"),
    factors: list({ name: str("因子"), unit: str("单位"), value: num("当前值"), change4w: num("4 周变化"), changeUnit: str("变化单位"), impact4wPct: num("对金价的 4 周影响（%）"), direction: str("与金价同向 / 反向 / 参考") }, "主要因子"),
    premium: obj({ date: str("日期"), au9999: num("沪金 AU9999"), spotInCny: num("现货黄金折人民币"), premiumPct: num("内外盘价差（%）") }, "内外盘价差"),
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
  }),
  get_macro_outlook: obj({
    month: str("数据月份"), asOf: common.asOf,
    verdict: obj({ score: int("宏观评分（0–100）"), level: str("ok=偏松；warn=中性；danger=偏紧"), title: str("结论"), action: str("应对方式"), ceiling: str("仓位上限") }, "总结论"),
    cycles: list({ name: str("周期"), horizon: str("周期长度"), stage: str("当前阶段"), tone: str("ok / warn / danger"), note: str("说明"), stages: list({ name: str("阶段"), current: bool("是否为当前阶段") }) }, "五个周期"),
    indicators: list({ name: str("指标"), value: str("最新值"), unit: str("单位"), tone: str("ok / warn / danger"), note: str("说明与前值"), trend: list({ month: str("月份"), value: num("数值") }, "最近走势，最多 24 期") }, "六项指标"),
    ...common
  }),
  get_decision_board: obj({
    tradeDate: str("交易日"), asOf: common.asOf, live: bool("是否为盘中数据"), dataPending: str("部分数据暂缺时的说明"),
    verdict: obj({ score: int("综合分（0–100）"), level: str("ok / warn / danger"), title: str("结论") }, "综合结论"),
    layers: list({ name: str("环境层 / 情绪层 / 执行层 / 仓位层"), level: str("ok / warn / danger"), verdict: str("判断") }, "四层判断"),
    ...common
  }),
  get_active_etf: obj({
    tradeDate: str("持仓日期"), asOf: common.asOf, funds: obj({ total: int("跟踪的基金数"), quant: int("其中量化基金数"), names: strs("基金名称"), activeToday: int("今日调仓的基金数") }), period: obj({ from: str("开始日期"), to: str("结束日期") }, "近 5 日的起止日期"),
    buying: list({ code: str("代码"), name: str("名称"), industry: str("行业"), fundCount: int("买入的主动选股基金数"), quantCount: int("另有几只量化基金"), days: int("累计天数"), streak: int("最长连续天数"), change: str("幅度"), relPct: num("相对大盘（%）"), building: bool("是否疑似建仓"), actions: strs("各基金的动作，顺序同 funds.names：buy / sell / hold / none") }, "近 5 日买入，最多 8 只"),
    selling: list({ code: str("代码"), name: str("名称"), industry: str("行业"), fundCount: int("卖出的主动选股基金数"), quantCount: int("另有几只量化基金"), days: int("累计天数"), streak: int("最长连续天数"), change: str("幅度"), relPct: num("相对大盘（%）"), building: bool("是否疑似建仓"), actions: strs("各基金的动作，顺序同 funds.names：buy / sell / hold / none") }, "近 5 日卖出，最多 8 只"),
    industryFlows: list({ style: str("基金风格"), fundCount: int("基金数"), up: strs("增持行业"), down: strs("减持行业") }, "不同风格的行业增减"),
    tracking: list({ signal: str("信号"), logged: int("记录次数"), t5: obj({ samples: int("样本数"), hitRate: num("命中率（0–1）：买入类看跑赢大盘，卖出类看跑输大盘"), avgPct: num("平均超额收益（%）") }), t20: obj({ samples: int("样本数"), hitRate: num("命中率（0–1）：买入类看跑赢大盘，卖出类看跑输大盘"), avgPct: num("平均超额收益（%）") }) }, "信号发出后的表现"),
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
