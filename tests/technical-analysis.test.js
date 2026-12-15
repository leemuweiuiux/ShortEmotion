// 个股技术分析：算法移植（离线 WIND_MOCK 数据）与接口扣分（api/technical-analysis.js）。
// Supabase 的 points_* 函数用假的 fetch 模拟，规则与 supabase/migrations/20261021_points_analysis.sql 一致。
import { vi } from "vitest";

process.env.WIND_MOCK = "1";
const engine = await import("../api/_lib/technical-analysis/engine.js");
const wind = await import("../api/_lib/short-emotion/wind-client.js");
const session = await import("../api/_lib/session.js");
const { default: api, analysisConfigured, isAnalysisCurrent, isPreOpen, isTradingHours, lastCloseAt, latestCloseAt } = await import("../api/technical-analysis.js");

// 固定默认模拟时间在收盘后：避免 CI 在北京时间 09:30 刚开盘时分钟数据不足
// 触发预期内的日线降级，导致原本验证完整分析的测试受运行时间影响。
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-20T16:00:00+08:00"));
});
afterEach(() => vi.useRealTimers());

describe("个股技术分析算法（离线样本）", () => {
  beforeEach(() => engine.clearAnalysisCache());

  it("六位代码自动补交易所后缀；格式不对直接拒绝", () => {
    expect(engine.normalizeInput("603936")).toBe("603936.SH");
    expect(engine.normalizeInput("300986")).toBe("300986.SZ");
    expect(engine.normalizeInput("920001")).toBe("920001.BJ");
    expect(engine.normalizeInput("样本电子")).toBe("样本电子");
    expect(() => engine.normalizeInput("a")).toThrow("格式不正确");
    expect(() => engine.normalizeInput("")).toThrow("请输入");
  });

  it("主板股票：拉取五年分段历史，输出胜率、赔率与图表", async () => {
    wind.resetWindCallStats();
    const result = await engine.analyze("603936");
    expect(wind.windCallStats().total).toBe(15);
    expect(result).toMatchObject({ name: "样本电子", code: "603936.SH" });
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.finalDecision.winOdds).toMatch(/^胜率.+ · 赔率.+$/);
    expect(result.dims).toHaveLength(7);
    expect(result.history.scope).toMatch(/可用历史 · 1[23]\d{2} 根日 K/);
    expect(result.history.horizons.map((item) => item.days)).toEqual([5, 10, 20]);
    expect(result.daily).toHaveLength(120);
    expect(result.intraday.length).toBeGreaterThan(0);
    expect(result.market.map((item) => item[0])).toEqual(["样本电子", "上证指数", "深证成指"]);
    expect(result.surge.trigger).toBe(false);
  });

  it("创业板用创业板指作为历史基准，近期连续大涨时再取新闻与公告", async () => {
    wind.resetWindCallStats();
    const result = await engine.analyze("样本新材");
    expect(wind.windCallStats().total).toBe(20);
    expect(result.market.map((item) => item[0])).toContain("创业板指");
    expect(result.surge.trigger).toBe(true);
  });

  it("拆分超大日 K 回包，旧区间失败时保留近期完整分析", async () => {
    const original = wind.callWindTool;
    const calls = vi.spyOn(wind, "callWindTool").mockImplementation(async (server, tool, params, options) => {
      if (tool === "get_stock_kline" && params.begin_date === "2025-10-20" && params.end_date === "2026-10-20") {
        return { content: [{ type: "text", text: " ".repeat(75_000) }] };
      }
      if (tool === "get_stock_kline" && params.begin_date === "2024-10-20") {
        throw new wind.WindError("TIMEOUT", "旧区间超时");
      }
      return original(server, tool, params, options);
    });
    try {
      const result = await engine.analyze("603936");
      const ranges = calls.mock.calls.filter(([, tool]) => tool === "get_stock_kline").map(([, , params]) => params);
      expect(ranges).toHaveLength(4);
      expect(ranges[1].end_date).toBe(ranges[0].end_date);
      expect(ranges[2].begin_date).toBe(ranges[0].begin_date);
      expect(result.daily).toHaveLength(120);
      expect(result.history.scope).toMatch(/可用历史 · 2\d{2} 根日 K/);
      expect(result.score).toBeGreaterThanOrEqual(0);
    } finally {
      calls.mockRestore();
    }
  });

  it("近 120 根里有停牌日：剔除停牌日后仍输出完整评分", async () => {
    const original = wind.callWindTool;
    const suspended = [];
    const calls = vi.spyOn(wind, "callWindTool").mockImplementation(async (server, tool, params, options) => {
      const raw = await original(server, tool, params, options);
      if (tool !== "get_stock_kline" || params.end_date !== "2026-10-20") return raw;
      const payload = JSON.parse(raw.content[0].text);
      const names = payload.data.columns.map((c) => c.name);
      const at = (name) => names.indexOf(name);
      const rows = payload.data.rows;
      // 模拟停牌 5 天：价格停在前收、成交量为空（与 Wind issusp=1 的回包一致）
      for (let i = rows.length - 60; i < rows.length - 55; i++) {
        const prev = rows[i - 1][at("MATCH")];
        for (const col of ["OPEN", "MATCH", "HIGH", "LOW"]) rows[i][at(col)] = prev;
        rows[i][at("VOLUME")] = null;
        rows[i][at("TURNOVER")] = null;
        suspended.push(rows[i][at("TIME")]);
      }
      return { ...raw, content: [{ type: "text", text: JSON.stringify(payload) }] };
    });
    try {
      const result = await engine.analyze("603936");
      expect(result.partial).not.toBe(true);
      expect(result.score).toBeGreaterThanOrEqual(0);
      expect(result.dims).toHaveLength(7);
      expect(result.daily).toHaveLength(120);
      expect(result.daily.every((bar) => bar.v > 0)).toBe(true);
      expect(result.daily.some((bar) => suspended.includes(String(bar.t).slice(0, 10)))).toBe(false);
    } finally {
      calls.mockRestore();
    }
  });

  it("输出不标注数据来源", async () => {
    const text = JSON.stringify(await engine.analyze("688001"));
    expect(text).not.toMatch(/Wind|万得/);
  });

  it("认不出的股票抛 StockNotFoundError（不会扣分）", async () => {
    await expect(engine.resolveStock("999999")).rejects.toBeInstanceOf(engine.StockNotFoundError);
    await expect(engine.resolveStock("!!")).rejects.toBeInstanceOf(engine.InputError);
  });

  it("盘中分析标「盘中快照」，收盘后标「收盘」", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-10-20T10:30:00+08:00"));
      const live = await engine.analyze("603936");
      expect(live.intradaySnapshot).toBe(true);
      expect(live.date).toContain("盘中快照");
      engine.clearAnalysisCache();
      vi.setSystemTime(new Date("2026-10-20T16:00:00+08:00"));
      const closed = await engine.analyze("603936");
      expect(closed.intradaySnapshot).toBe(false);
      expect(closed.date).toBe("2026-10-20 15:00 · 收盘");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("盘前数据容错", () => {
  afterEach(() => { delete process.env.WIND_MOCK_EMPTY_QUOTE; engine.clearAnalysisCache(); });
  it("分时为空时仍计算日线赔率与相对强弱，不伪造分时或综合胜率", async () => {
    process.env.WIND_MOCK_EMPTY_QUOTE = "1";
    engine.clearAnalysisCache();
    const result = await engine.analyze("603936");
    expect(result.partial).toBe(true);
    expect(result.dataMode).toBe("daily_only");
    expect(result.intraday).toEqual([]);
    expect(result.daily.length).toBeGreaterThanOrEqual(20);
    expect(result.score).toBeNull();
    expect(result.opportunityScore).toBeNull();
    expect(result.availability.odds).toBe(true);
    expect(Number(result.rr)).toBeGreaterThan(0);
    expect(result.dataWarnings).toEqual([]);
    expect(result.referenceDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("关键价位：来源标注与补充参考（原算法数值不变）", () => {
  const bar = (time, high, low = high - 1, close = high - 0.5) => ({ time, high, low, close });

  it("每个关键价位都标出来源", async () => {
    engine.clearAnalysisCache();
    const result = await engine.analyze("603936");
    const sources = Object.fromEntries(result.levels.map(([label, , , source]) => [label, source]));
    expect(sources["日内防守"]).toBe("今日最低");
    expect(sources["平台上沿"]).toMatch(/前20日最高|今日最高/);
    for (const label of ["波段压力", "再确认位", "修复位", "结构失效"]) expect(sources[label], label).toBeTruthy();
    expect(sources["当前价"]).toBe("");
  });

  it("创新高：赔率照原算法，补充压力限定在实际返回区间", async () => {
    engine.clearAnalysisCache();
    const result = await engine.analyze("样本新材"); // 离线样本：近 3 日连续大涨、收在最高价
    expect(result.buyValue.upsidePct).toBe(0);
    expect(result.buyValue.noRecentPressure).toBe(true);
    expect(result.buyValue.pressureNote).toBe("上方无近120日压力");
    expect(result.supplements[0].note).toContain("可用历史");
    expect(result.supplements[0].note).not.toContain("近6年");
    expect(Number(result.supplements[0].value)).toBeGreaterThan(result.price);
  });

  it("可用区间都在新高：按 现价 + 2 倍 14 日平均波幅 推算", async () => {
    engine.clearAnalysisCache();
    const result = await engine.analyze("样本新高");
    expect(result.supplements[0]).toMatchObject({ label: "波动推算", note: expect.stringContaining("可用历史无更高价位") });
    expect(Number(result.supplements[0].value)).toBeGreaterThan(result.price);
  });

  it("历史前高取波段高点：现价上方最近的一个，不含今天", () => {
    const rows = [bar("2021-01-01", 10), bar("2021-01-02", 12), bar("2021-01-03", 9), bar("2021-01-04", 11), bar("2021-01-05", 15), bar("2021-01-06", 8), bar("2021-01-07", 16)];
    expect(engine.swingHighs(rows, 1).map((row) => row.high)).toEqual([12, 15, 16]);
    // 默认前后各 5 根：12 旁边有更高的 15，不算前高
    expect(engine.nearestHistoricalHigh(rows, 11).high).toBe(15);
    expect(engine.nearestHistoricalHigh(rows, 15)).toBeNull(); // 16 是今天，不算
  });

  it("平均真实波幅（ATR）含跳空", () => {
    const rows = [bar("d1", 10, 9, 9.5), bar("d2", 11, 9.8, 10.5), bar("d3", 10.8, 10, 10.2)];
    expect(engine.averageTrueRange(rows, 2)).toBeCloseTo((1.5 + 0.8) / 2);
  });

  it("波段压力取自布林上轨且离现价不到 2%：补下一档压力", () => {
    const highSources = [[10.4, "前20日最高"], [11, "前60日最高"], [12, "近120日最高"]];
    expect(engine.pressureSupplements({ price: 10, target: 10.1, targetSource: "布林上轨", highSources })).toEqual([{ label: "下一档压力", value: "10.40", note: "前20日最高" }]);
    expect(engine.pressureSupplements({ price: 10, target: 10.5, targetSource: "布林上轨", highSources })).toEqual([]); // 离现价 5%，不补
    expect(engine.pressureSupplements({ price: 10, target: 10.1, targetSource: "前20日最高", highSources })).toEqual([]);
  });
});

// ── 接口：登录 + 积分 ──
const SUPABASE = "https://awrpzbxdhrwbweskgipj.supabase.co";
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const TOKEN = `${b64({ alg: "ES256" })}.${b64({ sub: "user-1", email: "u@example.com", exp: 4102444800 })}.sig`;
const TOKEN_B = `${b64({ alg: "ES256" })}.${b64({ sub: "user-2", email: "b@example.com", exp: 4102444800 })}.sig`;
const COOKIE = `${session.ACCESS_COOKIE}=${TOKEN}; ${session.REFRESH_COOKIE}=rt`;

let account;
let ledger;
let history;
let accounts;
let access;
let sharedResults;

/** 与 SQL 同样规则的内存版积分账户（只含本接口用到的函数）。 */
function rpc(name, args, userId = "user-1") {
  account = accounts.get(userId);
  if (!account) {
    account = { balance: 50, unlimited: false };
    accounts.set(userId, account);
    ledger.push({ id: 1, kind: "signup", delta: 50, balance_after: 50 });
  }
  const change = (kind, delta, ref = null, note = null) => {
    account.balance += delta;
    const row = { id: ledger.length + 1, kind, delta, balance_after: account.balance, ref, note };
    ledger.push(row);
    return row.id;
  };
  switch (name) {
    case "points_status": return { balance: account.balance, unlimited: account.unlimited, signedToday: false, unlockUntil: null };
    case "points_charge_analysis": {
      const cost = account.unlimited ? 0 : 10;
      if (account.balance < cost) return { ok: false, reason: "insufficient", balance: account.balance };
      return { ok: true, ledgerId: change("analysis", cost ? -cost : 0, null, args.p_note), balance: account.balance, charged: cost, unlimited: account.unlimited };
    }
    case "points_refund_analysis": {
      const row = ledger.find((item) => item.id === args.p_ledger_id && item.kind === "analysis");
      if (!row || row.delta >= 0 || ledger.some((item) => item.ref === row.id)) return { ok: false, balance: account.balance };
      change("analysis_refund", -row.delta, row.id, row.note);
      return { ok: true, balance: account.balance };
    }
    case "analysis_publish": {
      access.add(`${userId}:${args.p_code}`);
      sharedResults.set(args.p_code, { code: args.p_code, result: args.p_result, updatedAt: new Date().toISOString() });
      history.push({ user_id: userId, id: history.length + 1, code: args.p_code, name: args.p_name, result: args.p_result, created_at: "2026-10-21T02:39:00Z" });
      history = history.slice(-10);
      return history.at(-1).id;
    }
    case "analysis_recent": {
      const seen = new Set();
      return [...history].reverse().filter((row) => row.user_id === userId).filter((row) => !seen.has(row.code) && seen.add(row.code)).slice(0, args.p_limit)
        .map(({ id, code, name, created_at }) => ({ id, code, name, created_at }));
    }
    case "analysis_catalog": return [
      { code: "000001.SZ", name: "平台样本一", can_view: access.has(`${userId}:000001.SZ`), user_id: "other-user", id: 999, result: { private: true } },
      { code: "600000.SH", name: "平台样本二" },
      { code: "920001.BJ", name: "平台样本三" }
    ];
    case "analysis_shared": {
      return [...sharedResults.values()].find(row => access.has(`${userId}:${row.code}`) && [row.code, row.code.split(".")[0], row.result.name].includes(args.p_code)) || null;
    }
    case "analysis_get": {
      const row = history.find((item) => item.id === args.p_id && item.user_id === userId);
      return row ? { id: row.id, code: row.code, name: row.name, createdAt: row.created_at, result: row.result } : null;
    }
    default: throw new Error(name);
  }
}

function mockRes() {
  const res = { statusCode: 200, headers: {}, body: undefined };
  res.setHeader = (key, value) => { res.headers[key.toLowerCase()] = value; return res; };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}
async function call({ method = "POST", query = {}, body, cookie = COOKIE } = {}) {
  const res = mockRes();
  await api({ method, query, body, headers: { host: "www.lfjmwl.com", "x-forwarded-proto": "https", cookie } }, res);
  return res;
}

describe("个股技术分析接口：每次扣 10 积分", () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    process.env.SHORT_EMOTION_AUTH = "";
    process.env.WIND_MOCK = "1";
    engine.clearAnalysisCache();
    account = null;
    ledger = [];
    history = [];
    accounts = new Map();
    access = new Set();
    sharedResults = new Map();
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      const href = String(url);
      if (href === `${SUPABASE}/auth/v1/user`) return Response.json({ id: options.headers?.Authorization === `Bearer ${TOKEN_B}` ? "user-2" : "user-1", email: "u@example.com" });
      if (href.startsWith(`${SUPABASE}/rest/v1/rpc/`)) return Response.json(rpc(href.split("/").pop(), JSON.parse(options.body || "{}"), options.headers?.Authorization === `Bearer ${TOKEN_B}` ? "user-2" : "user-1"));
      throw new Error(`unexpected fetch ${href}`);
    });
  });
  afterEach(() => {
    process.env.SHORT_EMOTION_AUTH = "off";
    delete process.env.WIND_MOCK_EMPTY_QUOTE;
    globalThis.fetch = realFetch;
  });

  it("分时缺失仍按10积分生成并保存报告，当日查看不重复扣分", async () => {
    process.env.WIND_MOCK_EMPTY_QUOTE = "1";
    const res = await call({body:{q:"603936"}});
    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.partial).toBe(true);
    expect(res.body.charged).toBe(10);
    expect(res.body.balance).toBe(40);
    expect(res.body.data.dataMode).toBe("daily_only");
    expect(history).toHaveLength(1);
    expect(ledger.filter(item=>item.kind==="analysis")).toHaveLength(1);
    const viewed = await call({body:{q:"603936"}});
    expect(viewed.body).toMatchObject({viewed:true,partial:true,charged:0,balance:40});
    const refreshed = await call({body:{q:"603936",refresh:true}});
    expect(refreshed.body).toMatchObject({partial:true,charged:10,balance:30});
    expect(history).toHaveLength(2);
    expect(ledger.filter(item=>item.kind==="analysis_refund")).toHaveLength(0);
  });

  it("免费分析返回服务器实际次数，达到上限不再发起行情查询", async () => {
    vi.resetModules();
    vi.stubEnv("SE_POINTS_MODE", "");
    try {
      const { default: freeApi } = await import("../api/technical-analysis.js");
      const fetchRpc = globalThis.fetch;
      let used = 8;
      globalThis.fetch = vi.fn(async (url, options) => {
        if (url.endsWith("/points_analysis_quota")) return Response.json({used, balance:50, limit:10});
        if (url.endsWith("/points_charge_analysis_quota")) return Response.json({ok:true, used:10, limit:10, charged:0, ledgerId:2, balance:50});
        return fetchRpc(url, options);
      });
      const request = async () => {
        const res = mockRes();
        await freeApi({method:"POST", query:{}, body:{q:"603936",refresh:true}, headers:{host:"www.lfjmwl.com",cookie:COOKIE}}, res);
        return res;
      };
      vi.setSystemTime(new Date("2026-10-20T14:00:00+08:00"));
      expect((await request()).body).toMatchObject({ok:true, used:10, dailyLimit:10, charged:0});
      used = 10;
      const blocked = await request();
      expect(blocked.statusCode).toBe(429);
      expect(blocked.body).toMatchObject({code:"analysis_quota", used:10, dailyLimit:10, stage:"balance"});
      expect(history).toHaveLength(1);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("已获权的当日报告不因余额接口故障而不可读，也不再扣分", async () => {
    const first = await call({body:{q:"603936"}});
    expect(first.statusCode).toBe(200);
    const fetchRpc = globalThis.fetch;
    globalThis.fetch = vi.fn((url, options) => String(url).endsWith("/points_status")
      ? Promise.resolve(Response.json({message:"offline"}, {status:503})) : fetchRpc(url,options));
    const viewed = await call({body:{q:"603936"}});
    expect(viewed.body).toMatchObject({ viewed:true, charged:0, balance:null, data:{code:"603936.SH"} });
    expect(ledger.filter(row => row.kind === "analysis")).toHaveLength(1);
  });

  it("只接受本站页面发起", async () => {
    const res = mockRes();
    await api({ method: "POST", query: {}, body: { q: "603936" }, headers: { host: "www.lfjmwl.com", origin: "https://evil.example", "x-forwarded-proto": "https", cookie: COOKIE } }, res);
    expect(res.statusCode).toBe(403);
    expect(ledger.filter((row) => row.kind === "analysis")).toHaveLength(0);
  });

  it("未登录不能分析", async () => {
    expect((await call({ body: { q: "603936" }, cookie: "" })).statusCode).toBe(401);
  });

  it("分析成功扣 10 分，流水记下股票；同一支股票再分析一次照扣", async () => {
    vi.setSystemTime(new Date("2026-10-20T14:00:00+08:00")); // 盘中：「更新数据」才会重新取数
    const first = await call({ body: { q: "603936" } });
    expect(first.statusCode).toBe(200);
    expect(first.body).toMatchObject({ ok: true, charged: 10, balance: 40 });
    expect(first.body.data.code).toBe("603936.SH");
    const again = await call({ body: JSON.stringify({ q: "603936", refresh: true }) });
    expect(again.body).toMatchObject({ charged: 10, balance: 30 });
    expect(ledger.filter((row) => row.kind === "analysis").map((row) => row.note)).toEqual(["样本电子 603936.SH", "样本电子 603936.SH"]);
  });

  it("认不出股票、输入不合法：不扣分", async () => {
    const missing = await call({ body: { q: "999999" } });
    expect(missing.statusCode).toBe(404);
    expect(missing.body.error).toContain("未识别");
    expect((await call({ body: { q: "x" } })).statusCode).toBe(400);
    expect(ledger.filter((row) => row.kind === "analysis")).toHaveLength(0);
  });

  it("余额不足：不调用行情、不扣分，返回 402", async () => {
    rpc("points_status");
    account.balance = 9;
    wind.resetWindCallStats();
    const res = await call({ body: { q: "603936" } });
    expect(res.statusCode).toBe(402);
    expect(res.body).toMatchObject({ code: "insufficient_points", balance: 9, cost: 10 });
    expect(wind.windCallStats().total).toBe(0);
  });

  it("日 K 失败仍返回行情和分时，并按10积分保存报告", async () => {
    const res = await call({ body: { q: "样本故障" } }); // 离线样本：认得出，但取日 K 失败
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ partial: true, charged: 10, balance: 40 });
    expect(res.body.data.intraday.length).toBeGreaterThan(0);
    expect(res.body.data.daily).toEqual([]);
    expect(res.body.data.score).toBeNull();
    expect(history).toHaveLength(1);
    expect(ledger.map((row) => row.kind)).toEqual(["signup", "analysis"]);
  });

  it("分析成功后存进分析记录；最近分析同一支股票只留最新一次；按记录打开不扣分", async () => {
    vi.setSystemTime(new Date("2026-10-20T14:00:00+08:00")); // 盘中：「更新数据」才会重新取数
    const first = await call({ body: { q: "603936" } });
    expect(first.body.historyId).toBe(1);
    await call({ body: { q: "300986" } });
    const again = await call({ body: { q: "603936", refresh: true } });
    expect(again.body.recent.map((row) => row.code)).toEqual(["603936.SH", "300986.SZ"]);
    const config = await call({ method: "GET", query: { action: "config" } });
    expect(config.body.recent.map((row) => [row.name, row.code])).toEqual([["样本电子", "603936.SH"], ["样本新材", "300986.SZ"]]);
    const balance = account.balance;
    const opened = await call({ method: "GET", query: { action: "result", id: String(again.body.historyId) } });
    expect(opened.body).toMatchObject({ ok: true, analyzedAt: new Date().toISOString() });
    expect(opened.body.data.code).toBe("603936.SH");
    expect(account.balance).toBe(balance); // 不扣分
    expect((await call({ method: "GET", query: { action: "result", id: "999" } })).statusCode).toBe(404);
    expect((await call({ method: "GET", query: { action: "result", id: "x" } })).statusCode).toBe(404);
  });

  it("认不出股票不会存进分析记录", async () => {
    await call({ body: { q: "999999" } });
    expect(history).toHaveLength(0);
  });

  it("首页获取全平台最新查询，与个人历史分开且不暴露其他人的记录", async () => {
    await call({ body: { q: "603936" } });
    const balance = account.balance;
    wind.resetWindCallStats();
    const response = await call({ method: "GET", query: { action: "config", latest: "1" } });
    expect(response.body.recent.map((row) => row.code)).toEqual(["603936.SH"]);
    expect(response.body.latest).toEqual([
      { code: "000001.SZ", name: "平台样本一", canView: false },
      { code: "600000.SH", name: "平台样本二", canView: false },
      { code: "920001.BJ", name: "平台样本三", canView: false }
    ]);
    expect(account.balance).toBe(balance);
    expect(wind.windCallStats().total).toBe(0);
    expect((await call({ method: "GET", query: { action: "config" } })).body).not.toHaveProperty("latest");
  });

  it("平台最新查询读取失败不会影响个人历史与分析配置", async () => {
    const fetchRpc = globalThis.fetch;
    globalThis.fetch = vi.fn((url, options) => String(url).endsWith("/analysis_catalog")
      ? Promise.resolve(Response.json({ message: "not available" }, { status: 503 })) : fetchRpc(url, options));
    const response = await call({ method: "GET", query: { action: "config", latest: "1" } });
    expect(response.statusCode).toBe(200);
    expect(response.body).toMatchObject({ configured: true, cost: 10, recent: [], latest: [] });
  });

  it.each([false, true])("平台 pill：其他人查询过的股票，当前用户仍须扣 10 分（已有其他查询：%s）", async (hasOtherQuery) => {
    if (hasOtherQuery) await call({ body: { q: "300986" } });
    const fetchRpc = globalThis.fetch;
    globalThis.fetch = vi.fn((url, options) => String(url).endsWith("/analysis_catalog")
      ? Promise.resolve(Response.json([{ code: "603936.SH", name: "样本电子", id: 999, user_id: "other-user" }])) : fetchRpc(url, options));
    const config = await call({ method: "GET", query: { action: "config", latest: "1" } });
    expect(config.body.latest).toEqual([{ code: "603936.SH", name: "样本电子", canView: false }]);
    expect((await call({ method: "GET", query: { action: "result", id: "999" } })).statusCode).toBe(404);
    const before = account.balance;
    const result = await call({ body: { q: config.body.latest[0].code } });
    expect(result.body).toMatchObject({ ok: true, charged: 10, balance: before - 10 });
  });

  it("A 支付查询，B 支付更新，A 免费看到 B 的最新结果，再更新需付费", async () => {
    vi.setSystemTime(new Date("2026-10-20T14:00:00+08:00")); // 盘中：「更新数据」才会重新取数
    const first = await call({ body: { q: "603936" } });
    expect(first.body.charged).toBe(10);
    const cookieB = `${session.ACCESS_COOKIE}=${TOKEN_B}; ${session.REFRESH_COOKIE}=rt`;
    expect((await call({ method: "GET", query: { action: "result", code: "603936.SH" }, cookie: cookieB })).statusCode).toBe(402);
    const b = await call({ body: { q: "603936" }, cookie: cookieB });
    expect(b.body).toMatchObject({ ok: true, charged: 10, balance: 40 });
    sharedResults.get("603936.SH").result = { ...b.body.data, marker: "B-time2" };
    const ledgerCount = ledger.length;
    const viewed = await call({ method: "GET", query: { action: "result", code: "603936.SH" } });
    expect(viewed.body.data.marker).toBe("B-time2");
    expect(ledger.length).toBe(ledgerCount);
    wind.resetWindCallStats();
    const searchAgain = await call({ body: { q: "603936" } });
    expect(searchAgain.body).toMatchObject({ viewed: true, charged: 0, balance: 40 });
    expect(searchAgain.body.data.marker).toBe("B-time2");
    expect(wind.windCallStats().total).toBe(0);
    const updated = await call({ body: { q: "603936", refresh: true } });
    expect(updated.body).toMatchObject({ charged: 10, balance: 30 });
    expect(wind.windCallStats().total).toBeGreaterThan(0);
  });

  it("已经有查看权时，余额为 0 仍可免费查看，但不能更新", async () => {
    vi.setSystemTime(new Date("2026-10-20T14:00:00+08:00")); // 盘中：「更新数据」才会重新取数
    await call({ body: { q: "603936" } });
    account.balance = 0;
    const viewed = await call({ body: { q: "603936" } });
    expect(viewed.body).toMatchObject({ viewed: true, charged: 0, balance: 0 });
    expect((await call({ body: { q: "603936", refresh: true } })).statusCode).toBe(402);
  });

  it("跨日进入先标记过期，普通查询自动更新；当天再次进入直接复用", async () => {
    await call({ body: { q: "603936" } });
    const record = sharedResults.get("603936.SH");
    record.updatedAt = "2026-10-19T08:00:00Z";
    const balance = account.balance;
    const viewed = await call({ method: "GET", query: { action: "result", code: "603936.SH" } });
    expect(viewed.body.needsRefresh).toBe(true);
    expect(account.balance).toBe(balance);
    wind.resetWindCallStats();
    const updated = await call({ body: { q: "603936" } });
    expect(updated.body).toMatchObject({ ok: true, charged: 10, balance: balance - 10 });
    expect(wind.windCallStats().total).toBeGreaterThan(0);
    wind.resetWindCallStats();
    const today = await call({ body: { q: "603936" } });
    expect(today.body).toMatchObject({ viewed: true, charged: 0, balance: balance - 10 });
    expect(wind.windCallStats().total).toBe(0);
    expect((await call({ method: "GET", query: { action: "result", code: "603936.SH" } })).body.needsRefresh).toBe(false);
  });

  it("9:15–9:30 开盘前沿用上一交易日收盘后的报告（含重新分析），不调用 Wind；9:30 后恢复更新", async () => {
    await call({ body: { q: "603936" } }); // 周二 16:00 收盘后生成
    const balance = account.balance;
    vi.setSystemTime(new Date("2026-10-21T09:20:00+08:00"));
    expect((await call({ method: "GET", query: { action: "result", code: "603936.SH" } })).body.needsRefresh).toBe(false);
    wind.resetWindCallStats();
    for (const body of [{ q: "603936" }, { q: "603936", refresh: true }]) {
      const res = await call({ body });
      expect(res.body).toMatchObject({ viewed: true, offHours: true, charged: 0, balance });
    }
    expect(wind.windCallStats().total).toBe(0);
    sharedResults.get("603936.SH").updatedAt = "2026-10-20T06:00:00Z"; // 周二 14:00 的盘中报告不算收盘数据
    expect((await call({ body: { q: "603936" } })).body.offHours).toBeUndefined();
    vi.setSystemTime(new Date("2026-10-21T09:31:00+08:00"));
    sharedResults.get("603936.SH").updatedAt = "2026-10-20T08:00:00Z";
    const opened = await call({ body: { q: "603936" } });
    expect(opened.body.offHours).toBeUndefined();
    expect(opened.body.viewed).toBeUndefined();
  });

  it("收盘后当天的盘中快照算过期、改取收盘版；周末沿用周五收盘后的报告（含重新分析）", async () => {
    vi.setSystemTime(new Date("2026-10-23T10:30:00+08:00")); // 周五盘中
    await call({ body: { q: "603936" } });
    vi.setSystemTime(new Date("2026-10-23T15:45:00+08:00"));
    expect((await call({ method: "GET", query: { action: "result", code: "603936.SH" } })).body.needsRefresh).toBe(true);
    wind.resetWindCallStats();
    const closed = await call({ body: { q: "603936" } });
    expect(closed.body.viewed).toBeUndefined();
    expect(wind.windCallStats().total).toBeGreaterThan(0);
    const balance = account.balance;
    vi.setSystemTime(new Date("2026-10-24T11:00:00+08:00")); // 周六
    expect((await call({ method: "GET", query: { action: "result", code: "603936.SH" } })).body.needsRefresh).toBe(false);
    wind.resetWindCallStats();
    for (const body of [{ q: "603936" }, { q: "603936", refresh: true }]) {
      expect((await call({ body })).body).toMatchObject({ viewed: true, offHours: true, charged: 0, balance });
    }
    expect(wind.windCallStats().total).toBe(0);
    sharedResults.get("603936.SH").result.partial = true; // 部分结果在非交易时段仍允许重算
    expect((await call({ body: { q: "603936", refresh: true } })).body.offHours).toBeUndefined();
  });

  it("开盘前时段与上一收盘时间按北京时间、跳过周末", () => {
    expect(isPreOpen(new Date("2026-10-21T09:14:59+08:00"))).toBe(false);
    expect(isPreOpen(new Date("2026-10-21T09:15:00+08:00"))).toBe(true);
    expect(isPreOpen(new Date("2026-10-21T09:29:59+08:00"))).toBe(true);
    expect(isPreOpen(new Date("2026-10-21T09:30:00+08:00"))).toBe(false);
    expect(isPreOpen(new Date("2026-10-24T09:20:00+08:00"))).toBe(false); // 周六
    expect(lastCloseAt(new Date("2026-10-26T09:20:00+08:00")).toISOString()).toBe("2026-10-23T07:00:00.000Z"); // 周一 → 上周五 15:00
    expect(latestCloseAt(new Date("2026-10-21T15:00:00+08:00")).toISOString()).toBe("2026-10-21T07:00:00.000Z"); // 周三收盘后 → 当天 15:00
    expect(latestCloseAt(new Date("2026-10-21T14:59:00+08:00")).toISOString()).toBe("2026-10-20T07:00:00.000Z");
    expect(latestCloseAt(new Date("2026-10-25T20:00:00+08:00")).toISOString()).toBe("2026-10-23T07:00:00.000Z"); // 周日 → 周五
    expect(isTradingHours(new Date("2026-10-21T09:29:59+08:00"))).toBe(false);
    expect(isTradingHours(new Date("2026-10-21T12:00:00+08:00"))).toBe(true); // 午休仍按盘中
    expect(isTradingHours(new Date("2026-10-21T15:00:00+08:00"))).toBe(false);
  });

  it("跨日自动更新失败退款，旧报告仍可读且仍标为过期", async () => {
    await call({ body: { q: "603936" } });
    const old = sharedResults.get("603936.SH");
    old.updatedAt = "2026-10-19T08:00:00Z";
    const balance = account.balance;
    const fetchRpc = globalThis.fetch;
    globalThis.fetch = vi.fn((url, options) => String(url).endsWith("/analysis_publish")
      ? Promise.resolve(Response.json({ message: "publish failed" }, { status: 503 })) : fetchRpc(url, options));
    const failed = await call({ body: { q: "603936" } });
    expect(failed.body).toMatchObject({ refunded: true, stage: "save_report", charged: false });
    expect(account.balance).toBe(balance);
    expect(failed.body.fallback).toEqual({ data: old.result, analyzedAt: old.updatedAt });
    expect(sharedResults.get("603936.SH")).toBe(old);
    expect((await call({ method: "GET", query: { action: "result", code: "603936.SH" } })).body.needsRefresh).toBe(true);
  });

  it("同一用户同时从代码及带交易所代码更新，只执行一次取数扣费", async () => {
    const [a,b] = await Promise.all([call({ body: { q: "603936" } }), call({ body: { q: "603936.SH" } })]);
    expect(a.statusCode).toBe(200); expect(b.statusCode).toBe(200);
    expect(a.body.historyId).toBe(b.body.historyId);
    expect(ledger.filter(row => row.kind === "analysis")).toHaveLength(1);
    expect(history).toHaveLength(1);
  });

  it("结果发布失败会退回积分，不发放查看权", async () => {
    const fetchRpc = globalThis.fetch;
    globalThis.fetch = vi.fn((url, options) => String(url).endsWith("/analysis_publish")
      ? Promise.resolve(Response.json({ message: "publish failed" }, { status: 503 })) : fetchRpc(url, options));
    const response = await call({ body: { q: "603936" } });
    expect(response.body).toMatchObject({ refunded: true, balance: 50 });
    expect(access.size).toBe(0);
    expect(sharedResults.size).toBe(0);
  });

  it("部分数据报告保存失败也退回10积分，不发放查看权", async () => {
    process.env.WIND_MOCK_EMPTY_QUOTE = "1";
    const fetchRpc = globalThis.fetch;
    globalThis.fetch = vi.fn((url, options) => String(url).endsWith("/analysis_publish")
      ? Promise.resolve(Response.json({message:"publish failed"},{status:503})) : fetchRpc(url,options));
    const response = await call({body:{q:"603936"}});
    expect(response.body).toMatchObject({refunded:true,charged:false,balance:50,stage:"save_report"});
    expect(ledger.filter(row=>row.kind==='analysis')).toHaveLength(1);
    expect(ledger.filter(row=>row.kind==='analysis_refund')).toHaveLength(1);
    expect(access.size).toBe(0);
    expect(history).toHaveLength(0);
  });

  it("不限额账号不扣分", async () => {
    rpc("points_status");
    account.unlimited = true;
    const res = await call({ body: { q: "603936" } });
    expect(res.body).toMatchObject({ ok: true, charged: 0, unlimited: true, balance: 50 });
  });

  it("没配置 Wind Key：返回未开通，不扣分", async () => {
    delete process.env.WIND_MOCK;
    expect(analysisConfigured({})).toBe(false);
    const res = await call({ body: { q: "603936" } });
    expect(res.statusCode).toBe(503);
    expect(res.body.code).toBe("not_configured");
    expect((await call({ method: "GET", query: { action: "config" } })).body).toMatchObject({ configured: false, cost: 10, balance: 50 });
    expect(ledger.filter((row) => row.kind === "analysis")).toHaveLength(0);
  });
});

// 按北京时间：盘中看当天开盘后生成，非交易时段看最近一次收盘后生成。
it("分析新鲜度按北京时间与交易时段；非法或缺失更新时间视为过期", () => {
  const now = new Date("2026-11-03T16:01:00Z"); // 周三 00:01，非交易时段
  expect(isAnalysisCurrent({ updatedAt: "2026-11-03T07:00:00Z" }, now)).toBe(true); // 周二 15:00 收盘后
  expect(isAnalysisCurrent({ updatedAt: "2026-11-03T06:59:59Z" }, now)).toBe(false); // 周二盘中
  const session = new Date("2026-11-04T02:00:00Z"); // 周三 10:00 盘中
  expect(isAnalysisCurrent({ updatedAt: "2026-11-04T01:30:00Z" }, session)).toBe(true);
  expect(isAnalysisCurrent({ updatedAt: "2026-11-04T01:00:00Z" }, session)).toBe(false); // 开盘前生成的是昨收数据
  expect(isAnalysisCurrent({ updatedAt: "bad" }, now)).toBe(false);
  expect(isAnalysisCurrent({}, now)).toBe(false);
});
