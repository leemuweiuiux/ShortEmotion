// A股投资决策看板：移植自 lfjDashboard「A股投资决策看板_20261215/assets/common.js」的组件库（只拼字符串，不碰 DOM）。
// 在数据任务里执行各页面脚本（scripts/decision/pages/*.js），产出页面 HTML；浏览器只拿结果，判断门槛不下发。
// 与原版的差异：不画顶栏与刷新按钮（站点自带导航，数据定时更新）；页脚不写数据来源；页面间链接改为站内路由。

export const ROUTES = {
  "index.html": "/decision",
  "看板01_宏观流动性.html": "/macro",
  "看板02_市场温度.html": "/decision/temperature",
  "看板03_资金流向.html": "/decision/funds",
  "看板04_板块轮动.html": "/decision/rotation",
  "看板07_期权波动率.html": "/decision/options",
  "看板08_风险预警.html": "/decision/risk"
};

export function linkRoutes(html) {
  return html.replace(/href="([^"]+\.html)"/g, (all, file) => (ROUTES[file] ? `href="${ROUTES[file]}"` : all));
}

export function createKit(db) {
  let resolveHtml;
  const done = new Promise((resolve) => { resolveHtml = resolve; });
  const B = {
    summary: null,
    /** 总仓位以总览为准；分页自己只给偏多／中性／偏空。 */
    position: db.position?.range || "见总览",
    signal(level) { return { ok: "偏多", warn: "中性", danger: "偏空" }[level] || "中性"; },
    done,
    async load() { return db; },
    fmtPct(v, sign = true) { if (v === null || v === undefined || Number.isNaN(v)) return "—"; return (sign && v > 0 ? "+" : "") + Number(v).toFixed(2) + "%"; },
    fmtNum(v, d = 2) { if (v === null || v === undefined || Number.isNaN(v)) return "—"; return Number(v).toFixed(d); },
    fmtAmt(v) { if (v === null || v === undefined) return "—"; const a = Math.abs(v); if (a >= 1e12) return (v / 1e12).toFixed(2) + "万亿"; if (a >= 1e8) return (v / 1e8).toFixed(1) + "亿"; if (a >= 1e4) return (v / 1e4).toFixed(1) + "万"; return v.toFixed(0); },
    fmtCap(v) { if (v === null || v === undefined) return "—"; return (v / 1e8).toFixed(0) + "亿"; },
    cls(v) { return v === null || v === undefined ? "flat" : v > 0 ? "up" : v < 0 ? "down" : "flat"; },
    esc(s) { return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); },
    topbar() { return ""; },
    refreshBtn() {},
    pagehead(no, title, question) {
      return `<div class="pagehead"><h1><span class="no">${no}</span>${title}</h1><div class="q">这个看板回答：<b>${question}</b></div></div>`;
    },
    verdict(level, concl, action, score, scoreUnit) {
      const lv = { ok: "v-ok", warn: "v-warn", danger: "v-danger", info: "v-info" }[level] || "v-info";
      const scoreHtml = score !== undefined ? `<div class="score"><div class="n">${score}</div><div class="u">${scoreUnit || ""}</div></div>` : "";
      return `<div class="verdict ${lv}"><div class="light"></div><div class="body"><div class="lab">决策结论</div><div class="concl">${concl}</div><div class="act">${action}</div></div>${scoreHtml}</div>`;
    },
    card(k, v, sub, sparkSvg) {
      return `<div class="card"><div class="k">${k}</div><div class="v">${v}</div>${sub ? `<div class="sub">${sub}</div>` : ""}${sparkSvg || ""}</div>`;
    },
    module(idx, title, badge, badgeType, bodyHtml) {
      const b = badge ? `<span class="badge ${badgeType || "mid"}">${badge}</span>` : "";
      return `<div class="module"><div class="hd"><span class="idx">${idx}</span><span class="t">${title}</span>${b}</div><div class="bd">${bodyHtml}</div></div>`;
    },
    // 「怎么看」默认收起（2026-12-17，照 1216 版折叠，用站上 ds-help 样式）
    howto(text) { return `<details class="howto ds-help"><summary>怎么看</summary><div class="howto-bd">${text}</div></details>`; },
    validityTable(headers, rows) {
      const th = headers.map((h) => `<th>${h}</th>`).join("");
      const trs = rows.map((r) => `<tr>${r.map((c, i) => {
        if (typeof c === "object" && c !== null) return `<td class="${c.cls || ""}">${c.v}</td>`;
        return `<td class="${i === 0 ? "sig" : ""}">${c}</td>`;
      }).join("")}</tr>`).join("");
      return `<div class="table-wrap"><table class="validity"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table></div>`;
    },
    sparkline(data, color, w = 120, h = 40) {
      if (!data || data.length < 2) return "";
      const vs = data.map((p) => p.c);
      const mn = Math.min(...vs), mx = Math.max(...vs), rng = mx - mn || 1;
      const pts = vs.map((v, i) => `${(i / (vs.length - 1) * w).toFixed(1)},${(h - (v - mn) / rng * h).toFixed(1)}`).join(" ");
      const c = color || (vs[vs.length - 1] >= vs[0] ? "var(--up)" : "var(--down)");
      return `<svg class="sparkline" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${c}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`;
    },
    lineChart(series, opts = {}) {
      const w = opts.w || 560, h = opts.h || 180, pad = 32;
      if (!series || series.length < 2) return '<div class="empty">数据不足</div>';
      const vs = series.map((p) => p.value);
      const mn = Math.min(...vs), mx = Math.max(...vs);
      const rng = mx - mn || 1;
      const px = (i) => pad + i / (series.length - 1) * (w - pad - 8);
      const py = (v) => h - pad - (v - mn) / rng * (h - pad - 12);
      const pts = series.map((p, i) => `${px(i)},${py(p.value)}`).join(" ");
      const color = opts.color || "var(--ink)";
      const yTicks = [0, 0.5, 1].map((t) => { const v = mn + rng * t; return `<text x="4" y="${(py(v) + 3).toFixed(1)}" fill="var(--subtle)" font-size="11">${v.toFixed(1)}</text>`; }).join("");
      const x0 = String(series[0].date).slice(0, 7), x1 = String(series[series.length - 1].date).slice(0, 7);
      return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.5"/>${yTicks}<text x="${pad}" y="${h - 6}" fill="var(--subtle)" font-size="11">${x0}</text><text x="${w - 8}" y="${h - 6}" text-anchor="end" fill="var(--subtle)" font-size="11">${x1}</text></svg>`;
    },
    hbar(label, value, max, color, showVal) {
      const w = Math.min(100, Math.abs(value) / max * 100);
      const c = color || (value >= 0 ? "var(--up)" : "var(--down)");
      return `<div class="hbar"><div class="hb-l">${label}</div><div class="bar"><i style="width:${w}%;background:${c}"></i></div><div class="hb-v ${this.cls(value)}">${showVal || this.fmtPct(value)}</div></div>`;
    },
    footer(extra) {
      const text = String(extra || "本看板基于历史数据实算有效性统计，仅作研究参考，不构成投资建议。历史规律不代表未来表现。").replace(/Wind\s*/g, "");
      return `<div class="dc-foot">${text}</div>`;
    },
    mount(active, html) { resolveHtml(linkRoutes(html)); },
    $() { return { insertAdjacentHTML: (pos, html) => resolveHtml(linkRoutes(html)) }; },
    $$() { return []; }
  };
  return B;
}

/** 执行一个页面脚本，返回 { html, summary }。 */
export async function renderPage(render, db) {
  const B = createKit(db);
  const document = { title: "", body: { insertAdjacentHTML() {}, appendChild() {} }, createElement: () => ({ style: {} }) };
  const window = { DB: db };
  await render(B, document, window);
  const html = await Promise.race([B.done, new Promise((_, reject) => setTimeout(() => reject(new Error("页面没有输出")), 5000))]);
  return { html, summary: B.summary };
}
