// 金价看板详情页 /gold（2026-11-30 先上 Exp）：读 /api/gold（每日早上生成的快照，不调用 Wind）。
// 概览（COMEX / Au9999 / 沪金、4 周涨跌概率、信号）、走势与预测、本期预测对照、内外价差、驱动因子。
import { goLogin } from "/shared/nav-account.js?v=4";
import { renderAsof } from "/shared/local-time.js?v=2";

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
const ok = (value) => value != null && value !== "" && Number.isFinite(Number(value));
const fmt = (value, digits = 1) => (ok(value) ? Number(value).toLocaleString("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "—");
const signed = (value, digits = 2, unit = "%") => (ok(value) ? `${value > 0 ? "+" : ""}${Number(value).toFixed(digits)}${unit}` : "—");
const tone = (value) => (Number(value) > 0 ? "up-text" : Number(value) < 0 ? "down-text" : "");
const pct = (value) => (ok(value) ? `${Math.round(value * 100)}%` : "—");
const md = (day) => String(day || "").slice(5).replace("-", "/");
const GOLD = "#d9a32b";

function palette() {
  const style = getComputedStyle(document.documentElement);
  const read = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  return { up: read("--price-up", "#e5483f"), down: read("--price-down", "#2e9e5b"), muted: read("--muted", "#8a93a3"), border: read("--border", "#d9dde3"), ink: read("--ink", "#1c2430") };
}

// 折线图：lines = [{ values, color, dash }]，band = { low, high }（与 values 等长，可含 null），labels 为横轴首尾
function lineChart({ lines, band, labels = [], height = 200, zero = false, digits = 0, unit = "" }) {
  const c = palette();
  const W = 640;
  const H = height;
  const pad = { l: 4, r: 52, t: 10, b: 22 };
  const all = [...lines.flatMap((line) => line.values), ...(band ? [...band.low, ...band.high] : []), ...(zero ? [0] : [])].filter(ok).map(Number);
  if (!all.length) return '<div class="empty">暂无数据</div>';
  let min = Math.min(...all);
  let max = Math.max(...all);
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  min -= span * 0.06; max += span * 0.06;
  const n = Math.max(...lines.map((line) => line.values.length), band ? band.low.length : 0);
  const x = (i) => pad.l + (n <= 1 ? 0 : (i / (n - 1)) * (W - pad.l - pad.r));
  const y = (v) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);
  const path = (values) => {
    let d = "";
    let pen = false;
    values.forEach((v, i) => {
      if (!ok(v)) { pen = false; return; }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img">`;
  for (const v of [min + (max - min) * 0.1, (min + max) / 2, max - (max - min) * 0.1]) {
    svg += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="${c.border}" stroke-width="1"/>`;
    svg += `<text x="${W - pad.r + 6}" y="${y(v) + 4}" font-size="11" fill="${c.muted}">${esc(fmt(v, digits))}${unit}</text>`;
  }
  if (zero && min < 0 && max > 0) svg += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(0)}" y2="${y(0)}" stroke="${c.muted}" stroke-width="1"/>`;
  if (band) {
    const idx = band.low.map((v, i) => (ok(v) && ok(band.high[i]) ? i : null)).filter((i) => i != null);
    if (idx.length > 1) {
      const top = idx.map((i) => `${x(i).toFixed(1)},${y(band.high[i]).toFixed(1)}`);
      const bottom = idx.slice().reverse().map((i) => `${x(i).toFixed(1)},${y(band.low[i]).toFixed(1)}`);
      svg += `<polygon points="${[...top, ...bottom].join(" ")}" fill="${GOLD}" fill-opacity="0.22"/>`;
    }
  }
  for (const line of lines) {
    const color = line.color === "ink" ? c.ink : line.color === "muted" ? c.muted : line.color;
    svg += `<path d="${path(line.values)}" fill="none" stroke="${color}" stroke-width="${line.width || 1.8}" ${line.dash ? 'stroke-dasharray="5 4"' : ""} stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  if (labels.length) {
    svg += `<text x="${pad.l}" y="${H - 4}" font-size="11" fill="${c.muted}">${esc(labels[0])}</text>`;
    svg += `<text x="${W - pad.r}" y="${H - 4}" font-size="11" fill="${c.muted}" text-anchor="end">${esc(labels.at(-1))}</text>`;
  }
  return `${svg}</svg>`;
}

function barChart(items, { height = 110, unit = "" } = {}) {
  const c = palette();
  const W = 640;
  const pad = { t: 14, b: 20 };
  const values = items.map((item) => Number(item.value)).filter(Number.isFinite);
  if (!values.length) return '<div class="empty">暂无数据</div>';
  const max = Math.max(...values.map(Math.abs), 1e-9);
  const step = W / items.length;
  const base = pad.t + (height - pad.t - pad.b) * (values.some((v) => v < 0) ? 0.5 : 1);
  const scale = (height - pad.t - pad.b) * (values.some((v) => v < 0) ? 0.5 : 1);
  let svg = `<svg viewBox="0 0 ${W} ${height}" role="img">`;
  items.forEach((item, i) => {
    const v = Number(item.value);
    if (!Number.isFinite(v)) return;
    const h = (Math.abs(v) / max) * scale;
    const bx = i * step + step * 0.2;
    svg += `<rect x="${bx.toFixed(1)}" y="${(v >= 0 ? base - h : base).toFixed(1)}" width="${(step * 0.6).toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" fill="${GOLD}"/>`;
    if (i === items.length - 1 || i === 0) svg += `<text x="${(bx + step * 0.3).toFixed(1)}" y="${height - 4}" font-size="11" fill="${c.muted}" text-anchor="middle">${esc(item.label)}</text>`;
    if (i === items.length - 1) svg += `<text x="${(bx + step * 0.3).toFixed(1)}" y="${(v >= 0 ? base - h - 4 : base + h + 12).toFixed(1)}" font-size="11" fill="${c.ink}" text-anchor="middle">${esc(fmt(v, 1))}${unit}</text>`;
  });
  return `${svg}</svg>`;
}

// ── 概览 ──
function renderOverview(data) {
  renderAsof($("gd-date"), { at: data.meta?.generatedAt, day: data.meta?.tradeDate, closed: true }, { fallback: "—" });
  const quote = (label, item, unit, digits) => `<div><span>${label}</span><b>${fmt(item?.price, digits)}</b><small class="${tone(item?.chg)}">${signed(item?.chg)}</small><span>${unit}</span></div>`;
  $("gd-quotes").innerHTML = quote("COMEX 黄金", data.price?.comex, "美元/盎司", 1) + quote("上金所 Au9999", data.price?.au9999, "元/克", 2) + quote("沪金主力", data.price?.shfe, "元/克", 2);
  const m = data.model || {};
  if (!m.ready) {
    $("gd-prob").innerHTML = `<p class="gd-prob-foot">${esc(m.reason || "预测模型尚未就绪")}</p>`;
    return;
  }
  const lead = m.pUp >= m.pDown;
  $("gd-prob").innerHTML = `
    <div class="gd-prob-head"><span>未来 4 周</span><strong class="${lead ? "up-text" : "down-text"}">${lead ? "上涨" : "下跌"} ${pct(lead ? m.pUp : m.pDown)}</strong></div>
    <div class="gd-bar" aria-hidden="true"><i class="up" style="width:${(m.pUp * 100).toFixed(1)}%"></i><i class="down" style="width:${(m.pDown * 100).toFixed(1)}%"></i></div>
    <div class="gd-prob-foot"><span class="up-text">上涨 ${pct(m.pUp)}</span><span>预期 ${fmt(m.mean)}（${fmt(m.low)}–${fmt(m.high)}）</span><span class="down-text">下跌 ${pct(m.pDown)}</span></div>
    <div class="gd-prob-foot"><span>合理价 ${fmt(m.fair)}，当前${m.deviationPct >= 0 ? "高于" : "低于"}合理价 ${fmt(Math.abs(m.deviationPct), 1)}%</span></div>`;
  const f = data.forecast;
  if (f) {
    $("gd-signal").hidden = false;
    $("gd-signal").dataset.signal = f.signal;
    $("gd-signal").innerHTML = `<b>${esc(f.signal === "中性" ? "符合预期" : f.signal)}</b><span>${esc(f.note)}</span>`;
  }
}

// ── 走势与预测 ──
function renderChart(data) {
  const rows = data.fairSeries || [];
  const m = data.model || {};
  if (!rows.length || !m.ready) { $("gd-chart").innerHTML = '<div class="empty">历史数据不足，暂不显示</div>'; return; }
  const last = rows.at(-1).price;
  const sigma = Math.log(m.mean / m.low);
  const future = [1, 2, 3, 4].map((k) => {
    const mean = Math.exp(Math.log(last) + (Math.log(m.mean) - Math.log(last)) * (k / 4));
    const width = sigma * Math.sqrt(k / 4);
    return { mean, low: mean * Math.exp(-width), high: mean * Math.exp(width) };
  });
  const pad = (values, fill) => [...values, ...fill];
  const none = [null, null, null, null];
  const meanLine = pad(rows.map((_, i) => (i === rows.length - 1 ? last : null)), future.map((p) => p.mean));
  $("gd-chart").innerHTML = lineChart({
    lines: [
      { values: pad(rows.map((r) => r.fair), none), color: "muted", dash: true, width: 1.4 },
      { values: pad(rows.map((r) => r.price), none), color: "ink" },
      { values: meanLine, color: GOLD, dash: true }
    ],
    band: { low: pad(rows.map((_, i) => (i === rows.length - 1 ? last : null)), future.map((p) => p.low)), high: pad(rows.map((_, i) => (i === rows.length - 1 ? last : null)), future.map((p) => p.high)) },
    labels: [md(rows[0].day), "4 周后"],
    height: 220
  });
}

// ── 本期预测对照 ──
function renderTrack(data) {
  const f = data.forecast;
  const live = ok(data.liveHitRate) && data.liveSamples ? `实盘命中 ${pct(data.liveHitRate)}（${data.liveSamples} 期）` : "";
  const back = data.model?.ready && ok(data.model.backtestHitRate) ? `回测方向命中 ${pct(data.model.backtestHitRate)}` : "";
  $("gd-hit").textContent = live || back || "—";
  if (!f) { $("gd-track").innerHTML = '<div class="empty">本周预测尚未生成</div>'; }
  else {
    $("gd-track").innerHTML = `
      <dl>
        <div><dt>${md(f.startDate)} 冻结时</dt><dd>${fmt(f.startPrice)}</dd></div>
        <div><dt>${md(f.targetDate)} 预期</dt><dd>${fmt(f.mean)}</dd></div>
        <div><dt>上涨概率</dt><dd class="${f.pUp >= 0.5 ? "up-text" : "down-text"}">${pct(f.pUp)}</dd></div>
        <div><dt>今天应在</dt><dd>${fmt(f.bandLow)}–${fmt(f.bandHigh)}</dd></div>
        <div><dt>实际</dt><dd>${fmt(f.actual)}</dd></div>
        <div><dt>偏离预测</dt><dd class="${tone(f.deviationPct)}">${signed(f.deviationPct)}</dd></div>
      </dl>
      <div class="gd-progress" aria-label="预测进度"><i style="width:${Math.round((f.elapsed || 0) * 100)}%"></i></div>
      <p>已走过 ${Math.round((f.elapsed || 0) * 100)}% 的预测周期${back && live ? `；${back}` : ""}。</p>`;
  }
  const history = data.history || [];
  $("gd-history").innerHTML = history.length ? history.map((item) => `<li>
      <span>${md(item.startDate)} → ${md(item.targetDate)}<br><small>预测${item.mean >= item.startPrice ? "上涨" : "下跌"}（${pct(item.pUp)}） · ${fmt(item.startPrice)} → ${fmt(item.actual)}</small></span>
      <strong class="${tone(item.actual - item.startPrice)}">${signed((item.actual / item.startPrice - 1) * 100, 1)}</strong>
      <em class="${item.hit ? "up-text" : "down-text"}">${item.hit ? "命中" : "未中"}</em></li>`).join("") : "";
}

// ── 内外价差 ──
function renderPremium(data) {
  const rows = data.premium || [];
  if (!rows.length) { $("gd-premium-kpis").innerHTML = '<div class="empty">暂无数据</div>'; return; }
  const last = rows.at(-1);
  // 两地收盘时点不同，单日价差噪声大：数值与价差线都用近 5 日均值
  const ma = (key) => rows.map((_, i) => {
    const values = rows.slice(Math.max(0, i - 4), i + 1).map((r) => r[key]).filter(ok);
    return values.length ? values.reduce((a, b) => a + Number(b), 0) / values.length : null;
  });
  const supply = ma("supply");
  const fxGap = ma("fxGap");
  const total = ma("total");
  const kpi = (label, value) => `<div><span>${label}</span><b class="${tone(value)}">${signed(value, 2)}</b><small>近 5 日均</small></div>`;
  $("gd-premium-kpis").innerHTML = kpi("总溢价（按在岸）", total.at(-1)) + kpi("黄金供需溢价", supply.at(-1)) + kpi("汇率分歧", fxGap.at(-1));
  const labels = [md(rows[0].d), md(last.d)];
  $("gd-premium-chart").innerHTML = lineChart({ lines: [{ values: rows.map((r) => r.comexCny), color: "ink" }, { values: rows.map((r) => r.au), color: GOLD }], labels, height: 170, digits: 0 });
  $("gd-spread-chart").innerHTML = lineChart({ lines: [{ values: supply, color: GOLD }, { values: fxGap, color: "muted" }], labels, height: 130, zero: true, digits: 1, unit: "%" });
}

// ── 驱动因子 ──
function renderFactors(data) {
  const factors = data.factors || [];
  $("gd-factors").innerHTML = factors.length ? `<li><b></b><span>当前</span><span>近 4 周</span><span>对金价</span></li>` + factors.map((item) => `<li>
      <b>${esc(item.name)}</b>
      <span>${fmt(item.value, 2)}${esc(item.unit === "%" ? "%" : "")}</span>
      <span>${signed(item.change4w, 2, item.changeUnit === "pp" ? "pp" : "%")}</span>
      <span class="${tone(item.impact4w)}">${ok(item.impact4w) ? signed(item.impact4w, 1) : "参考"}</span></li>`).join("") : '<li class="empty">暂无数据</li>';
  const pboc = data.pboc || [];
  $("gd-pboc").innerHTML = barChart(pboc.map((item) => ({ label: item.m.slice(2).replace("-", "/"), value: item.t })), { unit: "吨" });
}

async function load() {
  try {
    const response = await fetch("/api/gold", { credentials: "same-origin" });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401 || payload.code === "login_required") return goLogin();
    if (!response.ok) throw new Error(payload.error || "暂时无法读取");
    renderOverview(payload);
    renderChart(payload);
    renderTrack(payload);
    renderPremium(payload);
    renderFactors(payload);
  } catch (error) {
    $("gd-date").textContent = "—";
    $("gd-track").innerHTML = `<div class="empty">${esc(error.message || "暂时无法读取")}</div>`;
  }
}

load();
