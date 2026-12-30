// 由 lfjDashboard「A股投资决策看板_20261215/index.html」移植：页面逻辑原样保留，在数据任务里渲染成 HTML（判断门槛不下发到浏览器）。
import { positionOf } from "../../../api/_lib/decision/position.js";
export default async function render(B, document, window) {
  const d = await B.load();
  const S = d.summary;
  const sh = d.indices.find(i => i.code === '000001.SH');
  const cyb = d.indices.find(i => i.code === '399006.SZ');
  const hs300 = d.indices.find(i => i.code === '000300.SH');
  const zz1000 = d.indices.find(i => i.code === '000852.SH');
  const inds = d.industries;
  const st = d.stocks;
  const pcr = d.pcrMap;
  const M = d.macro || {}, MU = d.macroUS || {};
  const lastv = (k) => { const s = M[k]?.series; return s && s.length ? s[s.length - 1].value : null; };
  const prevv = (k) => { const s = M[k]?.series; return s && s.length > 1 ? s[s.length - 2].value : null; };
  const ulast = (k) => { const s = MU[k]?.series; return s && s.length ? s[s.length - 1].value : null; };

  const downShare = +(S.totalDown / (S.totalUp + S.totalDown) * 100).toFixed(1);
  const upShare = +(100 - downShare).toFixed(1);
  const avgPcr = +((pcr['上证50ETF'] + pcr['沪深300ETF']) / 2).toFixed(2);
  const top = inds[0], bot = inds[inds.length - 1];
  const upInd = inds.filter(i => i.chg > 0).length;
  const indSpread = +(top.chg - bot.chg).toFixed(2);

  /* ===== ① 环境层：宏观（与 /macro 同一份结果，见 api/_lib/macro/board.js） ===== */
  const MB = d.macroBoard || {};
  const pmi = MB.pmi ?? null, ppi = MB.ppi ?? null, bond10 = MB.bond10 ?? null;
  const CLOCK = { nm: MB.clock || '—', ass: MB.clockAss || '—' };
  const FEDNM = MB.fed || '—';
  const cnDirTxt = MB.cnDirTxt || '—';
  const mismatch = !!MB.mismatch;
  const macroScore = MB.score ?? 50;
  const macroLv = MB.level || 'warn';

  /* ===== ② 情绪层：五维温度（与看板02 同一套公式） ===== */
  const clamp = (x, a = 2, b = 98) => Math.max(a, Math.min(b, Math.round(x)));
  const spk = d.sparks || {};
  const shSp = spk['000001.SH'] || [];
  const amtY = S.totalAmount / 1e12;
  const vScore = clamp(50 + (amtY - 1.5) * 45);
  const bScore = clamp(50 + (S.upDownRatio - 1) * 22);
  const ma20 = shSp.length >= 20 ? shSp.slice(-20).reduce((s, p) => s + p.c, 0) / 20 : null;
  const devMa = ma20 ? (sh.price - ma20) / ma20 * 100 : 0;
  const tScore = clamp(50 + devMa * 12);
  const hi60 = shSp.length ? Math.max(...shSp.slice(-60).map(p => p.c)) : sh.price;
  const dd = hi60 > 0 ? (hi60 - sh.price) / hi60 * 100 : 0;
  const pScore = clamp(72 - dd * 5);
  const styleDiff = zz1000 && hs300 ? (zz1000.chg - hs300.chg) : 0;
  const sScore = clamp(50 + styleDiff * 18 + (cyb.chg - sh.chg) * 10);
  const dims = [
    { k: '量能', v: vScore, w: 0.25 }, { k: '广度', v: bScore, w: 0.25 },
    { k: '趋势', v: tScore, w: 0.20 }, { k: '位置', v: pScore, w: 0.15 },
    { k: '风格', v: sScore, w: 0.15 },
  ];
  const temp = clamp(dims.reduce((s, x) => s + x.v * x.w, 0));
  const tempLv = temp >= 62 ? 'ok' : temp >= 42 ? 'warn' : 'danger';
  const sortedDims = [...dims].sort((a, b) => a.v - b.v);
  const weakest = sortedDims[0], strongest = sortedDims[sortedDims.length - 1];
  const hot = temp >= 70;
  const cold = temp < 42;

  /* ===== ③ 执行层：资金 + 轮动（与看板03/04 同一套公式） ===== */
  const flows = d.flows || [];
  const inN = flows.filter(f => (f.mainIn || 0) > 0).length;
  const totalIn = flows.reduce((s, f) => s + (f.mainIn || 0), 0);
  const total5 = flows.reduce((s, f) => s + (f.main5 || 0), 0);
  const inflowRatio = flows.length ? inN / flows.length * 100 : 50;
  const persistRatio = totalIn !== 0 ? total5 / totalIn : 0;
  const indsByAmt = inds.slice().sort((a, b) => b.amount - a.amount);
  const indTotal = indsByAmt.reduce((s, i) => s + i.amount, 0);
  const top3Share = indTotal ? indsByAmt.slice(0, 3).reduce((s, i) => s + i.amount, 0) / indTotal * 100 : 0;
  const indBreadth = inds.length ? upInd / inds.length * 100 : 50;
  const amtScore = clamp(50 + (amtY - 1.5) * 45);
  let fundScore = 50;
  fundScore += (amtScore - 50) * 0.35;
  fundScore += (inflowRatio - 50) * 0.3;
  fundScore += (indBreadth - 50) * 0.2;
  fundScore += persistRatio > 1 ? 6 : -4;
  fundScore = Math.max(5, Math.min(95, Math.round(fundScore)));
  const fundLv = fundScore >= 60 ? 'ok' : fundScore >= 42 ? 'warn' : 'danger';

  const perf = d.indPerf || [];
  const resonance3 = perf.filter(p => (p.r5 ?? -99) > 0 && (p.r20 ?? -99) > 0 && (p.r60 ?? -99) > 0);
  const resonance2 = perf.filter(p => (p.r20 ?? -99) > 0 && (p.r60 ?? -99) > 0);
  const breadth = indBreadth;
  let stage, stageNm;
  if (breadth >= 60 && top3Share >= 40 && resonance3.length >= 3) { stage = 'main'; stageNm = '主线扩散'; }
  else if (breadth >= 60) { stage = 'spread'; stageNm = '全面扩散'; }
  else if (breadth >= 35) { stage = 'diverge'; stageNm = '结构分化'; }
  else { stage = 'ebb'; stageNm = '退潮收缩'; }
  let rotScore = 50;
  rotScore += (breadth - 50) * 0.35;
  rotScore += resonance3.length * 5;
  rotScore += top3Share >= 40 ? 8 : top3Share >= 28 ? 2 : -6;
  if (stage === 'spread') rotScore = Math.min(rotScore, 58);
  rotScore = Math.max(5, Math.min(95, Math.round(rotScore)));
  const rotLv = rotScore >= 60 ? 'ok' : rotScore >= 42 ? 'warn' : 'danger';
  const mainline = resonance3.slice().sort((a, b) => b.r20 - a.r20);
  const noMain = mainline.length === 0;

  /* ===== ④ 仓位层：期权 + 风险（与看板05/06 同一套公式） ===== */
  const opts = d.options || [];
  const callVol = opts.filter(o => o.type === '认购').reduce((s, o) => s + (o.volume || 0), 0);
  const putVol = opts.filter(o => o.type === '认沽').reduce((s, o) => s + (o.volume || 0), 0);
  const bullBear = (callVol + putVol) ? callVol / (callVol + putVol) * 100 : 50;
  const absChg = Math.abs(sh.chg);
  const volState = absChg > 1.5 ? 'high' : absChg < 0.5 ? 'low' : 'mid';
  let optScore = 50;
  optScore += (0.9 - avgPcr) * 35;
  optScore += (bullBear - 50) * 0.3;
  optScore += volState === 'high' ? -6 : volState === 'low' ? 2 : 0;
  optScore = Math.max(5, Math.min(95, Math.round(optScore)));
  const optLv = optScore >= 60 ? 'ok' : optScore >= 42 ? 'warn' : 'danger';

  const sysRisk = [sh, cyb, hs300].filter(i => i && i.chg < -1).length;
  const sysLv = sysRisk >= 2 ? 'danger' : sysRisk >= 1 ? 'warn' : 'ok';
  const structLv = downShare > 70 ? 'danger' : downShare > 55 ? 'warn' : 'ok';
  const hvN = st.filter(s => s.volRatio > 1.5 && s.chg < 0).length;
  const stockLv = hvN >= 4 ? 'danger' : hvN >= 2 ? 'warn' : 'ok';
  const lvScore = { ok: 20, warn: 55, danger: 85 };
  const riskScore = Math.round((lvScore[sysLv] + lvScore[structLv] + lvScore[stockLv]) / 3);
  const riskLv = riskScore >= 70 ? 'danger' : riskScore >= 45 ? 'warn' : 'ok';

  /* ===== 总判定：四层加权（环境25% 情绪25% 执行25% 仓位25%） ===== */
  const total = Math.round(macroScore * 0.25 + temp * 0.25 + (fundScore + rotScore) / 2 * 0.25 + (optScore + (100 - riskScore)) / 2 * 0.25);
  const stance = total >= 62 ? 'offensive' : total >= 45 ? 'neutral' : 'defensive';
  const stanceMap = {
    offensive: { lv: 'ok', h: '四层共振，可以进攻', p: '宏观、情绪、资金、风险四层同向偏暖，<em>这是最顺手的做多窗口</em>。总仓位 6-8 成，回调即买点，重点持有主线龙头。', score: total, unit: '综合分' },
    neutral: { lv: 'warn', h: '结构分化，半仓应对', p: '四层信号不一致——<em>有支撑也有拖累</em>。此时最忌满仓赌方向，<em>总仓位 5 成、挑票不追高</em>，等最弱那一层修复再加仓。', score: total, unit: '综合分' },
    defensive: { lv: 'danger', h: '风险占上风，先防守', p: '多层信号转弱，<em>保住本金优先于赚钱</em>。总仓位压到 3-5 成，只做最强主线，严格止损。', score: total, unit: '综合分' },
  }[stance];

  // 四层决策链：每层先给「结论」，再给「依据」
  const stages = [
    { no: 1, lbl: '环境层', t: '宏观流动性', q: '水够不够？', href: '看板01_宏观流动性.html',
      lv: macroLv, metric: `${CLOCK.nm} · ${FEDNM} · ${cnDirTxt}`,
      verdict: macroLv === 'ok' ? '宏观偏暖，给的是下限保护' : macroLv === 'warn' ? '宏观中性，托底但不发动' : '宏观逆风，压制估值',
      concl: `美林时钟处于<em>${CLOCK.nm}</em>（${CLOCK.ass}），美联储<em>${FEDNM}</em>、${cnDirTxt}${mismatch ? '，<em>内外政策错位</em>是当前最大变量' : ''}。PMI ${pmi ?? '—'}、PPI ${ppi ?? '—'}%、10Y国债 ${bond10 ?? '—'}%。结论：宏观给的是<em>${macroLv === 'ok' ? '下限保护' : macroLv === 'warn' ? '中性背景' : '估值压制'}</em>，${macroLv === 'ok' ? '仓位可以放，但赚的是结构性钱' : '不宜靠宏观发动行情'}。`,
      act: macroLv === 'ok' ? '宏观定调偏暖，仓位天花板可放到中性偏上' : macroLv === 'warn' ? '宏观中性，仓位以结构为主' : '宏观逆风，控制总仓位与高估值暴露' },
    { no: 2, lbl: '情绪层', t: '温度 · 情绪', q: '现在该贪婪还是恐惧？', href: '看板02_市场温度.html',
      lv: tempLv, metric: `温度 ${temp} · ${strongest.k}拉动/${weakest.k}拖累`,
      verdict: hot ? '情绪偏热，别在高潮里追' : cold ? '情绪偏冷，等冰点修复' : '情绪中性，结构为王',
      concl: `五维温度 <em>${temp}</em>（${temp >= 62 ? '偏热' : temp >= 42 ? '中性' : '偏冷'}），最强 <em>${strongest.k} ${strongest.v}</em>、最弱 <em>${weakest.k} ${weakest.v}</em>。今日涨跌比 ${S.upDownRatio}、成交 ${amtY.toFixed(2)} 万亿、上证距60日高点 ${dd > 0.5 ? '-' + dd.toFixed(1) + '%' : '接近高点'}。结论：<em>${hot ? '情绪冲太快，防一手分化' : cold ? '情绪冰点，左侧分批优于一次性抄底' : '温度中性，跟随最强维度做结构'}</em>。`,
      act: hot ? '顺势参与但不追高，优先低吸' : cold ? '分批左侧建仓，不空仓也不满仓' : '聚焦强势结构，不追高' },
    { no: 3, lbl: '执行层', t: '资金 · 轮动', q: '钱往哪去？', href: '看板04_板块轮动.html',
      lv: fundLv === 'danger' || rotLv === 'danger' ? 'danger' : fundLv === 'ok' && rotLv === 'ok' ? 'ok' : 'warn',
      metric: `${stageNm} · 资金${fundScore}分 · 轮动${rotScore}分`,
      verdict: noMain ? '普涨但没主线——是修复不是趋势' : `主线 ${mainline.length} 条，聚焦龙头`,
      concl: noMain
        ? `轮动处于<em>${stageNm}</em>：上涨板块 ${upInd}/${inds.length}、前3板块成交占比 ${top3Share.toFixed(1)}%，但<em>没有一条行业能5/20/60日三周期同时为正</em>。今日领涨 <em>${top.name} ${B.fmtPct(top.chg)}</em>、领跌 <em>${bot.name} ${B.fmtPct(bot.chg)}</em>，是<em>超跌普涨的资金再平衡，不是主线行情</em>。结论：<em>快进快出做反弹，别当趋势拿</em>。`
        : `轮动处于<em>${stageNm}</em>，三周期共振主线：<em>${mainline.map(p => p.name).join('、')}</em>。资金面 ${inN}/${flows.length} 只龙头净流入、5日/当日持续性 ${persistRatio.toFixed(1)} 倍。结论：<em>聚焦主线龙头，回调即买</em>。`,
      act: noMain ? '低吸超跌方向，快进快出，不恋战' : '聚焦主线龙头，回调即买' },
    { no: 4, lbl: '仓位层', t: '期权 · 风险 · 仓位', q: '买多少？', href: '看板08_风险预警.html',
      lv: riskLv === 'danger' ? 'danger' : riskLv === 'ok' && optLv === 'ok' ? 'ok' : 'warn',
      metric: `风险 ${riskScore} · 期权 ${optScore} · PCR ${avgPcr}`,
      verdict: riskLv === 'danger' ? '风险集中，本金安全优先' : riskLv === 'warn' ? '局部风险抬升，收缩战线' : '风险可控，可正常持仓',
      concl: `风险三层：系统性<em>${sysLv === 'ok' ? '稳健' : sysLv === 'warn' ? '分化' : '双弱'}</em>、结构<em>${structLv === 'ok' ? '健康' : structLv === 'warn' ? '偏弱' : '恶化'}</em>、个股<em>${stockLv === 'ok' ? '无放量杀跌' : stockLv === 'warn' ? '局部放量杀跌' : '放量杀跌扩散'}</em>，综合风险分 <em>${riskScore}</em>。期权 PCR 50ETF ${pcr['上证50ETF']} / 300ETF ${pcr['沪深300ETF']}，认购占比 ${bullBear.toFixed(0)}%。结论：<em>${riskLv === 'danger' ? '减少新开仓，保住本金' : riskLv === 'warn' ? '收缩战线，收紧止损' : '可正常持仓，保持止损纪律'}</em>。`,
      act: riskLv === 'danger' ? '减少新开仓，只留最强主线' : riskLv === 'warn' ? '分批参与，设好止损，等主线明确' : '正常持有，回调再加' },
  ];

  const stageHtml = stages.map(s => `<div class="stage">
    <div class="rail"><div class="num">${s.no}</div><div class="lbl">${s.lbl}</div></div>
    <div class="box">
      <div class="top"><span class="dot d-${s.lv}"></span><span class="tt">${s.t}</span><span class="q">${s.q}</span><span class="metric">${s.metric}</span></div>
      <div class="verdict2">${s.verdict}</div>
      <div class="concl">${s.concl}</div>
      <div class="foot"><span class="act">→ <b>${s.act}</b></span><a href="${s.href}">展开看板</a></div>
    </div>
  </div>`).join('');

  const body = `<div class="wrap" id="main">
    <div class="hero">
      <div class="kicker">A股投资决策系统 · DECISION ENGINE</div>
      <h1>${stance === 'neutral' ? '普涨来了，但<span class="hl">别急着追</span>。' : stance === 'offensive' ? '行情顺了，<span class="hl">可以进攻</span>。' : '风险偏高，<span class="hl">先防守</span>。'}</h1>
      <div class="lead">把 6 个看板压成<b>一条从宏观到仓位的决策链</b>。每一层只回答一个问题、只给一个结论，四层串起来，就是今天<b>要不要买、买什么、买多少</b>。</div>
      <div class="date"><b>${d.tradeDate}</b> 收盘</div>
    </div>

    <div class="verdict-hero v-${stanceMap.lv}">
      <div class="light"></div>
      <div class="big"><div class="n" style="color:var(--${stanceMap.lv === 'ok' ? 'ok' : stanceMap.lv === 'danger' ? 'danger' : 'warn'})">${stanceMap.score}</div><div class="l">${stanceMap.unit}</div></div>
      <div class="txt"><div class="h">${stanceMap.h}</div><div class="p">${stanceMap.p}</div></div>
    </div>

    <div class="group"><span class="gt">决策链条</span><span class="gl"></span><span class="gd">自上而下 · 前一层是后一层的前提</span></div>
    <div class="flow">${stageHtml}</div>

    ${B.footer('决策链逻辑：①环境层定天花板 → ②情绪层定时机 → ③执行层定方向 → ④仓位层定多少。四层共振才重仓，分歧则轻仓。本页所有分数与结论均由 6 个看板同源公式实时计算，基于历史数据实算有效性统计，仅作研究参考，不构成投资建议。')}
  </div>`;
  B.summary = { score: total, stance, position: positionOf(stance), level: stanceMap.lv, title: stanceMap.h, layers: stages.map((x) => ({ name: x.lbl, level: x.lv, verdict: x.verdict })) };
  B.mount('index.html', body);
}
