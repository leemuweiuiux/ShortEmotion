// 对话卡片的定义：每个工具一张卡片，每张卡片由若干小组件组成。唯一的事实来源——
//   服务端用它生成工具的 widget 参数、按小组件裁剪回传数据；卡片页面用它画出对应内容。
// 小组件：id（widget 参数的值）、title（分页名称）、keys（用到的回传字段）、pick（只取列表里的部分字段，可省略）、render（数据 → HTML）。
import { esc, DASH, isNum, arr, fmt, text, ratio, delta, chip, levelText, kpis, table, named, flows, meters, notes, steps, line, heading, para, empty, clock, ring, verdictBar, rows, stockTag, multiLine, heat, goldChart } from "./ui.js";

const DIMENSIONS = { breadth: "市场广度", limits: "极端反馈", ladder: "连板梯队", profit: "赚钱效应", themes: "题材聚焦", liquidity: "成交环境" };
const only = (key, fields) => (data) => ({ [key]: arr(data[key]).map((item) => Object.fromEntries(fields.filter((name) => name in item).map((name) => [name, item[name]]))) });
const flowTable = (caption, rows, key, label) => table(caption, ["板块", `#${label}`, "#今日", "#连续天数"], arr(rows).map((row) => [named(row.name), delta(row[key], ""), delta(row.today, ""), isNum(row.streak) ? `${row.streak < 0 ? "流出" : "流入"} ${Math.abs(row.streak)} 天` : DASH]));
const stockLine = (label, items) => arr(items).length ? `<div class="row"><dt>${esc(label)}</dt><dd class="stocks">${arr(items).map((item) => stockTag(item.name, isNum(item.changePct) ? delta(item.changePct) : esc(item.streakLabel || ""))).join("")}</dd></div>` : "";
const SIGNALS = { limit: "涨停点火", news: "消息催化", surge: "批量拉升" };
const pairs = (market) => ({ keys: ["groups"], pick: (data) => ({ groups: arr(data.groups).filter((group) => group.market === market) }),
  render: (data) => arr(data.groups).filter((group) => group.market === market).flatMap((group) => arr(group.themes)).map((theme) => {
    const side = (key) => [...new Map(arr(theme.pairs).filter((pair) => pair[key]).map((pair) => [pair[key].code, pair[key]])).values()].map((s) => [named(s.name, `${{ aShare: "A股", overseas: market === "KR" ? "韩股" : "美股" }[key]} · ${s.code}`), delta(s.dayPct), delta(s.weekPct)]);
    const sync = arr(theme.pairs).map((pair) => pair.syncRate).filter(isNum);
    return `<section class="box"><h3>${text(theme.theme)}${sync.length ? `<small>同向率 ${ratio(Math.max(...sync))}</small>` : ""}</h3>${theme.pairs?.[0]?.relation ? `<p class="hint"><b>产业链关系</b> ${esc(theme.pairs[0].relation)}</p>` : ""}${table(`${theme.theme}个股表现`, ["名称", "#日收益", "#周收益"], [...side("aShare"), ...side("overseas")])}</section>`;
  }).join("") || empty() });
const PHASES = ["预期形成", "催化落地", "发酵扩散", "兑现/证伪"];
const track = (label) => { const at = PHASES.indexOf(label); return at < 0 ? "" : `<ol class="phases">${PHASES.map((name, i) => `<li class="${i < at ? "done" : i === at ? "now" : ""}"${i === at ? ' aria-current="step"' : ""}>${name}</li>`).join("")}</ol>`; };
const span = (range) => isNum(range?.low) && isNum(range?.high) ? `${Math.round(range.low)}–${Math.round(range.high)}` : DASH;
const forecast = (title, data, band) => !data ? "" : `${heading(title)}${kpis([
  ["核心区", span(data.core), data.inCore === true ? "现价在内" : data.inCore === false ? "现价在外" : ""],
  ["可能区", span(band), ""], ["到期日", text(String(data.targetDate || "").slice(5)), isNum(data.daysLeft) ? `还有 ${data.daysLeft} 天` : ""]], "tri")}`;
const bet = (pick) => !pick || pick.status === "none" ? "未挑选" : `${named(pick.name, pick.code)}`;
const betResult = (pick) => !pick || pick.status === "none" ? DASH : `${({ hit: "命中", miss: "未命中", pending: "待验证" })[pick.status] || text(pick.status)}${isNum(pick.returnPct) ? ` ${delta(pick.returnPct)}` : ""}`;

// 与 /limitup 页面的 renderLadder 相同：断板提示、每档条形（最短 2%）、最高一档首个封板的标为龙头
const boards = (label) => String(label).replace("连板", "板");
const ladder = (d) => {
  const tiers = arr(d.ladder), max = Math.max(...tiers.map((tier) => tier.count || 0), 1), broken = d.brokenStreaks;
  if (!tiers.length) return empty();
  return `<p class="hint">${isNum(d.ladderDepth) ? `${text(boards(tiers[0].label))} · 深度 ${d.ladderDepth}/${tiers.length}。` : ""}同档内按首次封板时间排列。</p>${
    broken ? `<div class="broken"><p><span aria-hidden="true">⚠</span> 断板 ${text(broken.label)} ${fmt(broken.brokenCount, 0)}/${fmt(broken.totalCount, 0)} 家未晋级，${text(broken.outcome)}</p><div class="stocks">${arr(broken.stocks).map((s) => stockTag(s.name || s.code, esc(s.concept || ""), { code: s.name ? s.code : "" })).join("")}</div></div>` : ""}<ol class="ladder">${
    tiers.map((tier, i) => { const stocks = arr(tier.stocks), more = tier.count - stocks.length;
      return `<li><b class="tier">${text(boards(tier.label))}</b><div><p class="bar"><i class="track" aria-hidden="true"><i style="width:${Math.max(2, Math.round(tier.count / max * 100))}%"></i></i><b>${fmt(tier.count, 0)}<small>家</small></b></p><div class="stocks">${
        stocks.map((s, k) => stockTag(s.name, esc(s.concept || ""), { lead: !i && !k, time: s.sealTime })).join("")}${more > 0 ? `<span class="more">其余 ${more} 只</span>` : ""}</div></div></li>`; }).join("")}</ol>`;
};

export const CARDS = {
  get_account: { title: "我的积分", widgets: [
    { id: "balance", title: "积分", keys: ["balance", "unlimited", "mcpCallsToday"], render: (d) => kpis([["剩余积分", d.unlimited ? "不限额" : fmt(d.balance, 0)], ["今日调用", `${fmt(d.mcpCallsToday, 0)} 次`]]) }
  ] },
  get_market_sentiment: { title: "A股短线情绪", stack: true, widgets: [
    { id: "score", title: "短线情绪", keys: ["score", "phase", "posture", "summary", "scoreVersion"], render: (d) => `<div class="pulse">${ring(d.score, "情绪分")}<div><small>情绪阶段</small><p class="phase">${text(d.phase)}${d.posture ? ` <span class="chip solid">姿态 · ${esc(d.posture)}</span>` : ""}</p>${d.summary ? `<p class="hint">${esc(d.summary)}</p>` : ""}</div></div>` },
    { id: "dimensions", title: "各维度分", keys: ["dimensions"], render: (d) => `<ul class="dims">${Object.entries(d.dimensions || {}).map(([key, value]) => `<li><span>${esc(DIMENSIONS[key] || key)}</span><i class="track" aria-hidden="true"><i style="width:${Math.max(2, Math.min(100, Number(value) || 0))}%"></i></i><b>${fmt(value, 0)}</b></li>`).join("")}</ul>` }
  ] },
  get_market_sentiment_history: { title: "短线情绪历史", widgets: [
    { id: "trend", title: "走势", keys: ["items"], render: (d) => {
      const items = arr(d.items), old = [...items].reverse();
      return `${line(old.map((item) => ({ value: item.score })), { label: `情绪分走势：${old.map((item) => `${item.tradingDate} ${item.score} 分`).join("，")}` })}${table("每日情绪分", ["交易日", "#情绪分", "阶段", "结果"], items.map((item) => [text(item.tradingDate), fmt(item.score, 0), text(item.phase), ({ close: "收盘", intraday: "盘中", last_available: "最近可用" })[item.snapshotType] || DASH]))}`;
    } }
  ] },
  get_daily_brief: { title: "每日看点", widgets: [
    { id: "articles", title: "看点", keys: ["items"], render: (d) => arr(d.items).length ? `<ul class="articles">${arr(d.items).map((item) => `<li>${chip(({ morning: "早报", noon: "午间", evening: "收评" })[item.edition] || item.edition)}<b>${link(item.sourceUrl, item.title)}</b>${item.summary ? `<p>${esc(item.summary)}</p>` : ""}<small>${esc(clock(item.publishedAt))}</small></li>`).join("")}</ul>` : empty() }
  ] },
  get_limit_up_emotion: { title: "涨停情绪", widgets: [
    { id: "overview", title: "情绪总览", keys: ["metrics", "previous"], render: ({ metrics, previous }) => {
      const m = metrics || {}, p = previous || {}, was = (now, before, flip) => isNum(now) && isNum(before) ? `较昨日 <span class="${now === before ? "flat" : now > before === !flip ? "up" : "down"}">${now > before ? "+" : ""}${now - before}</span> 家（${fmt(before, 0)} → ${fmt(now, 0)}）` : "";
      return kpis([["涨停家数", `<span class="up">${fmt(m.limitUpCount, 0)}</span>`, was(m.limitUpCount, p.limitUpCount)], ["跌停家数", `<span class="down">${fmt(m.limitDownCount, 0)}</span>`, was(m.limitDownCount, p.limitDownCount, true)],
        ["最高板", isNum(p.maxStreak) && m.maxStreak !== p.maxStreak ? `<span class="${m.maxStreak > p.maxStreak ? "up" : "down"}">${fmt(m.maxStreak, 0)}板 ${m.maxStreak > p.maxStreak ? "↑" : "↓"}</span>` : `${fmt(m.maxStreak, 0)}板`, isNum(p.maxStreak) ? `上日 ${p.maxStreak}板` : ""], ["涨跌停差", isNum(m.limitUpCount) && isNum(m.limitDownCount) ? delta(m.limitUpCount - m.limitDownCount, "", 0) : DASH, `涨停 ${fmt(m.limitUpCount, 0)} · 跌停 ${fmt(m.limitDownCount, 0)}`]]);
    } },
    { id: "conclusions", title: "今日亮点", keys: ["conclusions"], render: (d) => notes(arr(d.conclusions)) },
    { id: "ladder", title: "涨停天梯", keys: ["ladder", "ladderDepth", "brokenStreaks"], render: ladder },
    { id: "promotion", title: "晋级率", keys: ["promotion"], render: (d) => { const tiers = arr(d.promotion), base = tiers.reduce((n, t) => n + (t.baseCount || 0), 0), done = tiers.reduce((n, t) => n + (t.promotedCount || 0), 0); return tiers.length ? `<p class="total"><b>${base ? `${(done / base * 100).toFixed(1)}%` : DASH}</b> <span>${done} / ${base} 家昨日涨停今日继续封板</span></p><ul class="promo">${[...tiers].reverse().map((t) => `<li><b>${text(t.label)}</b><i class="track" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, (t.rate || 0) * 100))}%"></i></i><span><b>${isNum(t.rate) ? `${(t.rate * 100).toFixed(1)}%` : DASH}</b> <small>${fmt(t.promotedCount, 0)}/${fmt(t.baseCount, 0)}</small></span></li>`).join("")}</ul><p class="hint">昨天涨停的股票，今天继续涨停的比例。</p>` : empty(); } },
    { id: "themes", title: "概念题材聚合", keys: ["themes"], render: (d) => rows(arr(d.themes).map((t) => ({ title: `${text(t.name)} ${chip(t.status, "warn")}`, note: `最高 ${fmt(t.maxUpStreak, 0)} 板 · 炸板 ${fmt(t.brokenCount, 0)} · 跌停 ${fmt(t.downCount, 0)}`, value: `${fmt(t.upCount, 0)}<small>家涨停</small>` }))) },
    { id: "premium", title: "昨日涨停溢价", keys: ["premium"], render: ({ premium: p }) => p ? kpis([["涨幅中位数", delta(p.medianPct)], ["上涨比例", ratio(p.upRatio)], ["统计家数", `${fmt(p.sampleSize, 0)} 家`]]) : empty() }
  ] },
  get_theme_anomalies: { title: "题材异动", widgets: [
    { id: "strength", title: "当日题材异动", keys: ["themes"], pick: only("themes", ["name", "score", "status", "signals", "branches", "maxStreak"]), render: (d) => rows(arr(d.themes).map((t) => ({ title: text(t.name), note: [t.status, ...arr(t.signals).map((id) => SIGNALS[id]).filter(Boolean), t.maxStreak ? `最高 ${t.maxStreak} 板` : ""].filter(Boolean).map(esc).join(" · "), value: fmt(t.score, 0) }))) },
    { id: "stocks", title: "个股分层", keys: ["themes"], pick: only("themes", ["name", "ignition", "core", "followers", "candidates"]), render: (d) => arr(d.themes).map((t) => `${heading(t.name)}<dl class="rows">${stockLine("点火", t.ignition)}${stockLine("核心", t.core)}${stockLine("跟风", t.followers)}${stockLine("候选", t.candidates)}</dl>`).join("") || empty() }
  ] },
  get_sector_flows: { title: "资金流向", note: "单位：亿元", widgets: [
    { id: "today", title: "主力资金流向", keys: ["inflowToday", "outflowToday", "trend"], render: (d) => arr(d.trend?.lines).length ? multiLine(arr(d.trend.times), d.trend.lines, `当日累计主力净流入走势，截至 ${d.trend.times.at(-1)}：${d.trend.lines.map((item) => `${item.name} ${item.values.at(-1)} 亿元`).join("，")}`) : flows([...arr(d.inflowToday).slice(0, 8), ...arr(d.outflowToday).slice(0, 5).reverse()].map((row) => ({ name: row.name, value: row.today }))) },
    { id: "acceleration", title: "增速", keys: ["acceleration"], render: (d) => flowTable("今日相对近 5 日均值", d.acceleration, "vsAvg5", "相对 5 日均值") },
    { id: "sum5d", title: "近 5 日", keys: ["inflow5d"], render: (d) => flowTable("近 5 日累计流入", d.inflow5d, "sum5d", "5 日累计") },
    { id: "sum20d", title: "近 20 日", keys: ["inflow20d"], render: (d) => flowTable("近 20 日累计流入", d.inflow20d, "sum20d", "20 日累计") }
  ] },
  get_etf_flows: { title: "宽基ETF", note: "单位：亿元", widgets: [
    { id: "total", title: "资金概览", keys: ["total"], render: ({ total: t }) => t ? kpis([["当日净流入", delta(t.latest, ""), `${fmt(t.fundCount, 0)} 只 ETF · 亿元`], ["近 5 日", delta(t.sum5d, ""), "亿元"], ["近 20 日", delta(t.sum20d, ""), "亿元"]]) : empty() },
    { id: "groups", title: "各类宽基", keys: ["groups"], render: (d) => arr(d.groups).length ? `<ul class="tiles">${d.groups.map((g) => `<li><b>${text(g.name)}</b><strong>${delta(g.latest, "")}</strong><small>${fmt(g.fundCount, 0)} 只 ETF</small><dl>${[["近 5 日", g.sum5d], ["近 20 日", g.sum20d]].map(([name, value]) => `<div><dt>${name}</dt><dd>${delta(value, "")}</dd></div>`).join("")}</dl></li>`).join("")}</ul>` : empty() },
    { id: "daily", title: "每日净流入", keys: ["daily"], render: (d) => `${heat("近 10 个交易日每日净流入（亿元）", arr(d.daily?.names), arr(d.daily?.rows))}<p class="hint">红：净申购，绿：净赎回；颜色深浅按各列相对大小。</p>` }
  ] },
  get_global_linkage: { title: "全球联动", widgets: [{ id: "us", title: "中美联动", ...pairs("US") }, { id: "kr", title: "中韩联动", ...pairs("KR") }] },
  get_qdii_thermometer: { title: "QDII 温度计", widgets: [
    { id: "current", title: "美股 QDII 温度计", keys: ["current"], render: ({ current: c }) => c ? `<ol class="thermo">${[["过热", "hot"], ["偏热", "warm"], ["正常", "mid"], ["布局", "mild"], ["进场", "cool"]].map(([name, cls]) => `<li class="${cls}${name === c.level ? " on" : ""}"${name === c.level ? ' aria-current="true"' : ""}><i aria-hidden="true"></i>${name}</li>`).join("")}</ol><p class="phase">${text(c.level)} <span class="hint">${text(c.meaning)}</span></p><p class="hint">${c.since ? `${esc(c.since)} 进入，` : ""}已持续 ${fmt(c.days, 0)} 天</p>` : empty() },
    { id: "win_rates", title: "信号胜率", keys: ["levels", "baseline"], render: (d) => {
      const levels = arr(d.levels).filter((level) => level.expect), names = Object.keys(levels[0]?.winRates || {});
      return names.map((name) => { const terms = Object.keys(levels[0].winRates[name] || {}); return `${heading(name)}${table(`${name}各等级历史胜率`, ["等级", "预期", ...terms.map((term) => `#${term}`), "#次数"], levels.map((level) => [text(level.level), text(level.expect), ...terms.map((term) => ratio(level.winRates?.[name]?.[term]?.winRate)), fmt(level.signals, 0)]))}`; }).join("") || empty();
    } }
  ] },
  get_gold_outlook: { title: "金价看板", widgets: [
    { id: "price", title: "金价看板", keys: ["price", "premium"], render: ({ price: p, premium }) => kpis([["现货黄金", `${fmt(p?.gold?.price, 1)} <small>${delta(p?.gold?.chg)}</small>`, "美元/盎司"], ["上金所 Au9999", `${fmt(p?.au9999?.price)} <small>${delta(p?.au9999?.chg)}</small>`, "元/克"], ["内外价差", delta(premium?.premiumPct), "国内比国际"]]) },
    { id: "forecast", title: "走势与预测", keys: ["chart", "forecast4w", "forecast1w", "record1w"], render: (d) => `${goldChart(d.chart || {})}${forecast("4 周", d.forecast4w, d.forecast4w)}${forecast("1 周", d.forecast1w, d.forecast1w?.band)}${d.forecast4w ? `<p class="hint">约一半的情况落在核心区，约 8 成落在可能区。</p>` : ""}` || empty() },
    { id: "scenarios", title: "因子敏感度", keys: ["scenarios"], render: (d) => arr(d.scenarios).map((s) => `${heading(`${s.name}变化时`)}${table(`${s.name}变化时的金价`, [s.name, "#金价变动", "#对应价格"], arr(s.items).map((item) => [text(item.shock), delta(item.pct, "%", 1), fmt(item.price, 0)]))}`).join("") || empty() },
    { id: "factors", title: "影响因素", keys: ["factors"], render: (d) => table("主要因子", ["因子", "#当前值", "#4 周变化", "#对金价影响", "关系"], arr(d.factors).map((f) => [text(f.name), `${fmt(f.value)}${esc(f.unit || "")}`, isNum(f.change4w) ? `${f.change4w > 0 ? "+" : ""}${fmt(f.change4w)}${esc(f.changeUnit === "pp" ? " 个百分点" : f.changeUnit || "")}` : DASH, delta(f.impact4wPct, "%", 1), text(f.direction)])) }
  ] },
  get_second_wave: { title: "题材二波", stack: true, widgets: [
    { id: "counts", title: "题材二波形态", keys: ["counts"], render: ({ counts: c }) => c ? kpis([["参与评分", fmt(c.total, 0), "个题材指数"], ["已启动", `<span class="up">${fmt(c.started, 0)}</span>`, "再度放量上涨"], ["待确认", fmt(c.watch, 0), "缩量到位且抗跌"], ["观察", fmt(c.observe, 0), ""]]) : empty() },
    { id: "candidates", title: "指数列表", keys: ["candidates"], render: (d) => rows(arr(d.candidates).slice(0, 10).map((c) => ({ title: `${text(c.name)} ${chip(c.band, c.band === "已启动" ? "up" : "warn")}`, note: `今日 ${delta(c.dayPct)} · 区间 ${delta(c.windowReturnPct)} · 回撤 ${isNum(c.drawdownPct) ? `${fmt(c.drawdownPct)}%` : DASH}`, value: fmt(c.score, 1) }))) }
  ] },
  get_events: { title: "事件看板", widgets: [
    { id: "overview", title: "事件进程", keys: ["events", "upcoming"], pick: (d) => ({ upcoming: d.upcoming, ...only("events", ["id", "title", "type", "theme", "index", "startDate", "endDate", "phase", "indexPerformance", "valuation", "newsHeat"])(d) }),
      render: (d) => arr(d.events).map((e) => `<article class="event ${({ 重大会议: "meeting", 技术突破: "tech", 产业链: "chain", 政策: "policy" })[e.type] || ""}"><div class="top"><div><h3><span class="kind">${text(e.type)}</span> ${text(e.title)}</h3><small>${[e.theme, e.index, [e.startDate, e.endDate].filter(Boolean).join(" ~ ")].filter(Boolean).map(esc).join(" · ")}</small></div>${chip(isNum(e.phase?.daysToStart) && e.phase.daysToStart > 0 ? `距开幕 ${e.phase.daysToStart} 天` : isNum(e.phase?.daysAfter) ? `已闭幕 ${e.phase.daysAfter} 天` : isNum(e.phase?.daysElapsed) ? `已运行 ${e.phase.daysElapsed} 天` : "")}</div>${track(e.phase?.label)}${kpis([["题材指数", delta(e.indexPerformance?.dayPct), `20日 ${delta(e.indexPerformance?.d20Pct)}`], ["PE 分位", isNum(e.valuation?.pePercentile) ? `${fmt(e.valuation.pePercentile, 0)}%` : DASH, text(e.valuation?.level)], ["阶段把握度", ratio(e.phase?.confidence), ""]])}</article>`).join("") || empty() },
    { id: "news", title: "要点", keys: ["events"], pick: only("events", ["id", "title", "newsHeat", "keyPoints"]), render: (d) => arr(d.events).filter((e) => arr(e.keyPoints).length).map((e) => `${heading(e.title)}<ul class="plain">${e.keyPoints.map((point) => `<li>${esc(point)}</li>`).join("")}</ul>`).join("") || empty() },
    { id: "watch", title: "跟踪信号", keys: ["events"], pick: only("events", ["id", "title", "watch"]), render: (d) => arr(d.events).filter((e) => arr(e.watch).length).map((e) => `${heading(e.title)}${table(`${e.title}的观察指标`, ["指标", "判断标准", "目前"], e.watch.map((w) => [text(w.name), text(w.metric), text(w.current)]))}`).join("") || empty() },
    { id: "chain", title: "产业链拆解", keys: ["events"], pick: only("events", ["id", "title", "chain"]), render: (d) => arr(d.events).filter((e) => arr(e.chain).length).map((e) => `${heading(e.title)}<dl class="rows">${e.chain.map((stage) => `<div class="row"><dt>${text(stage.stage)}</dt><dd>${arr(stage.variables).map((v) => `<span class="tag">${text(v.name)} <small>${text(v.status)}</small></span>`).join("")}</dd></div>`).join("")}</dl>`).join("") || empty() },
    { id: "stocks", title: "个股地图", keys: ["events"], pick: only("events", ["id", "title", "stocks"]), render: (d) => arr(d.events).filter((e) => arr(e.stocks).length).map((e) => `${heading(e.title)}${table(`${e.title}的相关个股`, ["代码", "角色", "#5 日", "#20 日", "#评分"], e.stocks.map((s) => [text(s.code), text(s.role), delta(s.d5Pct), delta(s.d20Pct), fmt(s.score, 0)]))}`).join("") || empty() }
  ] },
  get_macro_outlook: { title: "宏观看板", widgets: [
    { id: "verdict", title: "宏观流动性", keys: ["verdict"], render: ({ verdict: v }) => v ? verdictBar(v.score, "宏观健康分 / 100", v.title, v.action, v.level) : empty() },
    { id: "cycles", title: "周期判断", keys: ["cycles"], render: (d) => arr(d.cycles).length ? `<ul class="cycles">${d.cycles.map((c) => `<li><p class="hint">${text(c.name)}<small>${text(c.horizon)}</small></p><strong class="${({ ok: "t-ok", warn: "t-warn", danger: "t-danger" })[c.tone] || ""}">${text(c.stage)}</strong><small>${text(c.note)}</small>${arr(c.stages).length ? steps(c.stages) : ""}</li>`).join("")}</ul>` : empty() },
    { id: "indicators", title: "经济指标", keys: ["indicators"], render: (d) => arr(d.indicators).length ? `<ul class="indicators">${d.indicators.map((item) => `<li><span>${text(item.name)}</span><b class="${({ ok: "t-ok", warn: "t-warn", danger: "t-danger" })[item.tone] || ""}">${text(item.value)}${item.unit ? `<small>${esc(item.unit)}</small>` : ""}</b>${line(arr(item.trend), { width: 160, height: 36 })}<small>${text(item.note)}</small></li>`).join("")}</ul>` : empty() }
  ] },
  get_decision_board: { title: "决策看板", stack: true, widgets: [
    { id: "verdict", title: "综合结论", keys: ["verdict"], render: ({ verdict: v }) => v ? verdictBar(v.score, "综合分", v.title, "", v.level) : empty() },
    { id: "layers", title: "决策链条", keys: ["layers"], render: (d) => arr(d.layers).length ? `<ol class="layers">${d.layers.map((layer, i) => `<li><span class="no" aria-hidden="true">${i + 1}</span><div><p class="hint">${text(layer.name)} ${chip(levelText(layer.level), layer.level)}</p><b>${text(layer.verdict)}</b></div></li>`).join("")}</ol>` : empty() }
  ] },
  get_active_etf: { title: "主动ETF持仓", widgets: [
    ...[["buying", "近5日买入", "up", "买"], ["selling", "近5日卖出", "down", "卖"]].map(([key, title, cls, verb]) => ({ id: key, title, keys: [key], render: (d) => arr(d[key]).length ? `<ol class="focus">${arr(d[key]).map((s, i) => `<li><span class="hint" aria-hidden="true">${i + 1}</span><div><b>${text(s.name)}</b> <small>${text(s.code)}</small><p class="who"><span class="dots" aria-hidden="true">${arr(s.actions).map((act) => `<i class="d-${({ buy: "buy", sell: "sell", hold: "hold" })[act] || "none"}"></i>`).join("")}</span><b class="${cls}">${fmt(s.fundCount, 0)} 只在${verb}</b>${s.quantCount ? `<small>（另有量化 ${fmt(s.quantCount, 0)} 只）</small>` : ""}</p><small>累计 ${fmt(s.days, 0)} 天 · 最长连续 ${fmt(s.streak, 0)} 天</small><p class="hint">${s.building ? `${chip("疑似建仓")} ` : ""}${isNum(s.relPct) ? `相对大盘 ${delta(s.relPct, "%", 1)} · ` : ""}${text(s.industry)}</p></div><b class="size ${cls}">${text(s.change)}</b></li>`).join("")}</ol><ul class="legend plainkey dots">${[["buy", "在买"], ["sell", "在卖"], ["hold", "持有未动"], ["none", "未持有"]].map(([id, name]) => `<li><i class="d-${id}" aria-hidden="true"></i><span>${name}</span></li>`).join("")}</ul>` : empty() })),
    { id: "industries", title: "风格动向", keys: ["industryFlows"], render: (d) => table("不同风格基金的行业增减", ["风格", "在加", "在减"], arr(d.industryFlows).map((row) => [named(row.style, isNum(row.fundCount) ? `${row.fundCount} 只` : ""), arr(row.up).map(esc).join("、") || DASH, arr(row.down).map(esc).join("、") || DASH])) },
    { id: "tracking", title: "信号事后表现", keys: ["tracking"], render: (d) => { // 与看板一致：不到 5 次只记录，不算比例
      const cell = (stat, sell) => !stat || stat.samples < 5 ? `<span class="flat">记录中${stat?.samples ? `（${stat.samples}）` : ""}</span>` : `<b>${ratio(stat.hitRate)}</b><small>${sell ? "跑输" : "跑赢"} · 平均超额 ${stat.avgPct > 0 ? "+" : ""}${fmt(stat.avgPct, 1)}%</small>`;
      return `${table("信号发出后的表现", ["信号", "#已记录", "5 日后", "20 日后"], arr(d.tracking).map((row) => [text(row.signal), fmt(row.logged, 0), cell(row.t5, /卖出/.test(row.signal)), cell(row.t20, /卖出/.test(row.signal))]))}<p class="hint">多只基金卖出看的是之后有没有跑输大盘。不到 5 次时只记录，先不算比例。</p>`; } }
  ] },
  analyze_stock: { title: "个股分析", widgets: [
    { id: "verdict", title: "结论", keys: ["score", "opportunityScore", "phase", "headline", "summary", "shortText", "shortGrade", "swingText", "swingGrade", "finalDecision"], render: (d) => `${para(d.headline)}${kpis([["综合评分", fmt(d.opportunityScore ?? d.score, 0)], ["胜率", text(d.finalDecision?.winLevel)], ["赔率", text(d.finalDecision?.oddsLevel)], ["阶段", text(d.phase)]])}${notes([{ title: "短线", tag: d.shortGrade, detail: d.shortText }, { title: "波段（2–8 周）", tag: d.swingGrade, detail: d.swingText }].filter((item) => item.detail))}` },
    { id: "levels", title: "关键价位", keys: ["levels", "buyValue"], render: (d) => `${table("关键价位", ["价位", "#价格", "来源"], arr(d.levels).map(([label, value, , source]) => [text(label), text(value), text(source)]))}${d.buyValue ? kpis([["上方空间", delta(d.buyValue.upsidePct)], ["下方风险", isNum(d.buyValue.downsidePct) ? `<span class="down">-${fmt(Math.abs(d.buyValue.downsidePct))}%</span>` : DASH], ["风险收益比", isNum(d.buyValue.rr) ? `${fmt(d.buyValue.rr)}×` : DASH]]) : ""}` },
    { id: "scenarios", title: "情景", keys: ["scenarios"], render: (d) => notes(arr(d.scenarios).map(([, title, detail], i) => ({ tone: ["ok", "warn", "danger"][i], title, detail }))) },
    { id: "dims", title: "评分", keys: ["dims", "history", "surge", "indicators"], render: (d) => meters(arr(d.dims).map(([label, value, max]) => [label, value, max, `${fmt(value, 1)} / ${fmt(max, 0)}`])) }
  ] },
  get_watchlist: { title: "我的关注", widgets: [
    { id: "stocks", title: "关注股票", keys: ["stocks", "limit"], render: (d) => arr(d.stocks).length ? table("关注股票", ["股票", "#收盘价", "#涨跌幅", "行情日期"], arr(d.stocks).map((s) => [named(s.name, s.code), fmt(s.close), delta(s.changePct), text(s.day)])) : empty("关注列表是空的") }
  ] },
  get_watchlist_forecast: { title: "关注股每日预测", widgets: [
    { id: "days", title: "每日预测", keys: ["days"], render: (d) => table("每日看涨与看跌挑选", ["交易日", "看涨", "结果", "看跌", "结果"], arr(d.days).map((day) => [`${text(day.day)}${day.provisional ? "<small>暂定</small>" : ""}`, bet(day.up), betResult(day.up), bet(day.down), betResult(day.down)])) }
  ] }
};

/** 只允许连到自己的网站。 */
export const safeUrl = (url) => /^https:\/\/(?:www\.|exp\.)?lfjmwl\.com(?:[/?#]|$)/.test(String(url || "")) ? String(url) : null;
export const link = (url, label) => safeUrl(url) ? `<a href="${esc(safeUrl(url))}" target="_blank" rel="noopener">${esc(label)}</a>` : esc(label);

const present = (value) => Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined;

/** 这份数据可以显示的小组件：指定了 widget 就只有那一个，否则是有数据的全部。 */
export function visibleWidgets(tool, data) {
  const widgets = CARDS[tool]?.widgets || [];
  const chosen = widgets.find((widget) => widget.id === data?.widget);
  if (chosen) return [chosen];
  const ready = widgets.filter((widget) => widget.keys.some((key) => present(data?.[key])));
  return ready.length ? ready : widgets.slice(0, 1);
}

/** 只保留某个小组件需要的数据；不属于任何小组件的字段（日期、来源等）一律保留。 */
export function pickWidget(tool, data, id) {
  const widgets = CARDS[tool]?.widgets || [], widget = widgets.find((item) => item.id === id);
  if (!widget) return data;
  const claimed = new Set(widgets.flatMap((item) => item.keys));
  const kept = Object.fromEntries(Object.entries(data).filter(([key]) => !claimed.has(key) || widget.keys.includes(key)));
  if (tool === "get_gold_outlook" && id === "forecast") kept.price = { gold: data.price?.gold ?? null }; // 区间图要标出现价
  return { ...kept, ...(widget.pick ? widget.pick(data) : {}), widget: id };
}

export const NOTICE = "仅用于研究与情绪观察，不构成投资建议。";
export const LOGO = `<svg class="logo" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="12" fill="#E6252B"/><g fill="none" stroke="#fff" stroke-width="10"><path d="M18,9 V50 H28"/><path d="M29,14 H41 A6,6 0 0 1 47,20 V35 A15,15 0 0 1 32,50"/></g></svg>`;

/** 整张卡片的内容。prefix 有值时是看板页面里的一块：标题降一级（只放一个小组件时以小组件为标题）、id 加前缀，品牌标志与免责说明由页面统一显示。 */
export function renderCard(tool, data, { prefix = "" } = {}) {
  const card = CARDS[tool];
  if (!card) return empty("这个工具没有卡片");
  const widgets = visibleWidgets(tool, data), single = widgets.length === 1;
  const day = data.tradingDate || data.tradeDate || data.tradingDay || data.month, at = clock(data.asOf || data.analyzedAt);
  const state = data.snapshotType === "close" ? "收盘" : data.snapshotType === "intraday" || data.live === true || data.intradaySnapshot === true ? "盘中" : "";
  const alone = prefix && single && card.widgets.length > 1 && widgets[0].title !== card.title;
  const title = alone ? widgets[0].title : tool === "analyze_stock" && data.name ? `${data.name} · ${card.title}` : card.title;
  const quote = tool === "analyze_stock" && isNum(data.price) ? `<p class="quote"><b>${fmt(data.price)}</b> ${delta(data.pct)} <small>${text(data.code)}</small></p>` : "";
  const body = (widget) => widget.render(data) || empty();
  const content = single ? `<section>${!prefix && card.widgets.length > 1 && widgets[0].title !== card.title ? `<h2>${esc(widgets[0].title)}</h2>` : ""}${body(widgets[0])}</section>`
    : card.stack ? widgets.map((widget) => `<section><h2>${esc(widget.title)}</h2>${body(widget)}</section>`).join("")
    : `<div class="tabs" role="tablist" aria-label="${esc(card.title)}小组件">${widgets.map((widget, i) => `<button type="button" role="tab" id="${prefix}tab-${widget.id}" aria-controls="${prefix}panel-${widget.id}" aria-selected="${i === 0}" tabindex="${i ? -1 : 0}">${esc(widget.title)}</button>`).join("")}</div>${
      widgets.map((widget, i) => `<section role="tabpanel" id="${prefix}panel-${widget.id}" aria-labelledby="${prefix}tab-${widget.id}" tabindex="0"${i ? " hidden" : ""}>${body(widget)}</section>`).join("")}`;
  const stamp = at ? `${state ? `${state === "收盘" ? "已收盘" : state} · ` : "更新 "}${at.slice(5)}` : state;
  const inner = prefix ? content.replace(/<h([23])/g, (tag, level) => content.includes("<h2") ? `${tag} aria-level="${Number(level) + 1}"` : tag) : content;
  return `<header><div class="bar">${prefix ? `<h2 id="${prefix}title">${esc(title)}</h2>` : `${LOGO}<h1 id="card-title">${esc(title)}</h1>`}${stamp ? `<span class="chip stamp">${esc(stamp)}</span>` : ""}</div>${alone || day || card.note ? `<p class="hint">${[alone && esc(tool === "analyze_stock" && data.name ? `${data.name} · ${card.title}` : card.title), day && `${esc(day)}（北京时间）`, card.note && esc(card.note)].filter(Boolean).join(" · ")}</p>` : ""}${quote}${data.dataPending ? `<p class="pending">${esc(data.dataPending)}</p>` : ""}</header>${inner}<footer>${data.sourceUrl ? link(data.sourceUrl, "在 Market Emotion 查看") : ""}${prefix ? "" : `<span>${NOTICE}</span>`}</footer>`;
}
