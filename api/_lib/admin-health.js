// 管理后台「看板更新」（2026-12-05）：每个看板的最近写入时间、按排程应更新到的时间、状态，以及对应 GitHub Actions 任务今天的成败。
// 只读：短线情绪数据分支的 kv 文件（体积小，取其中的数据时间）；其他看板的数据分支只查最新提交时间（快照可能近 1MB，不下载）。
// 交易日按周一至周五；若今天是工作日但引擎明确判定休市，按非交易日处理。
import { SCHEDULE } from "./short-emotion/schedule.js";
import { DATA_RAW_BASE, githubToken } from "./short-emotion/github.js";

const REPO = process.env.SHORT_EMOTION_REPO || "leemuweiuiux/ShortEmotion";
const MAIN_BRANCH = "short-emotion-data";
const WEEKDAYS = [1, 2, 3, 4, 5];

// kind: intraday = 交易时段每 30 分钟；checkpoints = 到 at 时应已有不早于 since 的写入（北京时间）。
export const BOARDS = [
  { key: "emotion", name: "短线情绪", kv: "emotion_latest", workflow: "short-emotion.yml", kind: "intraday", grace: 45 },
  { key: "anomalies", name: "题材异动", kv: "anomalies_latest", workflow: "short-emotion.yml", kind: "intraday", grace: 45 },
  { key: "limitup", name: "涨停情绪", kv: "limitup_latest", workflow: "short-emotion.yml", kind: "intraday", grace: 45 },
  { key: "sectorflow", name: "资金流向", kv: "sectorflow_latest", workflow: "short-emotion.yml", kind: "intraday", grace: 45 },
  { key: "news", name: "新闻", kv: "news_latest", workflow: "short-emotion.yml", kind: "intraday", grace: 75 },
  { key: "kandian", name: "每日看点", kv: "morning-report_index", workflow: "morning-report.yml", kind: "checkpoints",
    checkpoints: [{ at: "07:45", since: "06:30", label: "早报" }, { at: "12:30", since: "11:30", label: "午间" }, { at: "19:30", since: "15:30", label: "收评" }] },
  { key: "etf", name: "宽基ETF", branch: "etf-flow-data", workflow: "etf-flow.yml", kind: "checkpoints", days: [2, 3, 4, 5, 6], tradingDays: false, checkpoints: [{ at: "09:30", since: "06:55" }] },
  { key: "secondwave", name: "题材二波", branch: "second-wave-data", workflow: "second-wave-exp.yml", kind: "checkpoints", checkpoints: [{ at: "19:00", since: "15:30" }] },
  { key: "events", name: "事件看板", branch: "events-data", workflow: "events.yml", kind: "checkpoints", checkpoints: [{ at: "19:30", since: "15:30" }] },
  { key: "gold", name: "金价", branch: "gold-data", workflow: "gold.yml", kind: "checkpoints", days: [2, 3, 4, 5, 6], tradingDays: false, checkpoints: [{ at: "11:00", since: "06:00" }] },
  { key: "qdii", name: "QDII 温度计", branch: "qdii-thermo", workflow: "qdii.yml", kind: "checkpoints", days: [1, 2, 3, 4, 5, 6], tradingDays: false, checkpoints: [{ at: "10:30", since: "07:00" }] },
  { key: "activeetf", name: "主动ETF持仓", branch: "active-etf-data", workflow: "active-etf.yml", kind: "checkpoints", checkpoints: [{ at: "09:45", since: "08:40" }] },
  { key: "macro", name: "宏观流动性", branch: "macro-data", workflow: "macro.yml", kind: "checkpoints", tradingDays: false, checkpoints: [{ at: "20:00", since: "17:50" }] },
  { key: "decision", name: "投资决策", branch: "decision-data", workflow: "decision.yml", kind: "checkpoints", checkpoints: [{ at: "17:15", since: "15:40" }] },
  { key: "linkage", name: "全球联动", branch: "global-linkage-exp-data", workflow: "global-linkage-exp.yml", kind: "checkpoints", checkpoints: [{ at: "08:45", since: "07:30" }] }
];

const SH_OFFSET = 8 * 3600_000;
/** 北京时间的日期与分钟。 */
export function shanghai(date) {
  const d = new Date(date.getTime() + SH_OFFSET);
  return { ymd: d.toISOString().slice(0, 10), weekday: d.getUTCDay(), minute: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
const toMinute = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** 北京时间某天 hh:mm 对应的时刻。 */
const atShanghai = (ymd, minute) => new Date(Date.parse(`${ymd}T00:00:00Z`) - SH_OFFSET + minute * 60_000);
const shiftDay = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

function isWorkday(ymd, { days = WEEKDAYS, tradingDays = true } = {}, closed) {
  const weekday = new Date(`${ymd}T00:00:00Z`).getUTCDay();
  return days.includes(weekday) && !(tradingDays && closed?.has(ymd));
}

/** 按排程，此刻最近一次写入至少应在什么时间之后；返回 { since, note }。 */
export function expectedSince(board, now = new Date(), closed = new Set()) {
  const { ymd, minute } = shanghai(now);
  if (board.kind === "intraday") {
    const open = toMinute("09:30");
    const close = toMinute("15:00");
    const grace = board.grace || 45;
    if (isWorkday(ymd, {}, closed) && minute >= open + grace && minute < close + grace) {
      // 午休没有排程，给午后第一笔留出与开盘相同的处理时间。
      const morningClose = SCHEDULE.jobs.emotion.windows[0][1];
      const afternoonOpen = SCHEDULE.jobs.emotion.windows[1][0];
      if (minute >= morningClose + grace - 30 && minute < afternoonOpen + grace - 30) {
        return { since: atShanghai(ymd, morningClose - 5), note: "午间快照" };
      }
      return { since: new Date(now.getTime() - grace * 60_000), note: `盘中每 30 分钟` };
    }
    // 收盘后看今天收盘那一笔；开盘前与非交易日看上一个交易日收盘。
    let day = isWorkday(ymd, {}, closed) && minute >= close + grace ? ymd : shiftDay(ymd, -1);
    for (let i = 0; i < 10 && !isWorkday(day, {}, closed); i += 1) day = shiftDay(day, -1);
    return { since: atShanghai(day, close - 5), note: "收盘快照" };
  }
  // checkpoints：从今天往回找最近一个已过的检查点。
  for (let back = 0; back < 10; back += 1) {
    const day = shiftDay(ymd, -back);
    if (!isWorkday(day, board, closed)) continue;
    const passed = board.checkpoints.filter((c) => back > 0 || toMinute(c.at) <= minute);
    const last = passed[passed.length - 1];
    if (last) return { since: atShanghai(day, toMinute(last.since)), note: last.label ? `${last.label}（${last.at} 前）` : `每天 ${last.at} 前` };
  }
  return { since: null, note: "" };
}

/** 按快照写入所在的半小时检查采样。最终重算不能代替开盘或盘中的数据。 */
export function missingSlots(history, now) {
  if (!Array.isArray(history)) return [];
  const { minute, ymd } = shanghai(now);
  const rule = SCHEDULE.jobs.emotion;
  const slots = new Set();
  for (const row of history) {
    const at = new Date(row?.record?.capturedAt);
    if (!row?.inSession || !Number.isFinite(at.getTime())) continue;
    const time = shanghai(at);
    if (time.ymd === ymd) slots.add(Math.floor(time.minute / rule.everyMinutes) * rule.everyMinutes);
  }
  const gaps = [];
  for (const [start, end] of rule.windows) {
    for (let slot = start; slot <= end && slot + rule.everyMinutes <= minute; slot += rule.everyMinutes) {
      if (!slots.has(slot)) gaps.push(minuteLabel(slot));
    }
  }
  return gaps;
}

function minuteLabel(minute) {
  return [Math.floor(minute / 60), minute % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

/** 状态：ok 正常 / late 延迟 / failed 失败（延迟且最近一次任务失败）/ missing 无数据。 */
export function boardStatus(lastWrite, expected, latestRun) {
  if (!lastWrite) return "missing";
  if (!expected?.since || new Date(lastWrite) >= expected.since) return "ok";
  return latestRun?.conclusion === "failure" ? "failed" : "late";
}

/** 每个工作流：最近一次任务、今天（北京时间）成功 / 失败次数、最近一次失败。 */
export function summarizeRuns(runs, now = new Date()) {
  const today = shanghai(now).ymd;
  const list = (runs || []).map((run) => ({
    id: run.id, status: run.status, conclusion: run.conclusion, event: run.event,
    at: run.run_started_at || run.created_at, url: run.html_url
  }));
  const mine = list.filter((run) => shanghai(new Date(run.at)).ymd === today);
  const failures = mine.filter((run) => run.conclusion === "failure");
  return {
    latest: list[0] || null,
    today: { success: mine.filter((run) => run.conclusion === "success").length, failure: failures.length,
      running: mine.filter((run) => run.status !== "completed").length },
    lastFailure: failures[0] || null
  };
}

/** kv 文件里的数据时间：优先数据本身的时间，其次写入时间。 */
export function kvTime(record) {
  const value = record?.value;
  if (Array.isArray(value)) {
    const times = value.map((item) => item?.generatedAt || item?.publishedAt).filter(Boolean).sort();
    return { at: times[times.length - 1] || record?.updatedAt || null, detail: value[0]?.title || "" };
  }
  return { at: value?.capturedAt || value?.asOf || record?.updatedAt || null, detail: value?.tradingDate ? `交易日 ${value.tradingDate}` : "" };
}

function githubHeaders() {
  const token = githubToken();
  return { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "shortemotion", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

async function getJson(fetchImpl, url, headers) {
  const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(8000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${response.status}`);
  return response.json();
}

let cache = null;
let cacheUntil = 0;

export async function readHealth({ fetchImpl = fetch, now = new Date(), fresh = false } = {}) {
  if (!fresh && cache && Date.now() < cacheUntil) return cache;
  const api = `https://api.github.com/repos/${REPO}`;
  const headers = githubHeaders();
  const raw = (path) => getJson(fetchImpl, `${DATA_RAW_BASE}/${MAIN_BRANCH}/${path}?t=${Math.floor(now.getTime() / 60_000)}`, {});
  const workflows = [...new Set(BOARDS.map((b) => b.workflow))];
  const branches = [...new Set(BOARDS.filter((b) => b.branch).map((b) => b.branch))];

  const { ymd } = shanghai(now);
  const day = ymd.replaceAll("-", "");
  const [kvs, lastRun, branchInfo, runInfo, history] = await Promise.all([
    Promise.all(BOARDS.filter((b) => b.kv).map((b) => raw(`kv/${b.kv}.json`).then((r) => [b.key, r]).catch((e) => [b.key, { error: e.message }]))),
    raw("kv/cron_last-run.json").catch(() => null),
    Promise.all(branches.map((name) => getJson(fetchImpl, `${api}/branches/${encodeURIComponent(name)}`, headers)
      .then((r) => [name, r?.commit?.commit?.committer?.date || r?.commit?.commit?.author?.date || null]).catch(() => [name, undefined]))),
    Promise.all(workflows.map((file) => getJson(fetchImpl, `${api}/actions/workflows/${file}/runs?per_page=40`, headers)
      .then((r) => [file, summarizeRuns(r?.workflow_runs, now)]).catch(() => [file, null]))),
    isWorkday(ymd) ? raw(`history/${day}.json`).catch(() => null) : null
  ]);
  const kvMap = Object.fromEntries(kvs);
  const branchMap = Object.fromEntries(branchInfo);
  const runMap = Object.fromEntries(runInfo);

  // 旧快照也可能来自请求失败，不能单凭日期落后推断休市。
  const closed = new Set();
  if (lastRun?.value?.status === "holiday" && lastRun.value.startedAt &&
      shanghai(new Date(lastRun.value.startedAt)).ymd === ymd &&
      kvMap.emotion?.value?.tradingDate !== day) closed.add(ymd);
  const gaps = closed.size ? [] : missingSlots(history, now);

  // 失败任务：取失败的步骤名称（每个工作流最多查一次）。
  await Promise.all(Object.entries(runMap).map(async ([file, info]) => {
    if (!info?.lastFailure) return;
    const jobs = await getJson(fetchImpl, `${api}/actions/runs/${info.lastFailure.id}/jobs`, headers).catch(() => null);
    const step = (jobs?.jobs || []).flatMap((job) => (job.steps || []).filter((s) => s.conclusion === "failure").map((s) => s.name))[0];
    if (step) info.lastFailure.step = step;
  }));

  const boards = BOARDS.map((board) => {
    let lastWrite = null;
    let detail = "";
    let readError = false;
    if (board.kv) {
      const record = kvMap[board.key];
      readError = Boolean(record?.error);
      ({ at: lastWrite, detail } = record && !record.error ? kvTime(record) : { at: null, detail: "" });
    } else {
      const date = branchMap[board.branch];
      readError = date === undefined;
      lastWrite = date || null;
    }
    const expected = expectedSince(board, now, closed);
    const runs = runMap[board.workflow];
    if (board.key === "emotion" && gaps.length) detail += ` · 缺少采样 ${gaps.join("、")}`;
    const status = readError ? "unknown" : boardStatus(lastWrite, expected, runs?.latest);
    const incomplete = board.key === "emotion" && gaps.length && status === "ok";
    return { key: board.key, name: board.name, workflow: board.workflow, lastWrite, detail, status: incomplete ? "incomplete" : status,
      expectedSince: expected.since?.toISOString() || null, rule: expected.note, runs };
  });
  const counts = boards.reduce((acc, b) => ({ ...acc, [b.status]: (acc[b.status] || 0) + 1 }), {});
  const lastWind = lastRun?.value?.windCalls ? { at: lastRun.value.finishedAt || lastRun.updatedAt, total: lastRun.value.windCalls.total,
    failed: lastRun.value.windCalls.failed, nearLimit: (lastRun.value.windCalls.nearLimit || []).length } : null;
  cache = { generatedAt: now.toISOString(), closedToday: closed.has(ymd), boards, counts, lastWind, githubConfigured: Boolean(githubToken()) };
  cacheUntil = Date.now() + 60_000;
  return cache;
}
