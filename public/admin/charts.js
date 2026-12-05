// 管理后台的小图表（纯 SVG，无第三方库）：折线、柱状、桑基图。
// 单一序列用墨色（--ink），强调用 --heat；悬停用 SVG <title> 显示数值，另有表格视图可读数字。
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Number(n || 0).toLocaleString("zh-CN");
const niceMax = (v) => { if (v <= 5) return 5; const p = 10 ** Math.floor(Math.log10(v)); const m = v / p; return (m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };
const shortDay = (d) => String(d).slice(5).replace("-", "/");

/** points: [{label, value, tip?}]；kind: "line" | "bar"。高 160，宽随容器。 */
export function miniChart(points, { kind = "line", height = 160, unit = "", emptyText = "暂无数据" } = {}) {
  if (!points.length) return `<p class="admin-empty">${esc(emptyText)}</p>`;
  const W = 640, H = height, L = 36, R = 8, T = 10, B = 22;
  const max = niceMax(Math.max(...points.map((p) => Number(p.value) || 0), 1));
  const step = (W - L - R) / Math.max(points.length - (kind === "line" ? 1 : 0), 1);
  const y = (v) => T + (H - T - B) * (1 - (Number(v) || 0) / max);
  const grid = [0, 0.5, 1].map((f) => { const v = max * f; return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="ch-grid"/><text x="${L - 6}" y="${y(v) + 4}" class="ch-axis" text-anchor="end">${fmt(v)}</text>`; }).join("");
  const every = Math.ceil(points.length / 6);
  const labels = points.map((p, i) => (i % every === 0 || i === points.length - 1)
    ? `<text x="${kind === "line" ? L + i * step : L + i * step + step / 2}" y="${H - 6}" class="ch-axis" text-anchor="middle">${esc(p.label)}</text>` : "").join("");
  let marks = "";
  if (kind === "line") {
    const d = points.map((p, i) => `${i ? "L" : "M"}${(L + i * step).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
    marks = `<path d="${d}" class="ch-line"/>` + points.map((p, i) =>
      `<g class="ch-hit"><rect x="${(L + i * step - step / 2).toFixed(1)}" y="${T}" width="${Math.max(step, 6).toFixed(1)}" height="${H - T - B}" fill="transparent"/><circle cx="${(L + i * step).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="4" class="ch-dot"/><title>${esc(p.tip || `${p.label}：${fmt(p.value)}${unit}`)}</title></g>`).join("");
  } else {
    const bw = Math.max(Math.min(step - 2, 18), 2);
    marks = points.map((p, i) => {
      const x = L + i * step + (step - bw) / 2, top = y(p.value), h = Math.max(H - B - top, Number(p.value) > 0 ? 1 : 0);
      return `<g class="ch-hit"><rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="2" class="ch-bar${p.accent ? " accent" : ""}"/><title>${esc(p.tip || `${p.label}：${fmt(p.value)}${unit}`)}</title></g>`;
    }).join("");
  }
  return `<svg class="mini-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img">${grid}${marks}${labels}</svg>`;
}

/** 迷你趋势线（表格里用）：30 个数字。 */
export function sparkline(values = []) {
  if (!values.length) return "";
  const W = 90, H = 22, max = Math.max(...values, 1);
  const d = values.map((v, i) => `${i ? "L" : "M"}${(i * W / (values.length - 1 || 1)).toFixed(1)},${(H - 2 - (H - 4) * v / max).toFixed(1)}`).join("");
  return `<svg class="sparkline" viewBox="0 0 ${W} ${H}" aria-hidden="true"><path d="${d}"/></svg>`;
}

/**
 * 桑基图：nodes [{step, feature, value}]、links [{step, source, target, value}]（target 可为 '_exit'）。
 * 每一步只画前 maxPerStep 个页面，其余并为「其他」；离开画成灰色终点。
 */
export function sankey({ nodes = [], links = [], steps = 4 }, labelOf = (k) => k, { maxPerStep = 7 } = {}) {
  if (!nodes.length) return `<p class="admin-empty">这段时间还没有足够的浏览记录</p>`;
  const keep = new Map();
  for (let s = 1; s <= steps; s++) {
    const top = nodes.filter((n) => n.step === s).sort((a, b) => b.value - a.value).slice(0, maxPerStep).map((n) => n.feature);
    keep.set(s, new Set(top));
  }
  const key = (s, f) => (f === "_exit" ? `${s}:_exit` : `${s}:${keep.get(s)?.has(f) ? f : "_other"}`);
  const colValues = new Map();
  const add = (k, v) => colValues.set(k, (colValues.get(k) || 0) + v);
  for (const n of nodes) if (n.step <= steps) add(key(n.step, n.feature), n.value);
  const merged = new Map();
  for (const l of links) {
    const a = key(l.step, l.source), b = l.target === "_exit" ? `${l.step + 1}:_exit` : key(l.step + 1, l.target);
    merged.set(`${a}|${b}`, (merged.get(`${a}|${b}`) || 0) + l.value);
  }
  for (const [k, v] of merged) if (k.split("|")[1].endsWith(":_exit")) add(k.split("|")[1], v);
  const W = 900, H = 420, colW = 12, gap = 6, padT = 24;
  const columns = [];
  for (let s = 1; s <= steps; s++) columns.push([...colValues.entries()].filter(([k]) => Number(k.split(":")[0]) === s)
    .sort((a, b) => (a[0].endsWith("_exit") - b[0].endsWith("_exit")) || (a[0].endsWith("_other") - b[0].endsWith("_other")) || b[1] - a[1]));
  const total = Math.max(...columns.map((c) => c.reduce((t, [, v]) => t + v, 0)), 1);
  const scale = (H - padT - 10 - gap * (maxPerStep + 1)) / total;
  const pos = new Map();
  const xOf = (s) => 20 + (s - 1) * ((W - 180) / Math.max(steps - 1, 1));
  columns.forEach((col, i) => {
    let yy = padT;
    for (const [k, v] of col) { const h = Math.max(v * scale, 2); pos.set(k, { x: xOf(i + 1), y: yy, h, out: 0, in: 0, v }); yy += h + gap; }
  });
  const name = (k) => { const f = k.split(":")[1]; return f === "_exit" ? "离开" : f === "_other" ? "其他" : labelOf(f); };
  let paths = "";
  for (const [k, v] of [...merged.entries()].sort((a, b) => b[1] - a[1])) {
    const [a, b] = k.split("|"); const pa = pos.get(a), pb = pos.get(b);
    if (!pa || !pb) continue;
    const w = Math.max(v * scale, 1);
    const y1 = pa.y + pa.out + w / 2, y2 = pb.y + pb.in + w / 2; pa.out += w; pb.in += w;
    const x1 = pa.x + colW, x2 = pb.x, mx = (x1 + x2) / 2;
    paths += `<path d="M${x1},${y1.toFixed(1)}C${mx},${y1.toFixed(1)} ${mx},${y2.toFixed(1)} ${x2},${y2.toFixed(1)}" class="sk-link${b.endsWith("_exit") ? " exit" : ""}" stroke-width="${w.toFixed(1)}"><title>${esc(`第 ${a.split(":")[0]} 步 ${name(a)} → ${name(b)}：${fmt(v)} 次`)}</title></path>`;
  }
  let rects = "";
  for (const [k, p] of pos) {
    const exit = k.endsWith("_exit");
    rects += `<g><rect x="${p.x}" y="${p.y.toFixed(1)}" width="${colW}" height="${p.h.toFixed(1)}" class="sk-node${exit ? " exit" : ""}"/><title>${esc(`${name(k)}：${fmt(p.v)} 次`)}</title>`
      + `<text x="${p.x + colW + 5}" y="${(p.y + Math.min(p.h / 2, 12) + 4).toFixed(1)}" class="sk-label">${esc(name(k))} <tspan class="sk-num">${fmt(p.v)}</tspan></text></g>`;
  }
  const heads = columns.map((_, i) => `<text x="${xOf(i + 1)}" y="14" class="ch-axis">第 ${i + 1} 步</text>`).join("");
  return `<div class="sankey-wrap"><svg class="sankey" viewBox="0 0 ${W} ${H}" role="img" aria-label="用户路径桑基图">${heads}${paths}${rects}</svg></div>`;
}

export { shortDay, fmt, esc };
