// 主动ETF持仓看板（2026-12-14 先上 Exp）：解析深交所每日申购赎回清单，算出各基金与合计的调仓。
// 清单只有股数、没有权重，所以只比「每份基金持有多少股」的变化，不算权重。
// 来源：深交所静态文件 reportdocs.static.szse.cn/files/text/etf/ETF{代码}{yyyymmdd}.txt（GBK 纯文本）。
// 跨市场 ETF 的深交所清单列出全部成份（含沪市股票）。沪市上市的主动 ETF 暂无稳定来源，未纳入。

export const CASH_CODE = "159900"; // 申赎现金占位，不是股票
const PER = 1_000_000; // 统一换算成「每 100 万份基金」持有的股数，避开最小申赎单位调整
const MIN_PCT = 0.02; // 变动小于 2% 视为没动（清单按 100 股取整）
const MIN_SHARES = 100;

const num = (text) => Number(String(text || "").replace(/,/g, ""));

export function marketOf(code) {
  if (/^(60|68|69|90)/.test(code)) return "SH";
  if (/^(00|30|20)/.test(code)) return "SZ";
  if (/^(8|4|92)/.test(code)) return "BJ";
  return "";
}

/** 解析一份清单文本。返回 null 表示不是有效清单。 */
export function parsePcf(text) {
  const field = (label) => (String(text).match(new RegExp(`${label}：\\s*([^\\s]+)`)) || [])[1] || "";
  const code = field("基金代码");
  const name = field("基金名称");
  if (!/^\d{6}$/.test(code) || !name) return null;
  const unit = num(field("最小申购、赎回单位").replace(/份$/, ""));
  const total = num((field("全部申购赎回组合证券只数").match(/^\d+/) || [])[0]);
  const date = ((String(text).match(/\(\s*(\d{4})-(\d{2})-(\d{2})\s*\)/) || []).slice(1).join(""));
  const body = String(text).split(/组合信息内容/)[1] || "";
  const rows = {};
  const names = {};
  const mustCash = [];
  for (const line of body.split(/\r?\n/)) {
    const m = line.match(/^\s*(\d{6})\s+(.+?)\s{2,}([\d,]+)\s+(\S+)/);
    if (!m || m[1] === CASH_CODE) continue;
    const market = marketOf(m[1]);
    if (!market) continue;
    const key = `${m[1]}.${market}`;
    rows[key] = num(m[3]);
    names[key] = m[2].replace(/\s+/g, "");
    if (m[4] === "必须") mustCash.push(key);
  }
  const count = Object.keys(rows).length;
  return {
    code, name, date, unit,
    company: field("基金管理公司名称"),
    activeName: /主动/.test(name),
    rows, names, mustCash,
    // 只数核对：全部只数含现金占位那一行
    complete: Boolean(unit > 0 && count > 0 && (!total || total === count || total === count + 1))
  };
}

const norm = (shares, unit) => (unit > 0 ? (shares * PER) / unit : shares);

/** 一只基金在两天之间的变化：new 新进、exit 清仓、add 加仓、cut 减仓。 */
export function diffHoldings(from, to) {
  const out = [];
  const codes = new Set([...Object.keys(from.rows), ...Object.keys(to.rows)]);
  for (const code of codes) {
    const a = from.rows[code] || 0;
    const b = to.rows[code] || 0;
    if (!a && b) out.push({ code, kind: "new" });
    else if (a && !b) out.push({ code, kind: "exit" });
    else if (a && b) {
      const na = norm(a, from.unit);
      const nb = norm(b, to.unit);
      const pct = nb / na - 1;
      const rawDelta = Math.abs(nb - na) * (to.unit || PER) / PER;
      if (Math.abs(pct) >= MIN_PCT && rawDelta >= MIN_SHARES - 0.5) out.push({ code, kind: pct > 0 ? "add" : "cut", pct: Number(pct.toFixed(4)) });
    }
  }
  return out;
}

// 送转、拆股会让所有持有的基金按同一比例「加仓」：两只以上基金比例一致时当作股本变动剔除。
function dropCorporateActions(perFund) {
  const byStock = new Map();
  for (const [fund, changes] of Object.entries(perFund)) {
    for (const c of changes) if (c.kind === "add" || c.kind === "cut") {
      if (!byStock.has(c.code)) byStock.set(c.code, []);
      byStock.get(c.code).push({ fund, pct: c.pct });
    }
  }
  const drop = new Set();
  for (const [code, list] of byStock) {
    if (list.length < 2 || Math.abs(list[0].pct) < 0.09) continue;
    if (list.every((item) => Math.abs(item.pct - list[0].pct) <= 0.005)) drop.add(code);
  }
  if (!drop.size) return perFund;
  return Object.fromEntries(Object.entries(perFund).map(([fund, changes]) => [fund, changes.filter((c) => !drop.has(c.code))]));
}

const PERIODS = [
  { key: "d1", label: "今日", back: 1 },
  { key: "d5", label: "近5日", back: 5 },
  { key: "all", label: "上市以来", back: Infinity }
];

/**
 * history: { funds: {code: {name, company}}, days: {yyyymmdd: {fund: {unit, rows}}}, names: {stock: name} }
 * 返回页面用的快照：基金概况、三个区间的各基金调仓与合计、最新持仓（个股反查）。
 */
export function buildActiveEtf({ history, generatedAt, failures = [] }) {
  const dates = Object.keys(history.days || {}).sort();
  const latest = dates.at(-1);
  if (!latest) return null;
  const funds = Object.entries(history.funds || {})
    .filter(([code]) => history.days[latest]?.[code])
    .map(([code, info]) => ({ code, name: info.name, company: info.company, listedFrom: dates.find((d) => history.days[d]?.[code]) }))
    .sort((a, b) => a.code.localeCompare(b.code));
  const names = history.names || {};

  const periods = PERIODS.map((period) => {
    const perFund = {};
    let fromDate = null;
    for (const fund of funds) {
      const own = dates.filter((d) => history.days[d]?.[fund.code]);
      const idx = own.length - 1;
      const start = own[Math.max(0, idx - (Number.isFinite(period.back) ? period.back : idx))];
      if (!start || start === latest) { perFund[fund.code] = []; continue; }
      fromDate = fromDate && fromDate < start ? fromDate : start;
      perFund[fund.code] = diffHoldings(history.days[start][fund.code], history.days[latest][fund.code]);
    }
    const clean = dropCorporateActions(perFund);
    // 合计：每只股票有几只基金加、减
    const agg = new Map();
    for (const [fund, changes] of Object.entries(clean)) {
      for (const c of changes) {
        if (!agg.has(c.code)) agg.set(c.code, { code: c.code, name: names[c.code] || c.code, up: [], down: [] });
        const row = agg.get(c.code);
        (c.kind === "new" || c.kind === "add" ? row.up : row.down).push({ fund, kind: c.kind, pct: c.pct ?? null });
      }
    }
    const rows = [...agg.values()];
    const avg = (list) => list.reduce((s, item) => s + (item.pct ?? (item.kind === "new" ? 1 : -1)), 0) / (list.length || 1);
    const buying = rows.filter((r) => r.up.length > r.down.length)
      .sort((a, b) => (b.up.length - b.down.length) - (a.up.length - a.down.length) || avg(b.up) - avg(a.up)).slice(0, 10);
    const selling = rows.filter((r) => r.down.length > r.up.length)
      .sort((a, b) => (b.down.length - b.up.length) - (a.down.length - a.up.length) || avg(a.down) - avg(b.down)).slice(0, 10);
    const byFund = funds.map((fund) => {
      const list = (clean[fund.code] || []).map((c) => ({ ...c, name: names[c.code] || c.code }));
      const count = (kind) => list.filter((c) => c.kind === kind).length;
      return { code: fund.code, counts: { new: count("new"), exit: count("exit"), add: count("add"), cut: count("cut") }, changes: list };
    });
    return { key: period.key, label: period.label, from: fromDate, to: latest, buying, selling, funds: byFund, active: byFund.filter((f) => f.changes.length).length };
  });

  // 最新持仓：每只股票被几只基金持有
  const holders = new Map();
  for (const fund of funds) {
    for (const code of Object.keys(history.days[latest][fund.code].rows)) {
      if (!holders.has(code)) holders.set(code, { code, name: names[code] || code, funds: [] });
      holders.get(code).funds.push(fund.code);
    }
  }
  const holdings = [...holders.values()].sort((a, b) => b.funds.length - a.funds.length || a.code.localeCompare(b.code));
  for (const fund of funds) fund.count = Object.keys(history.days[latest][fund.code].rows).length;

  return {
    meta: { generatedAt, latest, dates: dates.length, first: dates[0], failures, coverage: `深市 ${funds.length} 只` },
    funds,
    periods,
    holdings
  };
}

/** 市场页卡片 */
export function summarizeActiveEtf(data) {
  const d1 = data.periods.find((p) => p.key === "d1");
  const d5 = data.periods.find((p) => p.key === "d5");
  return {
    meta: data.meta,
    fundCount: data.funds.length,
    todayActive: d1?.active ?? 0,
    common: data.holdings.filter((h) => h.funds.length >= Math.max(2, Math.ceil(data.funds.length / 2))).length,
    buying: (d5?.buying || []).slice(0, 3).map((r) => ({ code: r.code, name: r.name, funds: r.up.length })),
    selling: (d5?.selling || []).slice(0, 3).map((r) => ({ code: r.code, name: r.name, funds: r.down.length }))
  };
}
