// @vitest-environment node
// 准点定时：Supabase Cron → /api/cron → GitHub 手动运行工作流。
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import handler, { authorized } from "../api/cron.js";
import { SCHEDULED_JOBS } from "../api/_lib/short-emotion/github.js";
import { duePlan } from "../api/_lib/short-emotion/schedule.js";

const root = resolve(import.meta.dirname, "..");
// 准点定时分散在几个迁移文件里（短线情绪与早报、午间看点），合起来看
const migration = ["20261023033000_cron_dispatch.sql", "20261023070000_noon_report_cron.sql", "20261023073220_evening_report_cron.sql", "20261105115544_short_emotion_final_close.sql", "20261113030000_daily_primary_backup_cron.sql", "20261116080000_qdii_daily_cron.sql", "20261119100000_second_wave_cron.sql", "20261130140000_gold_cron.sql", "20261201030000_events_cron.sql", "20261214160000_active_etf_cron.sql", "20261215040000_macro_cron.sql", "20261217010000_decision_cron.sql"]
  .map((name) => readFileSync(resolve(root, "supabase/migrations", name), "utf8")).join("\n");
const SECRET = "test-cron-secret";

function call({ method = "POST", query = {}, authorization } = {}) {
  return new Promise((resolvePromise) => {
    const res = {
      headers: {},
      statusCode: 200,
      setHeader(key, value) { this.headers[key] = value; },
      status(code) { this.statusCode = code; return this; },
      json(body) { resolvePromise({ status: this.statusCode, body, headers: this.headers }); return this; }
    };
    handler({ method, query, headers: authorization ? { authorization } : {} }, res);
  });
}

describe("/api/cron", () => {
  const realFetch = globalThis.fetch;
  let calls;
  let runs;
  let runsStatus;
  beforeEach(() => {
    calls = [];
    runs = [];
    runsStatus = 200;
    process.env.CRON_SECRET = SECRET;
    process.env.GITHUB_ACTIONS_TOKEN = "test-token";
    globalThis.fetch = async (url, options = {}) => {
      calls.push({ url: String(url), method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
      if (String(url).includes("/runs?")) return runsStatus === 200 ? Response.json({ workflow_runs: runs }) : new Response("boom", { status: runsStatus });
      return new Response(null, { status: 204 });
    };
  });
  const posts = () => calls.filter((item) => item.method === "POST");
  const run = (id, status) => ({ id, status, conclusion: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  afterEach(() => {
    globalThis.fetch = realFetch;
    delete process.env.CRON_SECRET;
    delete process.env.GITHUB_ACTIONS_TOKEN;
  });

  it("只接受 POST", async () => {
    const result = await call({ method: "GET", query: { job: "short-emotion" }, authorization: `Bearer ${SECRET}` });
    expect(result.status).toBe(405);
    expect(calls).toHaveLength(0);
  });

  it("没配置 CRON_SECRET 时不触发", async () => {
    delete process.env.CRON_SECRET;
    const result = await call({ query: { job: "short-emotion" }, authorization: "Bearer anything" });
    expect(result.status).toBe(501);
    expect(result.body.code).toBe("not_configured");
    expect(calls).toHaveLength(0);
  });

  it("密钥不对或没带密钥时拒绝", async () => {
    for (const authorization of [undefined, "Bearer wrong", SECRET, `Basic ${SECRET}`, `Bearer ${SECRET}x`]) {
      const result = await call({ query: { job: "short-emotion" }, authorization });
      expect(result.status).toBe(401);
    }
    expect(calls).toHaveLength(0);
    expect(authorized(`Bearer ${SECRET}`, null)).toBe(false);
  });

  it("短线情绪：按定时逻辑（force=false）手动运行 short-emotion.yml", async () => {
    const result = await call({ query: { job: "short-emotion" }, authorization: `Bearer ${SECRET}` });
    expect(result.status).toBe(202);
    expect(result.body).toMatchObject({ dispatched: true, job: "short-emotion", workflow: "short-emotion.yml" });
    expect(calls[0].url).toBe("https://api.github.com/repos/leemuweiuiux/ShortEmotion/actions/workflows/short-emotion.yml/runs?per_page=10");
    expect(posts()).toEqual([{
      url: "https://api.github.com/repos/leemuweiuiux/ShortEmotion/actions/workflows/short-emotion.yml/dispatches",
      method: "POST",
      body: { ref: "main", inputs: { target: "short-emotion", force: "false", market: "all" } }
    }]);
  });

  it("早报、午间、晚报：手动运行 morning-report.yml，带 edition 参数", async () => {
    for (const [job, edition] of [["morning-report", "morning"], ["noon-report", "noon"], ["evening-report", "evening"]]) {
      const result = await call({ query: { job }, authorization: `Bearer ${SECRET}` });
      expect(result.status).toBe(202);
      expect(result.body).toMatchObject({ dispatched: true, job, workflow: "morning-report.yml" });
    }
    expect(posts()).toEqual(["morning", "noon", "evening"].map((edition) => ({
      url: "https://api.github.com/repos/leemuweiuiux/ShortEmotion/actions/workflows/morning-report.yml/dispatches",
      method: "POST",
      body: { ref: "main", inputs: { edition } }
    })));
  });

  it("早报、午间看点触发时，短线情绪有一次在排队也跳过（不挤掉排队中的刷新）", async () => {
    runs = [run(9, "pending")];
    const result = await call({ query: { job: "noon-report" }, authorization: `Bearer ${SECRET}` });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ dispatched: false, reason: "busy" });
    expect(posts()).toHaveLength(0);
  });

  it("已有一次在排队（例如用户付了积分的刷新）时跳过，不把它挤掉", async () => {
    for (const status of ["queued", "pending", "waiting", "requested"]) {
      runs = [run(1, "completed"), run(9, status)];
      const result = await call({ query: { job: "short-emotion" }, authorization: `Bearer ${SECRET}` });
      expect(result.status).toBe(200);
      expect(result.body).toMatchObject({ dispatched: false, reason: "busy", run: { id: 9, status } });
    }
    expect(posts()).toHaveLength(0);
  });

  it("只有正在跑的任务时照常触发（排在它后面，不挤掉任何人）；查不到排队情况也照常触发", async () => {
    runs = [run(8, "in_progress")];
    expect((await call({ query: { job: "short-emotion" }, authorization: `Bearer ${SECRET}` })).status).toBe(202);
    runsStatus = 500;
    expect((await call({ query: { job: "short-emotion" }, authorization: `Bearer ${SECRET}` })).status).toBe(202);
    expect(posts()).toHaveLength(2);
  });

  it("未知任务返回 404，不调用 GitHub", async () => {
    for (const job of ["", "refresh", "constructor", "__proto__"]) {
      const result = await call({ query: { job }, authorization: `Bearer ${SECRET}` });
      expect(result.status).toBe(404);
    }
    expect(calls).toHaveLength(0);
  });

  it("GitHub 拒绝时返回 502", async () => {
    globalThis.fetch = async () => new Response("Bad credentials", { status: 401 });
    const result = await call({ query: { job: "short-emotion" }, authorization: `Bearer ${SECRET}` });
    expect(result.status).toBe(502);
  });
});

// ── Supabase 定时表 ──
function expandField(field, min, max) {
  if (field === "*") return Array.from({ length: max - min + 1 }, (_, i) => min + i);
  return field.split(",").flatMap((part) => {
    const [from, to = from] = part.split("-").map(Number);
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  });
}

/** 「m h * * dow」（UTC）→ 北京时间的「星期 HH:MM」列表 */
function beijingTimes(expression) {
  const [minute, hour, dom, month, dow] = expression.split(/\s+/);
  expect([dom, month]).toEqual(["*", "*"]);
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const times = [];
  for (const d of expandField(dow, 0, 6)) {
    for (const h of expandField(hour, 0, 23)) {
      for (const m of expandField(minute, 0, 59)) {
        const total = (d * 24 + h) * 60 + m + 8 * 60;
        const day = Math.floor(total / 1440) % 7;
        const clock = total % 1440;
        times.push(`${names[day]} ${String(Math.floor(clock / 60)).padStart(2, "0")}:${String(clock % 60).padStart(2, "0")}`);
      }
    }
  }
  return times;
}

const jobs = [...migration.matchAll(/select cron\.schedule\('([^']+)', '([^']+)', \$\$select private\.shortemotion_dispatch\('([^']+)'\)\$\$\);/g)]
  .map(([, name, expression, job]) => ({ name, expression, job }));
const triggersFor = (job) => jobs.filter((item) => item.job === job).flatMap((item) => beijingTimes(item.expression)).sort();
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];

describe("Supabase 准点定时表", () => {
  it("每个定时都指向已知任务、名称不重复", () => {
    expect(jobs.length).toBeGreaterThanOrEqual(4);
    expect(new Set(jobs.map((item) => item.name)).size).toBe(jobs.length);
    for (const item of jobs) expect(Object.keys(SCHEDULED_JOBS)).toContain(item.job);
  });

  it("短线情绪：北京时间工作日 09:02、09:32–11:32、13:02–15:02 每 30 分钟", () => {
    const daily = ["09:02", "09:32", "10:02", "10:32", "11:02", "11:32", "13:02", "13:32", "14:02", "14:32", "15:02", "15:35", "16:35"];
    expect(triggersFor("short-emotion")).toEqual(WEEKDAYS.flatMap((day) => daily.map((time) => `${day} ${time}`)).sort());
  });

  it("短线情绪：每次触发都有该跑的任务，schedule.js 里每个该跑的时段都有触发", () => {
    const monday = Date.parse("2026-10-26T00:00:00+08:00");
    const triggered = new Set(triggersFor("short-emotion").filter((time) => time.startsWith("Mon")).map((time) => time.slice(4)));
    for (const time of triggered) {
      const [h, m] = time.split(":").map(Number);
      expect(duePlan(new Date(monday + (h * 60 + m) * 60_000)).anyDue, time).toBe(true);
    }
    for (let slot = 0; slot < 1440; slot += 30) {
      const plan = duePlan(new Date(monday + (slot + 2) * 60_000));
      if (!plan.anyDue || plan.finalRefresh || plan.closeBackup) continue;
      const label = `${String(Math.floor(slot / 60)).padStart(2, "0")}:${String(slot % 60 + 2).padStart(2, "0")}`;
      expect(triggered.has(label), label).toBe(true);
    }
  });

  it("早报：北京时间周一至周五 06:50", () => {
    expect(triggersFor("morning-report")).toEqual(WEEKDAYS.map((day) => `${day} 06:50`).sort());
  });

  it("午间看点：北京时间周一至周五 11:40（上午 11:32 快照之后）", () => {
    expect(triggersFor("noon-report")).toEqual(WEEKDAYS.map((day) => `${day} 11:40`).sort());
  });

  it("晚报：北京时间周一至周五16:05", () => {
    expect(triggersFor("evening-report")).toEqual(WEEKDAYS.map(day => `${day} 16:05`).sort());
  });

  it("日频主取与备援：资金历史 17:20/18:20、ETF 次日 07:00 与 08:30、全球联动 08:10/08:40", () => {
    expect(triggersFor("sectorflow-history")).toEqual(WEEKDAYS.flatMap((day) => [`${day} 17:20`, `${day} 18:20`]).sort());
    expect(triggersFor("etf-flow-primary")).toEqual(["Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => `${day} 07:00`).sort());
    expect(triggersFor("etf-flow-backup")).toEqual(["Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => `${day} 08:30`).sort());
    expect(triggersFor("global-linkage")).toEqual(WEEKDAYS.map((day) => `${day} 08:10`).sort());
    expect(triggersFor("global-linkage-backup")).toEqual(WEEKDAYS.map((day) => `${day} 08:40`).sort());
  });

  it("QDII 限额：北京时间周一至周六 08:20 主取、09:00 备援", () => {
    const days = [...WEEKDAYS, "Sat"];
    expect(triggersFor("qdii-primary")).toEqual(days.map((day) => `${day} 08:20`).sort());
    expect(triggersFor("qdii-backup")).toEqual(days.map((day) => `${day} 09:00`).sort());
    expect(SCHEDULED_JOBS["qdii-backup"]).toEqual({ workflow: "qdii.yml", inputs: { slot: "backup" } });
  });

  it("题材二波：北京时间周一至周五 16:10 主取、18:10 备援，定时与手动运行取 main 的脚本", () => {
    expect(triggersFor("second-wave-primary")).toEqual(WEEKDAYS.map((day) => `${day} 16:10`).sort());
    expect(triggersFor("second-wave-backup")).toEqual(WEEKDAYS.map((day) => `${day} 18:10`).sort());
    expect(SCHEDULED_JOBS["second-wave-backup"]).toEqual({ workflow: "second-wave-exp.yml", inputs: { slot: "backup" } });
    const workflow = readFileSync(resolve(root, ".github/workflows/second-wave-exp.yml"), "utf8");
    expect(workflow).toContain("ref: ${{ github.event_name == 'push' && github.ref_name || 'main' }}");
  });

  it("主动ETF持仓：北京时间工作日 08:40 主取、09:10 备援", () => {
    expect(triggersFor("active-etf-primary")).toEqual(WEEKDAYS.map((day) => `${day} 08:40`).sort());
    expect(triggersFor("active-etf-backup")).toEqual(WEEKDAYS.map((day) => `${day} 09:10`).sort());
    expect(SCHEDULED_JOBS["active-etf-backup"]).toEqual({ workflow: "active-etf.yml", inputs: { slot: "backup" } });
  });

  it("宏观流动性：北京时间工作日 17:50 主取、19:20 备援，GitHub 定时后备当天已生成则跳过", () => {
    expect(triggersFor("macro-primary")).toEqual(WEEKDAYS.map((day) => `${day} 17:50`).sort());
    expect(triggersFor("macro-backup")).toEqual(WEEKDAYS.map((day) => `${day} 19:20`).sort());
    expect(SCHEDULED_JOBS["macro-backup"]).toEqual({ workflow: "macro.yml", inputs: { slot: "backup" } });
    const workflow = readFileSync(resolve(root, ".github/workflows/macro.yml"), "utf8");
    expect(workflow).toContain("github.event_name == 'schedule' || inputs.slot == 'backup'");
  });

  it("A股投资决策：北京时间工作日 15:40 主取、16:50 备援，Exp 15:45；GitHub 定时后备当天已生成则跳过", () => {
    expect(triggersFor("decision-primary")).toEqual(WEEKDAYS.map((day) => `${day} 15:40`).sort());
    expect(triggersFor("decision-backup")).toEqual(WEEKDAYS.map((day) => `${day} 16:50`).sort());
    expect(triggersFor("decision-exp-primary")).toEqual(WEEKDAYS.map((day) => `${day} 15:45`).sort());
    expect(SCHEDULED_JOBS["decision-backup"]).toEqual({ workflow: "decision.yml", inputs: { slot: "backup" } });
    expect(SCHEDULED_JOBS["decision-exp-primary"]).toEqual({ workflow: "decision.yml", inputs: { slot: "primary" }, ref: "exp" });
    const workflow = readFileSync(resolve(root, ".github/workflows/decision.yml"), "utf8");
    expect(workflow).toContain("github.event_name == 'schedule' || inputs.slot == 'backup'");
    expect(workflow).toContain("github.ref_name == 'main' && 'decision-data' || 'decision-exp-data'");
  });

  it("金价看板：北京时间周二至周六 07:50 主取、09:10 备援", () => {
    const days = ["Tue", "Wed", "Thu", "Fri", "Sat"];
    expect(triggersFor("gold-primary")).toEqual(days.map((day) => `${day} 07:50`).sort());
    expect(triggersFor("gold-backup")).toEqual(days.map((day) => `${day} 09:10`).sort());
    expect(SCHEDULED_JOBS["gold-backup"]).toEqual({ workflow: "gold.yml", inputs: { slot: "backup" } });
  });

  it("事件看板：北京时间周一至周五 16:20 主取、18:20 备援，定时取 main 的脚本", () => {
    expect(triggersFor("events-primary")).toEqual(WEEKDAYS.map((day) => `${day} 16:20`).sort());
    expect(triggersFor("events-backup")).toEqual(WEEKDAYS.map((day) => `${day} 18:20`).sort());
    expect(SCHEDULED_JOBS["events-backup"]).toEqual({ workflow: "events.yml", inputs: { slot: "backup" } });
    const workflow = readFileSync(resolve(root, ".github/workflows/events.yml"), "utf8");
    expect(workflow).toContain("ref: ${{ github.event_name == 'schedule' && 'main' || github.ref_name }}");
  });

  it("调用正式网址的 /api/cron，密钥从 Vault 读取、不写进仓库", () => {
    expect(migration).toContain("'https://www.lfjmwl.com/api/cron?job=' || p_job");
    expect(migration).toContain("vault.decrypted_secrets");
    expect(migration).toContain("revoke all on function private.shortemotion_dispatch(text) from public, anon, authenticated");
  });
});

describe("看点工作流", () => {
  it("手动运行带 edition；午间的备用定时 11:50、12:10 走午间脚本，其余走早报", () => {
    const workflow = readFileSync(resolve(root, ".github/workflows/morning-report.yml"), "utf8");
    expect(workflow).toContain("edition:");
    for (const cron of ["50 22 * * 0-4", "10,30 23 * * 0-4", "50 3 * * 1-5", "10 4 * * 1-5"]) expect(workflow).toContain(`cron: '${cron}'`);
    expect(workflow).toContain("(github.event.schedule == '50 3 * * 1-5' || github.event.schedule == '10 4 * * 1-5') && 'noon'");
    expect(workflow).toContain("scripts/morning-report/generate-noon.mjs");
  });
  it("收评备用：16:15、16:35，以及 17:30、19:00（避开 16 点前后模型服务繁忙）都走收评脚本", () => {
    const workflow = readFileSync(resolve(root, ".github/workflows/morning-report.yml"), "utf8");
    for (const cron of ["15,35 8 * * 1-5", "30 9 * * 1-5", "0 11 * * 1-5"]) {
      expect(workflow).toContain(`cron: '${cron}'`);
      expect(workflow).toContain(`github.event.schedule == '${cron}'`);
    }
    expect(workflow).toMatch(/github\.event\.schedule == '0 11 \* \* 1-5'\) && 'evening'/);
  });
});

describe("工作流标题", () => {
  it("准点触发（force=false）不显示成某个市场的「刷新」", () => {
    const workflow = readFileSync(resolve(root, ".github/workflows/short-emotion.yml"), "utf8");
    expect(workflow).toContain("inputs.target == 'short-emotion' && inputs.force && format('short-emotion {0} refresh', inputs.market)");
  });
});
