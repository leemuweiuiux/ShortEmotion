// 宏观流动性看板（2026-12-15 改版）：照 lfjDashboard「宏观流动性看板-20261215」的版面与判断逻辑，
// 在服务端算好各模块的结论，页面只负责呈现；判断门槛与权重留在这里，不下发到页面。
// 与原版的差异（只修正确性，不改框架）：
//   · 说明文字里原本写死的数值（PMI 49.4、利率 4.25% 等）改为按最新数据生成；「中弱美强」按实际组合判断。
//   · 美联储按兵不动、国内宽松时，原版会落到「内外双紧」，这里单列为「外部观望 · 内部宽松」。
//   · 降息可持续性的约束分原版符号反了（强美元、利率已低反而判「空间充足」），这里改正。
//   · 剪刀差、中美利差按同一月份配对。
// 输入 series：{ 键: { "YYYYMM": 数值 } }（macro-data 分支 series.json）。

const MONTH = /^\d{6}$/;
const isNum = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
const r = (v, d = 1) => (isNum(v) ? Number(Number(v).toFixed(d)) : null);
const f = (v, d = 1) => (isNum(v) ? Number(v).toFixed(d) : "—");

function toList(obj) {
  return Object.keys(obj || {}).filter((m) => MONTH.test(m) && isNum(obj[m])).sort().map((m) => ({ m, v: Number(obj[m]) }));
}
function pair(a, b, fn) {
  const B = new Map(b.map((p) => [p.m, p.v]));
  return a.filter((p) => B.has(p.m)).map((p) => ({ m: p.m, v: Number(fn(p.v, B.get(p.m)).toFixed(4)) }));
}
const lastOf = (list) => (list.length ? list[list.length - 1].v : null);
const prevOf = (list) => (list.length > 1 ? list[list.length - 2].v : null);
const tail = (list, n) => list.slice(-n);

export function buildBoard(series, { generatedAt = null } = {}) {
  const S = series || {};
  const L = Object.fromEntries(Object.keys(S).map((k) => [k, toList(S[k])]));
  const get = (k) => L[k] || [];
  const last = (k) => lastOf(get(k));
  const prev = (k) => prevOf(get(k));

  const scissorList = pair(get("m1"), get("m2"), (a, b) => a - b);
  const termList = pair(get("us10"), get("us2"), (a, b) => a - b);
  const m1 = last("m1"), m2 = last("m2");
  const scissor = lastOf(scissorList), scissorPrev = prevOf(scissorList);
  const pmi = last("pmi"), pmiPrev = prev("pmi");
  const cpi = last("cpi"), ppi = last("ppi"), ppiPrev = prev("ppi");
  const shrz = last("sf"), shrzPrev = prev("sf");
  const dr007 = last("dr"), bond10 = last("cn10"), bond10Prev = prev("cn10");
  const fedList = get("fed");
  const fed = lastOf(fedList), fedPrev = prevOf(fedList);
  const ust2 = last("us2"), term = lastOf(termList), dxy = last("dxy"), uscpi = last("uscpi"), uspmi = last("uspmi");

  // ── 美林时钟：增长方向 × 通胀方向 ──
  const gMom = isNum(pmi) ? (pmi - 50) + (isNum(pmiPrev) ? (pmi - pmiPrev) * 2 : 0) : 0;
  const iMom = (isNum(ppi) ? ppi * 0.4 : 0) + (isNum(cpi) ? cpi * 0.3 : 0) + (isNum(ppi) && isNum(ppiPrev) ? (ppi - ppiPrev) * 3 : 0);
  const growUp = gMom >= 0, inflUp = iMom >= 0;
  let clock = growUp && !inflUp ? "recovery" : growUp && inflUp ? "overheat" : !growUp && inflUp ? "stagflation" : "recession";
  if (isNum(pmi) && isNum(ppi) && isNum(cpi) && pmi < 50 && ppi > 2 && cpi < 1) clock = "recovery"; // 弱增长 + 工业品转暖 = 复苏初期
  const CLOCKS = {
    recovery: { nm: "复苏", ass: "股票 > 债券 > 现金 > 商品", act: "加仓成长与顺周期，最舒服的做多阶段", tone: "ok", zone: "增长↑ 通胀低位" },
    overheat: { nm: "过热", ass: "商品 > 股票 > 现金 > 债券", act: "顺周期冲顶，减持债券，警惕政策收紧", tone: "warn", zone: "增长↑ 通胀↑" },
    stagflation: { nm: "滞胀", ass: "现金 > 商品 > 债券 > 股票", act: "最难受的阶段，控仓、抱高股息与资源", tone: "danger", zone: "增长↓ 通胀↑" },
    recession: { nm: "衰退", ass: "债券 > 现金 > 股票 > 商品", act: "防守为主，等政策底与情绪冰点布局", tone: "danger", zone: "增长↓ 通胀↓" }
  };
  const CLOCK = CLOCKS[clock];

  // ── 康波周期（框架性判断，不随月度数据变化）──
  const kond = "depression";

  // ── 美联储周期 ──
  const u2 = tail(get("us2"), 4).map((p) => p.v);
  const u2Trend = u2.length >= 2 ? u2[u2.length - 1] - u2[0] : 0;
  let fedCycle = "hold";
  if (isNum(fed) && isNum(fedPrev) && fed < fedPrev) fedCycle = "cutting";
  else if (isNum(fed) && isNum(fedPrev) && fed > fedPrev) fedCycle = "hiking";
  else if (u2Trend > 0.35) fedCycle = "hiking";
  else if (u2Trend < -0.35) fedCycle = "cutting";
  const FEDS = {
    cutting: { nm: "降息周期", tone: "ok", concl: "美联储进入降息通道，<b>全球流动性转向宽松</b>，压制美元、利好新兴市场与成长股估值。这是 A 股最重要的外部顺风。" },
    hiking: { nm: "加息周期", tone: "danger", concl: "美联储在上行加息，<b>全球美元回流、风险偏好受压制</b>，高估值成长首当其冲。此时 A 股外资流出压力大，需降低成长仓位。" },
    hold: { nm: "高位维持/观望", tone: "warn", concl: "美联储暂停、利率维持高位，<b>方向的悬念比方向本身更磨人</b>。市场在博弈首次降息时点，宜等信号明朗再加仓。" }
  };
  const FED = FEDS[fedCycle];

  // ── 宏观健康分 ──
  let score = 50;
  if (isNum(pmi)) score += (pmi - 50) * 4;
  if (isNum(scissor) && isNum(scissorPrev)) score += scissor - scissorPrev > 0 ? 8 : -8;
  if (isNum(ppi)) score += ppi > 0 ? 6 : -4;
  if (isNum(bond10) && bond10 < 2) score += 6;
  if (clock === "recovery") score += 5; else if (clock === "stagflation") score -= 6;
  if (fedCycle === "cutting") score += 4; else if (fedCycle === "hiking") score -= 6;
  score = Math.max(5, Math.min(95, Math.round(score)));
  if (fedCycle !== "cutting" && score >= 62) score = 60; // 外部未转松时封顶在中性档
  const level = score >= 62 ? "ok" : score >= 45 ? "warn" : "danger";

  // ── 国内政策方向与降息可持续性 ──
  const trendOf = (list) => { const a = tail(list, 60).map((p) => p.v); return a.length >= 20 ? a[a.length - 1] - a[a.length - 20] : 0; };
  const drTrend = trendOf(get("dr")), b10Trend = trendOf(get("cn10"));
  const cnDir = drTrend < -0.02 || b10Trend < -0.03 ? "easing" : drTrend > 0.02 || b10Trend > 0.03 ? "tightening" : "stable";
  const cnDirTxt = { easing: "国内降息 / 宽松", tightening: "国内收紧", stable: "国内按兵不动" }[cnDir];
  const mismatch = fedCycle === "hiking" && cnDir !== "tightening";
  const fxConstraint = isNum(dxy) && dxy > 103;
  const inflConstraint = isNum(cpi) && cpi < 1.5;
  const rateLow = isNum(bond10) && bond10 < 2.2;
  // 约束分：越高越受约束。原版三项符号整体反了（强美元反而算「空间充足」），这里改正。
  const sus = (fxConstraint ? 2 : -1) + (inflConstraint ? -2 : 1) + (rateLow ? 1 : -1);
  const SUS = {
    ample: { nm: "空间充足", tone: "ok", txt: "通胀低位、外部约束未硬化，<b>降息仍有空间且可持续</b>，流动性能继续托底。" },
    limited: { nm: "空间受限", tone: "warn", txt: "汇率与利率低位双重掣肘，<b>降息空间收窄但方向未变</b>，更多是「精准滴灌」而非大水漫灌。" },
    constrained: { nm: "强约束", tone: "danger", txt: "强美元 + 利率已低，<b>降息受汇率与息差强约束</b>，货币宽松的边际效力递减，需财政接力。" }
  }[sus >= 1 ? "constrained" : sus <= -1 ? "ample" : "limited"];
  let liq;
  if (mismatch) liq = { nm: "外紧内松 · 结构宽松", tone: "warn", shot: "外紧内松，流动性托底不助燃", txt: "<b>外围加息、国内宽松的错位格局</b>：国内流动性靠政策主动宽松维持，但受制于汇率和资本外流压力，<b>宽松是「被动 + 克制」的</b>。对 A 股是「托底不助燃」——流动性够用，缺的是信心与盈利，行情以结构性为主。" };
  else if (fedCycle === "cutting" && cnDir !== "tightening") liq = { nm: "内外同宽 · 流动性共振", tone: "ok", shot: "内外同宽，流动性与风险偏好共振", txt: "<b>外部转向宽松、国内继续宽松</b>：这是流动性最舒服的组合，汇率压力缓解、外资回流，<b>流动性与风险偏好共振向上</b>，全面行情概率提升。" };
  else if (fedCycle === "hold" && cnDir !== "tightening") liq = { nm: "外部观望 · 内部宽松", tone: "warn", shot: "外部观望、内部宽松，流动性托底为主", txt: "<b>美联储按兵不动、国内维持宽松</b>：外部不再收紧但也未转向，国内流动性以托底为主，<b>行情仍偏结构性</b>，等美联储转向信号确认。" };
  else liq = { nm: "内外双紧 · 流动性承压", tone: "danger", shot: "内外双紧，流动性双向抽水", txt: "<b>国内外同步收紧</b>：流动性双向抽水，估值承压最明显，此时以防守和现金为王。" };

  const VERDICT = {
    ok: { title: `宏观内部回暖，但外部仍偏紧，${FED.nm}；${liq.shot}`, action: "总仓位天花板 <b>6-7 成</b>，以结构性机会为主，逢回调加仓，不追高", ceiling: "6-7 成" },
    warn: { title: `宏观弱复苏 + 外部${FED.nm}；${liq.shot}`, action: "总仓位维持 <b>5-6 成</b>，以结构性机会为主，不追高", ceiling: "5-6 成" },
    danger: { title: `宏观逆风，景气与流动性双承压；${liq.shot}`, action: "总仓位压至 <b>3 成以下</b>，以防守与高股息为主", ceiling: "3 成以下" }
  }[level];

  // ── 库存周期 ──
  const inv = last("inv"), invPrev = prev("inv"), rev = last("rev"), revPrev = prev("rev");
  const invUp = isNum(inv) && isNum(invPrev) && inv > invPrev;
  const revUp = isNum(rev) && isNum(revPrev) && rev > revPrev;
  const invPhase = revUp && !invUp ? "passive_destock" : revUp && invUp ? "active_restock" : !revUp && invUp ? "passive_restock" : "active_destock";
  const INV = {
    passive_destock: { nm: "被动去库", tone: "ok", sub: "需求回升 · 库存去化", concl: "需求先于库存回暖，<b>盈利底正在形成</b>，是右侧布局的最佳起点。", act: "开始加仓，布局顺周期与早周期行业" },
    active_restock: { nm: "主动补库", tone: "ok", sub: "需求↑ 库存↑", concl: "企业主动扩产补库，<b>盈利上行最陡峭的阶段</b>，顺周期全面开花。", act: "重仓顺周期，持有到补库见顶" },
    passive_restock: { nm: "被动补库", tone: "warn", sub: "需求↓ 库存↑", concl: "需求转弱但库存还在累积，<b>盈利见顶信号</b>，补库动能衰竭。", act: "逐步兑现顺周期，转向防御" },
    active_destock: { nm: "主动去库", tone: "danger", sub: "需求↓ 库存↓", concl: "企业主动减产清库存，<b>盈利最差、但也是底部区域</b>，等待需求拐点。", act: "防守为主，等被动去库信号再进场" }
  }[invPhase];

  // ── 信用周期 ──
  const creditUp = isNum(shrz) && isNum(shrzPrev) && shrz > shrzPrev;
  const scissorUp = isNum(scissor) && isNum(scissorPrev) && scissor > scissorPrev;
  const credPhase = creditUp && scissorUp ? "wide_credit" : creditUp ? "wide_money" : scissorUp ? "struct" : "tight";
  const CRED = {
    wide_credit: { nm: "宽信用·钱活化", tone: "ok", concl: "社融扩张 + M1 活化，<b>信用周期向上、大盘拐点确立</b>，历史上领先市场底 1-2 季度。", act: "右侧加仓，全面做多" },
    wide_money: { nm: "宽货币·待活化", tone: "warn", concl: "社融在放但钱还没活起来，<b>流动性蓄力期</b>，托底有余、发动不足。", act: "底仓布局，等钱活化再加" },
    struct: { nm: "紧信用·钱活化", tone: "warn", concl: "总量信用收缩但资金在活化，<b>结构性行情为主</b>，赚的是结构不是总量。", act: "轻指数、重结构，精选个股" },
    tight: { nm: "紧信用·钱沉淀", tone: "danger", concl: "社融收缩 + 钱沉淀，<b>信用周期向下</b>，大盘缺乏系统性机会。", act: "防守，等社融底出现" }
  }[credPhase];

  const cnUs = isNum(pmi) && isNum(uspmi) ? `${pmi >= 50 ? "中强" : "中弱"}美${uspmi >= 50 ? "强" : "弱"}` : null;
  const toneOf = (good) => (good ? "ok" : "danger");
  const stat = (label, value, sub, tone = null) => ({ label, value, sub, tone });
  const chart = (title, list, n, mark = null) => ({ title, points: tail(list, n), mark });

  const modules = [
    {
      key: "inventory", no: 1, title: "库存周期（基钦周期）· 盈利底定位", horizon: "短周期 · 3-4 年",
      charts: [chart("工业企业营收累计同比 %（需求）", get("rev"), 60), chart("产成品存货同比 %（库存）", get("inv"), 60)],
      stats: [
        stat("营收同比（需求）", `${f(rev)}%`, `${revUp ? "↑ 回升" : "↓ 走弱"} · 前值 ${f(revPrev)}`, toneOf(revUp)),
        stat("存货同比（库存）", `${f(inv)}%`, `${invUp ? "↑ 累积" : "↓ 去化"} · 前值 ${f(invPrev)}`, invUp ? "warn" : "ok"),
        stat("当前阶段", INV.nm, INV.sub, INV.tone)
      ],
      callout: { text: INV.concl, act: INV.act },
      table: { head: ["库存周期阶段", "历史典型时段", "A 股盈利与表现"], rows: [
        [{ v: "被动去库", c: "pos" }, "2016 初 / 2019 初 / 2020Q2", { v: "盈利底→市场底，最佳买点", c: "beat" }],
        [{ v: "主动补库", c: "pos" }, "2017 / 2021H1", { v: "盈利加速，顺周期主升", c: "beat" }],
        [{ v: "被动补库", c: "flat" }, "2017Q4 / 2021H2", { v: "盈利见顶，结构分化", c: "pos" }],
        [{ v: "主动去库", c: "neg" }, "2018 / 2022", { v: "盈利下滑，指数承压", c: "neg" }]
      ] },
      note: `<b>库存周期（基钦周期）是判断盈利底最实用的短周期工具，一轮约 3-4 年。</b>核心看两个方向：<b>需求（营收同比）</b>和<b>库存（存货同比）</b>。需求先回升、库存还在降 = <b>被动去库</b>，这是盈利底、也是右侧最佳买点；需求库存双升 = 主动补库，盈利最猛。当前营收 ${f(rev)}%、存货 ${f(inv)}%，需求${revUp ? "回升" : "走弱"}、库存${invUp ? "累积" : "去化"}——<b>处于「${INV.nm}」阶段（${INV.sub}）</b>，${INV.act}。`
    },
    {
      key: "credit", no: 2, title: "信用周期（中国版金融周期）· 大盘拐点", horizon: "中周期 · 3.5 年",
      charts: [chart("社融存量同比 %（宽信用）", get("sf"), 60), chart("M1 同比 %（钱活化）", get("m1"), 60)],
      stats: [
        stat("社融同比", `${f(shrz)}%`, `${creditUp ? "↑ 扩张" : "↓ 收缩"} · 前值 ${f(shrzPrev)}`, toneOf(creditUp)),
        stat("M1-M2 剪刀差", `${f(scissor)} pct`, scissorUp ? "↑ 收窄（活化）" : "↓ 走阔（沉淀）", toneOf(scissorUp)),
        stat("当前阶段", CRED.nm, "信用周期定位", CRED.tone)
      ],
      callout: { text: CRED.concl, act: CRED.act },
      table: { head: ["信用周期阶段", "历史典型时段", "对大盘的领先性"], rows: [
        [{ v: "宽信用·钱活化", c: "pos" }, "2019 初 / 2020Q2", { v: "社融底领先市场底 1-2 季度", c: "beat" }],
        [{ v: "宽货币·待活化", c: "flat" }, "2018Q4 / 2022Q1", { v: "磨底蓄力，等确认", c: "pos" }],
        [{ v: "紧信用·钱活化", c: "flat" }, "2021", { v: "结构行情，指数震荡", c: "pos" }],
        [{ v: "紧信用·钱沉淀", c: "neg" }, "2018 / 2022H1", { v: "系统性下跌", c: "neg" }]
      ] },
      note: `<b>信用周期是判断 A 股大盘拐点胜率最高的单一框架——社融底通常领先市场底 1-2 个季度。</b>看两个维度：<b>社融同比（钱放没放出来）</b>和 <b>M1-M2 剪刀差（钱活没活起来）</b>。社融扩张 + 剪刀差收窄 = 宽信用钱活化，是最强的做多信号。当前社融 ${f(shrz)}%、剪刀差 ${f(scissor)} pct——<b>处于「${CRED.nm}」阶段</b>，${CRED.act}。`
    },
    {
      key: "clock", no: 3, title: "美林时钟 · 大类资产配置定位", horizon: "长周期 · 3-12 月",
      // 象限按坐标轴摆放（上 = 通胀↑、右 = 增长↑）：左上滞胀、右上过热、左下衰退、右下复苏
      quad: { current: clock, zones: [
        { key: "stagflation", nm: "滞胀期", ass: "现金>商品>债券>股票", tone: "danger" },
        { key: "overheat", nm: "过热期", ass: "商品>股票>现金>债券", tone: "warn" },
        { key: "recession", nm: "衰退期", ass: "债券>现金>股票>商品", tone: "flat" },
        { key: "recovery", nm: "复苏期", ass: "股票>债券>现金>商品", tone: "ok" }
      ] },
      callout: { title: `当前定位：<em data-tone="${CLOCK.tone}">${CLOCK.nm}期</em> · ${CLOCK.zone}`, text: `资产排序：<b>${CLOCK.ass}</b>`, act: CLOCK.act },
      table: { head: ["美林时钟阶段", "历史典型时段", "最优资产", "A 股表现"], rows: [
        [{ v: "复苏期", c: "pos" }, "2016-2017 / 2019H1", "股票（成长 + 顺周期）", { v: "沪深300 年化 +20% 以上", c: "beat" }],
        [{ v: "过热期", c: "flat" }, "2017Q4-2018 初 / 2021H1", "商品、周期股", { v: "指数震荡、结构分化", c: "pos" }],
        [{ v: "滞胀期", c: "neg" }, "2022", "现金、资源、高股息", { v: "沪深300 −21%", c: "neg" }],
        [{ v: "衰退期", c: "neg" }, "2018H2 / 2022Q4", "债券、防御", { v: "先杀估值，后迎政策底", c: "neg" }]
      ] },
      note: `<b>美林时钟用「增长方向 × 通胀方向」把经济切成四个象限，每个象限对应最优的大类资产。</b>判断的关键是<b>方向（边际变化）而非绝对水平</b>：增长看 PMI 相对荣枯线的位置与拐点，通胀看 CPI / PPI 的斜率。当前 PMI ${f(pmi)}${isNum(pmi) && isNum(pmiPrev) ? `（${pmi >= pmiPrev ? "回升" : "回落"}）` : ""}、PPI ${f(ppi)}%、CPI ${f(cpi)}%，组合最接近 <b>${CLOCK.nm}期</b>。注意：美林时钟在国内要「打补丁」，政策强干预会缩短周期，只作中期配置的方向参考，不能精确择时。`
    },
    {
      key: "fed", no: 4, title: "美联储加息 / 降息周期", horizon: "外部 · 全球流动性",
      charts: [chart("联邦基金目标利率（上限）%", fedList, 60), chart("美债期限利差 10Y-2Y（%，倒挂 <0）", termList, 60, 0)],
      stats: [
        stat("联邦基金利率", `${f(fed, 2)}%`, `2Y 美债 ${f(ust2, 2)}%`),
        stat("期限利差 10Y-2Y", `${f(term, 2)} pct`, isNum(term) && term < 0 ? "倒挂 · 衰退预警" : "正斜率 · 正常", isNum(term) && term < 0 ? "danger" : "ok"),
        stat("美元指数 DXY", f(dxy), "强美元 = 新兴市场压力")
      ],
      callout: { title: `当前阶段：<em data-tone="${FED.tone}">${FED.nm}</em>`, text: FED.concl },
      table: { head: ["美联储阶段", "对 A 股 / 新兴市场", "典型资产表现"], rows: [
        ["加息周期（如 2022）", "外资流出、成长杀估值", { v: "沪深300 −21%、美股 −20%", c: "neg" }],
        ["加息见顶→观望", "流动性拐点前夜，磨底", { v: "震荡筑底，等确认", c: "flat" }],
        ["降息周期（如 2019 / 2024）", "风险偏好回升、成长修复", { v: "成长股弹性最大", c: "beat" }]
      ] },
      note: `<b>美联储是全球流动性的「总闸门」，比国内流动性影响更大级别的风格切换。</b>看三个信号：①联邦基金利率<b>方向</b>（加息 / 降息）；②2 年美债（更敏感、领先政策）；③期限利差（倒挂 = 衰退预警）。当前利率 ${f(fed, 2)}%，2Y 美债 ${f(ust2, 2)}%、期限利差 ${f(term, 2)} pct——<b>${FED.nm}</b>${fedCycle === "cutting" ? "，全球流动性在转松，外部压力减轻。" : "，全球流动性并不宽松。对 A 股：美元偏强时外资流入受限，成长股估值承压，这是需要警惕的外部变量。"}`
    },
    {
      key: "kondratieff", no: 5, title: "康波周期 · 长波位置（50-60 年）", horizon: "超长周期 · 5-10 年",
      kond: { current: kond, phases: [
        { key: "recovery", nm: "回升", yy: "~1982-1991" }, { key: "prosperity", nm: "繁荣", yy: "~1991-2007" },
        { key: "recession", nm: "衰退", yy: "~2008-2016" }, { key: "depression", nm: "萧条", yy: "~2016-至今" }
      ] },
      callout: { title: "当前定位：<em data-tone=\"gold\">萧条期（旧技术出清、新范式孕育，类 2016 至今）</em>", text: "旧技术出清、需求低迷、通缩压力大，<b>指数长期震荡、结构性行情为主</b>；但每一轮萧条尾部都孕育下一轮技术革命（本轮为 AI）。策略上 <b>轻指数、重个股、重突破性技术</b>。" },
      table: { head: ["康波阶段", "长波主导资产", "对 A 股的战略含义"], rows: [
        ["回升期", "成长股、股权", { v: "战略做多，长期重仓", c: "beat" }],
        ["繁荣期", "股票 + 地产，后期商品", { v: "主升浪，但接近顶要兑现", c: "pos" }],
        ["衰退期", "现金、避险", { v: "系统性杀估值，防守", c: "neg" }],
        ["萧条期", { v: "指数震荡、结构为王", c: "beat" }, "轻指数重个股，押注新技术"]
      ] },
      note: "<b>康波周期是「周期的周期」，由技术革命、人口、信用长波共同驱动，一轮 50-60 年，决定的是十年维度的战略方向，而不是一年内的涨跌。</b>主流判断：2016 年起进入第五轮康波<b>萧条期</b>的尾段——旧技术（地产、传统制造）出清、通缩压力大、指数长期震荡；但同时 AI 等新技术正在孕育下一轮回升。<b>对投资的意义：不要在萧条期期待全面大牛市，而应「轻指数、重个股、重突破性技术」</b>。康波周期主观性强、无法精确计时，只用于建立战略框架，不用于择时。"
    },
    {
      key: "domestic", no: 6, title: "国内流动性：M1-M2 剪刀差 + 社融 + 利率", horizon: "中周期 · 1-3 月",
      charts: [chart("M1 同比 %（实体活化）", get("m1"), 48), chart("社融存量同比 %（宽信用）", get("sf"), 48)],
      facts: [
        `M1 <b>${f(m1)}%</b> / M2 <b>${f(m2)}%</b>，剪刀差 <b data-tone="${isNum(scissor) && isNum(scissorPrev) && scissor >= scissorPrev ? "ok" : "danger"}">${f(scissor)} pct</b>`,
        `社融同比 <b>${f(shrz)}%</b>（前值 ${f(shrzPrev)}）`,
        `DR007 <b>${f(dr007, 2)}%</b> · 10Y <b>${f(bond10, 2)}%</b>`
      ],
      table: { head: ["信号", "历史含义", "后续 3 月沪深300"], rows: [
        ["剪刀差收窄 + 社融回升", "钱活化 + 宽信用共振", { v: "胜率约 70%", c: "beat" }],
        ["社融连续 3 月回升", "盈利底前 1-2 季度", { v: "约 80%，强偏多", c: "beat" }],
        ["DR007 快速上行", "资金面收紧", { v: "短期偏空", c: "neg" }]
      ] },
      note: `<b>剪刀差看的是「钱有没有活起来」，社融看的是「钱有没有放出来」，两者共振才是真正的宽信用。</b>当前剪刀差 ${f(scissor)} pct${isNum(scissor) && isNum(scissorPrev) ? `、较上月${scissor >= scissorPrev ? "收窄" : "走阔"}` : ""}，社融 ${f(shrz)}%${isNum(shrz) && isNum(shrzPrev) ? (shrz > shrzPrev ? " 小幅回升" : shrz < shrzPrev ? " 继续回落" : " 持平") : ""}，DR007 ${f(dr007, 2)}%——<b>${CRED.concl.replace(/<\/?b>/g, "")}</b>`
    },
    {
      key: "policy", no: 7, title: "中美联动与国内政策前瞻 · 未来形势判断", horizon: "综合判断 · 中期",
      groups: [
        { title: "① 中美景气联动（外部约束）", stats: [
          stat("中国 PMI", f(pmi), isNum(pmi) ? (pmi >= 50 ? "扩张" : "收缩") : "—", isNum(pmi) ? toneOf(pmi >= 50) : null),
          stat("美国 ISM PMI", f(uspmi), isNum(uspmi) ? (uspmi >= 50 ? "扩张" : "收缩") : "—", isNum(uspmi) ? toneOf(uspmi >= 50) : null),
          stat("美元指数", f(dxy), "强美元 = 人民币 / 外资压力")
        ] },
        { title: "② 中美货币政策错位", stats: [
          stat("中美政策方向", mismatch ? "外紧内松" : fedCycle === "cutting" ? "内外偏松" : "需观察", `外部：${FED.nm} · ${cnDirTxt}`, mismatch ? "warn" : fedCycle === "cutting" ? "ok" : null),
          stat("国内利率趋势", `10Y ${b10Trend < 0 ? "↓" : "↑"} / DR007 ${drTrend < 0 ? "↓" : "↑"}`, `10Y ${f(bond10, 2)}% · DR007 ${f(dr007, 2)}%`, b10Trend < 0 ? "ok" : "danger"),
          stat("降息可持续性", SUS.nm, "汇率 · 通胀 · 息差 三大约束", SUS.tone)
        ] }
      ],
      checks: [
        { label: "汇率约束", value: `DXY ${f(dxy)}`, verdict: fxConstraint ? "强美元 · 制约降息" : "美元偏弱 · 不构成约束", tone: fxConstraint ? "danger" : "ok" },
        { label: "通胀空间", value: `CPI ${f(cpi)}%`, verdict: inflConstraint ? "低通胀 · 留出降息空间" : "通胀抬头 · 压缩空间", tone: inflConstraint ? "ok" : "danger" },
        { label: "利率位置", value: `10Y ${f(bond10, 2)}%`, verdict: rateLow ? "已低位 · 进一步空间有限" : "仍有下行空间", tone: rateLow ? "danger" : "ok" }
      ],
      table: { head: ["情形", "对国内流动性与 A 股的含义"], rows: [
        [{ v: "外围加息 + 国内降息", c: "neg" }, { v: "外紧内松，流动性托底有余但受汇率掣肘，结构行情", c: "pos" }],
        [{ v: "外围转向降息 + 国内降息", c: "beat" }, { v: "内外同宽，流动性 + 风险偏好共振，全面行情概率升", c: "beat" }],
        [{ v: "国内降息不可持续（汇率破位）", c: "neg" }, { v: "宽松预期落空，成长杀估值，需转向防守", c: "neg" }]
      ] },
      note: `<b>A 股不是孤岛——美国景气与美联储方向，通过汇率、外资、风险偏好三条渠道传导进来。</b>当前中国 PMI ${f(pmi)}${isNum(pmi) ? `（${pmi >= 50 ? "扩张" : "收缩"}）` : ""}、美国 ISM ${f(uspmi)}${isNum(uspmi) ? `（${uspmi >= 50 ? "扩张" : "收缩"}）` : ""}、美元指数 ${f(dxy)}${cnUs ? `，呈「<b>${cnUs}</b>」格局` : ""}。<b>核心是中美货币政策的相对位置：外围（美联储）${FED.nm}，国内（10Y / DR007）${cnDir === "easing" ? "在降息宽松" : cnDir === "tightening" ? "在收紧" : "维持稳定"}。</b>${SUS.txt}综合来看，${liq.txt} <b>判断降息能否持续，盯住三个信号：美元指数是否继续走强、CPI 是否转向回升、以及 10Y 国债是否跌破前低。</b>`
    }
  ];

  const stages = (list, cur) => list.map(([key, t]) => ({ key, t, on: key === cur }));
  const cycleCards = [
    { key: "inventory", horizon: "短 · 3-4 年", name: "库存周期", value: INV.nm, tone: INV.tone, sub: `${INV.sub} · 盈利底定位`,
      stages: stages([["passive_destock", "被动去库"], ["active_restock", "主动补库"], ["passive_restock", "被动补库"], ["active_destock", "主动去库"]], invPhase) },
    { key: "credit", horizon: "中 · 3-4 年", name: "信用周期", value: CRED.nm, tone: CRED.tone, sub: "社融 × 剪刀差 · 大盘拐点",
      stages: stages([["wide_credit", "宽信用"], ["wide_money", "宽货币"], ["struct", "紧信用"], ["tight", "紧沉淀"]], credPhase) },
    { key: "clock", horizon: "中 · 3-4 年", name: "美林时钟", value: CLOCK.nm, tone: CLOCK.tone, sub: `${CLOCK.zone}`,
      quad: [["stagflation", "滞胀"], ["overheat", "过热"], ["recession", "衰退"], ["recovery", "复苏"]].map(([key, t]) => ({ key, t, on: key === clock })) },
    { key: "fed", horizon: "中 · 3-4 年", name: "美联储周期", value: FED.nm, tone: FED.tone, sub: `联邦利率 ${f(fed, 2)}% · 期限利差 ${f(term, 2)} pct`, spark: tail(fedList, 24) },
    { key: "kondratieff", horizon: "长 · 50-60 年", name: "康波周期", value: "萧条→回升", tone: "warn", sub: "第五轮萧条尾段 · 技术孕育",
      stages: stages([["recovery", "回升"], ["prosperity", "繁荣"], ["recession", "衰退"], ["depression", "萧条"]], kond), gold: true }
  ];
  const econCards = [
    { horizon: "短", name: "制造业 PMI", value: f(pmi), unit: "", tone: isNum(pmi) ? toneOf(pmi >= 50) : null, sub: `${isNum(pmi) ? (pmi >= 50 ? "荣枯线上" : "荣枯线下") : "—"} · 前值 ${f(pmiPrev)}`, spark: tail(get("pmi"), 36) },
    { horizon: "短", name: "M1-M2 剪刀差", value: f(scissor), unit: "pct", tone: toneOf(scissorUp), sub: `前值 ${f(scissorPrev)} · ${scissorUp ? "收窄改善" : "走阔恶化"}`, spark: tail(scissorList, 36) },
    { horizon: "短", name: "社融存量同比", value: f(shrz), unit: "%", tone: null, sub: `信用扩张 · 前值 ${f(shrzPrev)}`, spark: tail(get("sf"), 36) },
    { horizon: "短", name: "PPI 同比", value: f(ppi), unit: "%", tone: isNum(ppi) ? toneOf(ppi >= 0) : null, sub: isNum(ppi) ? `企业盈利 · 前值 ${f(ppiPrev)} · ${ppi >= 0 ? "工业品涨价" : "工业品通缩"}` : "数据待更新", spark: tail(get("ppi"), 36) },
    { horizon: "中", name: "10Y 国债收益率", value: f(bond10, 2), unit: "%", tone: null, sub: `无风险利率 · 前值 ${f(bond10Prev, 2)} · ${isNum(bond10) && bond10 < 2 ? "低位 · 股债性价比高" : "中枢抬升"}`, spark: tail(get("cn10"), 36) },
    { horizon: "中", name: "美元指数 DXY", value: f(dxy), unit: "", tone: null, sub: `美 CPI ${f(uscpi)}% · 美 PMI ${f(uspmi)}`, spark: tail(get("dxy"), 36) }
  ];
  const links = [
    { name: "与市场温度", text: `宏观定的是中期「仓位天花板（美林时钟 + 美联储）」，温度看的是「当日仓位」。本页给的天花板为 <b>${VERDICT.ceiling}</b>，具体几成看市场温度。` },
    { name: "与板块轮动", text: `${CLOCK.nm}期对应 ${clock === "recovery" ? "成长 + 顺周期双主线" : clock === "stagflation" ? "资源 + 高股息防守" : "结构性机会"}，可在板块轮动里优先关注对应方向。` },
    { name: "与期权波动率", text: `美联储${FED.nm}是全球波动之源，外部流动性收紧时，期权隐含波动率往往抬升，可结合期权波动率判断尾部风险。` }
  ];

  const months = Object.values(L).map((list) => list.at(-1)?.m).filter(Boolean).sort();
  return {
    meta: { generatedAt, month: months.at(-1) || null },
    verdict: { level, score, title: VERDICT.title, action: VERDICT.action, ceiling: VERDICT.ceiling },
    summary: { clock: CLOCK.nm, fed: FED.nm, inventory: INV.nm, credit: CRED.nm, liquidity: liq.nm },
    // 决策看板总览的「环境层」直接引用这份结果，保证两边一致
    decision: { score, level, clock: CLOCK.nm, clockAss: CLOCK.ass, fed: FED.nm, cnDirTxt, mismatch, pmi: r(pmi), ppi: r(ppi), bond10: r(bond10, 2) },
    cycleCards, econCards, links, modules
  };
}

export function summarizeBoard(board) {
  return { meta: board.meta, verdict: { level: board.verdict.level, score: board.verdict.score, title: board.verdict.title, ceiling: board.verdict.ceiling }, summary: board.summary };
}
