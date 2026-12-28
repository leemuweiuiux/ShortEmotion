// 「刷新」= 真实调用 Wind MCP：Vercel 通过 GitHub API 触发数据任务（short-emotion.yml 的手动运行），
// 任务在 GitHub Actions 里取 Wind 数据、写入 short-emotion-data 分支，页面轮询任务状态后读取新快照。
//
// 需要 Vercel 环境变量 GITHUB_ACTIONS_TOKEN（或 GITHUB_ACTION_TOKEN）：GitHub fine-grained token，只授权本仓库，
// 权限 Actions: Read and write、Contents: Read。未配置时刷新返回 not_configured。
const REPO = process.env.SHORT_EMOTION_REPO || "leemuweiuiux/ShortEmotion";
const WORKFLOW = "short-emotion.yml";
const DATA_BRANCH = "short-emotion-data";
const API = "https://api.github.com";

export function githubToken(env = process.env) {
  return String(env.GITHUB_ACTIONS_TOKEN || env.GITHUB_ACTION_TOKEN || "").trim() || null;
}

async function github(path, { method = "GET", body } = {}) {
  const token = githubToken();
  if (!token) throw Object.assign(new Error("刷新服务未配置（缺少 GITHUB_ACTIONS_TOKEN）"), { code: "not_configured", statusCode: 501 });
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "shortemotion",
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw Object.assign(new Error(`GitHub ${method} ${path.split("?")[0]} ${response.status}: ${text.slice(0, 160)}`), { statusCode: 502 });
  }
  return response.status === 204 ? null : response.json();
}

// 手动运行的标题里带市场（见工作流 run-name），据此找到自己那次任务。
const runTitle = (market) => `short-emotion ${market} refresh`;

function summarizeRun(run) {
  if (!run) return null;
  return {
    id: run.id,
    status: run.status, // queued | in_progress | completed
    conclusion: run.conclusion, // success | failure | cancelled | null
    createdAt: run.created_at,
    updatedAt: run.updated_at,
    startedAt: run.run_started_at || null
  };
}

/** 最近一次该市场的手动刷新任务。 */
export async function latestRefreshRun(market) {
  const payload = await github(`/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=15`);
  const run = (payload?.workflow_runs || []).find((item) => String(item.display_title || item.name || "").includes(runTitle(market)));
  return summarizeRun(run);
}

const ACTIVE = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);
// 同一市场 10 分钟内只触发一次手动刷新，多个用户同时点刷新时共用同一次更新，避免重复消耗 Wind 额度。
export const MIN_INTERVAL_MS = 10 * 60_000;

/**
 * 触发一次真实刷新；已有进行中或刚触发过的刷新时直接复用（不调用 charge）。
 * charge：真正触发前调用（扣积分），返回 { result, refund }；触发失败时调用 refund 退回。
 */
export async function requestRefresh(market, { charge } = {}) {
  const latest = await latestRefreshRun(market).catch(() => null);
  if (latest && ACTIVE.has(latest.status)) return { dispatched: false, reason: "running", run: latest };
  if (latest && Date.now() - Date.parse(latest.createdAt) < MIN_INTERVAL_MS) return { dispatched: false, reason: "recent", run: latest };
  const charged = charge ? await charge() : null;
  const requestedAt = new Date().toISOString();
  try {
    await github(`/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: "POST",
      body: { ref: "main", inputs: { target: "short-emotion", force: "true", market } }
    });
  } catch (error) {
    if (charged?.refund) await charged.refund().catch(() => {});
    throw error;
  }
  return { dispatched: true, requestedAt, run: null, ...(charged?.result || {}) };
}

// 准点定时（Supabase pg_cron → /api/cron）：GitHub 自带的 schedule 常晚 25–30 分钟，还会整次丢掉；
// 改由外部定时器按时调用本站接口，再走手动运行（workflow_dispatch，触发后立即排队）。
// short-emotion 用 force=false：与 GitHub 定时任务同一套逻辑，按 schedule.js 判断本时段跑什么，
// 同一个 30 分钟时段只调用一次 Wind，所以 GitHub 自带的定时任务可以留作备用，不会重复花额度。
const SEPARATE_WORKFLOWS = new Set(["etf-flow.yml", "global-linkage-exp.yml", "qdii.yml", "events.yml", "active-etf.yml", "macro.yml", "decision.yml"]);
export const SCHEDULED_JOBS = {
  "short-emotion": { workflow: WORKFLOW, inputs: { target: "short-emotion", force: "false", market: "all" } },
  "morning-report": { workflow: "morning-report.yml", inputs: { edition: "morning" } },
  "noon-report": { workflow: "morning-report.yml", inputs: { edition: "noon" } },
  "evening-report": { workflow: "morning-report.yml", inputs: { edition: "evening" } },
  // 日频数据主取 / 备援（2026-11-13）：全部改由 Supabase 准点触发，GitHub 自带定时只作最后后备
  "sectorflow-history": { workflow: WORKFLOW, inputs: { target: "sectorflow-history", force: "false", market: "all" } },
  "etf-flow-primary": { workflow: "etf-flow.yml", inputs: { slot: "primary" } },
  "etf-flow-backup": { workflow: "etf-flow.yml", inputs: { slot: "backup" } },
  "global-linkage": { workflow: "global-linkage-exp.yml", inputs: { slot: "primary" } },
  "global-linkage-backup": { workflow: "global-linkage-exp.yml", inputs: { slot: "backup" } },
  // QDII 限额（2026-11-16）：北京时间 08:20 主取、09:00 备援
  "qdii-primary": { workflow: "qdii.yml", inputs: { slot: "primary" } },
  "qdii-backup": { workflow: "qdii.yml", inputs: { slot: "backup" } },
  // 题材二波（2026-11-19，先上 Exp）：北京时间 16:10 主取、18:10 备援；工作流固定从 exp 分支取脚本
  "second-wave-primary": { workflow: "second-wave-exp.yml", inputs: { slot: "primary" } },
  "second-wave-backup": { workflow: "second-wave-exp.yml", inputs: { slot: "backup" } },
  // 金价看板（2026-11-30，先上 Exp）：COMEX 收盘后，北京时间周二至周六 07:50 主取、09:10 备援
  "gold-primary": { workflow: "gold.yml", inputs: { slot: "primary" } },
  "gold-backup": { workflow: "gold.yml", inputs: { slot: "backup" } },
  // 事件看板（2026-12-01 上主站）：北京时间工作日 16:20 主取、18:20 备援
  "events-primary": { workflow: "events.yml", inputs: { slot: "primary" } },
  "events-backup": { workflow: "events.yml", inputs: { slot: "backup" } },
  // 主动ETF持仓（2026-12-14）：申赎清单开盘前公布，北京时间工作日 08:40 主取、09:10 备援
  "active-etf-primary": { workflow: "active-etf.yml", inputs: { slot: "primary" } },
  "active-etf-backup": { workflow: "active-etf.yml", inputs: { slot: "backup" } },
  // 宏观流动性（2026-12-15）：月度数据，北京时间工作日 17:50 主取、19:20 备援
  "macro-primary": { workflow: "macro.yml", inputs: { slot: "primary" } },
  "macro-backup": { workflow: "macro.yml", inputs: { slot: "backup" } },
  // A股投资决策（2026-12-17）：收盘后，北京时间工作日 15:40 主取、16:50 备援；Exp 15:45 取一次（写 decision-exp-data）
  "decision-primary": { workflow: "decision.yml", inputs: { slot: "primary" } },
  "decision-backup": { workflow: "decision.yml", inputs: { slot: "backup" } },
  "decision-exp-primary": { workflow: "decision.yml", inputs: { slot: "primary" }, ref: "exp" }
};

// 排队中（还没开始跑）的状态。正在跑的（in_progress）不算：新任务排在它后面不会挤掉任何人。
const WAITING = new Set(["queued", "waiting", "requested", "pending"]);

/** 数据任务里正在排队的那一次（不分定时还是刷新）；没有返回 null。 */
export async function waitingDataRun() {
  const payload = await github(`/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?per_page=10`);
  return summarizeRun((payload?.workflow_runs || []).find((run) => WAITING.has(run.status)));
}

/**
 * 定时触发一个数据任务（不扣积分、不做 10 分钟去重，去重由任务自己按时段 / 按期完成）。
 * 已经有一次短线情绪在排队时跳过：两个工作流共用并发组，GitHub 只保留一个排队中的任务，
 * 再触发会把排队中的那次（可能是用户付了积分的刷新）取消掉。短线情绪排队的那次跑完同样会更新数据；
 * 早报 / 午间看点被跳过时由 GitHub 自带的备用定时补上。查不到排队情况时照常触发。
 */
export async function dispatchScheduled(job) {
  if (!Object.hasOwn(SCHEDULED_JOBS, job)) throw Object.assign(new Error(`未知任务：${job}`), { code: "unknown_job", statusCode: 404 });
  const { workflow, inputs, ref = "main" } = SCHEDULED_JOBS[job];
  // 短线情绪与看点共用数据分支的并发组；ETF、全球联动各有自己的并发组，不用看短线情绪排没排队
  const waiting = SEPARATE_WORKFLOWS.has(workflow) ? null : await waitingDataRun().catch(() => null);
  if (waiting) return { job, workflow, dispatched: false, reason: "busy", run: waiting };
  await github(`/repos/${REPO}/actions/workflows/${workflow}/dispatches`, {
    method: "POST",
    body: { ref, ...(inputs ? { inputs } : {}) }
  });
  return { job, workflow, dispatched: true, dispatchedAt: new Date().toISOString() };
}

/**
 * 事件看板后台登记 / 取消登记（2026-12-01）：手动运行 events.yml，由工作流改写 events-data 分支的 registry.json 并建卡。
 * Exp 部署（VERCEL_GIT_COMMIT_REF=exp）在 exp 分支上运行，其余在 main 上运行。
 */
export async function dispatchEventsRegistry({ op, keyword = "", indexCode = "", id = "" }) {
  const ref = process.env.VERCEL_GIT_COMMIT_REF === "exp" ? "exp" : "main";
  await github(`/repos/${REPO}/actions/workflows/events.yml/dispatches`, {
    method: "POST",
    body: { ref, inputs: { slot: "primary", op, keyword, index_code: indexCode, id } }
  });
  return { dispatched: true, ref, dispatchedAt: new Date().toISOString() };
}

/** 数据分支最新提交（读快照时按提交读取，绕开 raw.githubusercontent.com 约 5 分钟的缓存）。 */
export async function dataBranchHead() {
  const payload = await github(`/repos/${REPO}/git/ref/heads/${DATA_BRANCH}`);
  return payload?.object?.sha || null;
}

export const DATA_RAW_BASE = `https://raw.githubusercontent.com/${REPO}`;
export { DATA_BRANCH };
