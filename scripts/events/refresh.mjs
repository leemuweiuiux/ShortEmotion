// 事件看板：每日盘后取数建卡（2026-12-01 自 lfjDashboard 事件看板20261130 移植，先上 Exp）。
// 用法：
//   node scripts/events/refresh.mjs <数据目录> [--skip-if-fresh]                全量（7 个固定事件 + 后台登记的事件 + 新闻发现候选）
//   node scripts/events/refresh.mjs <数据目录> --op=register --keyword=储能 [--index-code=884036.WI]   后台登记：只为该事件取数建卡
//   node scripts/events/refresh.mjs <数据目录> --op=unregister --id=news-储能                            后台取消登记：不调用 Wind
// 数据目录（events-data 分支）：
//   snapshot.json 看板快照（含候选事件、错误，接口只把公开部分给页面）
//   registry.json 后台登记的事件；cache.json 成分股名单与市值前 30（7 天）；history.json 每日各事件所处阶段（保留 120 天）
//   series.json 个股日 K 与每月 PE（每天只补新的一天，见 api/_lib/events/series.js）
// --skip-if-fresh：备援用；最近一次 16:20 主取当天 15:00 后已生成过就不再调用 Wind（备援拖到次日也算）。
import { coveredByPrimary } from "../../api/_lib/backup-window.js";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { buildAllEvents, buildEvent, loadSampleCache, exportSampleCache, loadSeriesCache, exportStockSeries, PHASES, EVENT_TYPES } from "../../api/_lib/events/engine.js";
import { localDate } from "../../api/_lib/events/wind.js";
import { normalizeRegistry, registerEvent, unregisterEvent } from "../../api/_lib/events/registry.js";
import { windCallStats } from "../../api/_lib/short-emotion/wind-client.js";

const [dataDir, ...argv] = process.argv.slice(2);
if (!dataDir) throw new Error("用法：node scripts/events/refresh.mjs <数据目录> [--skip-if-fresh] [--op=register|unregister ...]");
const flag = (name) => argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? "";
const path = (name) => join(dataDir, name);
const readJson = (name) => readFile(path(name), "utf8").then(JSON.parse).catch((error) => {
  if (error.code !== "ENOENT") throw error;
  return null;
});
const writeJson = (name, value) => writeFile(path(name), `${JSON.stringify(value)}\n`);

const PHASE_ORDER = { spread: 0, land: 1, expect: 2, verify: 3 };
const sortCards = (cards) => [...cards].sort((a, b) => (PHASE_ORDER[a.phase?.key] ?? 9) - (PHASE_ORDER[b.phase?.key] ?? 9));
function summarize(cards, candidates = []) {
  return {
    total: cards.length,
    byPhase: Object.fromEntries(PHASES.map((phase) => [phase.key, cards.filter((card) => card.phase?.key === phase.key).length])),
    byType: Object.fromEntries(Object.keys(EVENT_TYPES).map((key) => [key, cards.filter((card) => card.type === key).length])),
    candidates: candidates.length
  };
}
const registeredList = (registry) => registry.events.map(({ id, title, indexCode, indexName, registeredAt }) => ({ id, title, indexCode, indexName, registeredAt }));
function logStats(label) {
  const stats = windCallStats();
  console.log(`[events] ${label}：Wind 调用 ${stats.total} 次，返回 ${Math.round((stats.bytes || 0) / 1024)}KB`, JSON.stringify(stats.byTool || {}));
}

await mkdir(dataDir, { recursive: true });
const op = flag("op");
const registry = normalizeRegistry(await readJson("registry.json"));
const snapshot = await readJson("snapshot.json");
loadSampleCache(await readJson("cache.json"));
loadSeriesCache(await readJson("series.json").catch(() => null)); // 缓存坏了就当没有，整段重取

if (op === "unregister") {
  const result = unregisterEvent(registry, flag("id"));
  if (!result.ok) { console.error(`[events] 取消登记失败：${result.reason}`); process.exit(1); }
  await writeJson("registry.json", result.registry);
  if (snapshot?.cards) {
    const cards = snapshot.cards.filter((card) => card.id !== flag("id"));
    await writeJson("snapshot.json", { ...snapshot, cards, summary: summarize(cards, snapshot.candidates), registered: registeredList(result.registry) });
  }
  console.log(`[events] 已取消登记 ${flag("id")}`);
  process.exit(0);
}

if (op === "register") {
  const result = registerEvent(registry, { keyword: flag("keyword"), indexCode: flag("index-code") });
  if (!result.ok) { console.error(`[events] 登记失败：${result.reason}`); process.exit(1); }
  const card = await buildEvent(result.event, { day: localDate() });
  logStats(`登记 ${result.event.title}`);
  await writeJson("registry.json", result.registry);
  await writeJson("cache.json", exportSampleCache());
  await writeJson("series.json", exportStockSeries());
  const base = snapshot?.cards ? snapshot : { day: localDate(), generatedAt: new Date().toISOString(), cards: [], candidates: [], errors: [] };
  const cards = sortCards([...base.cards.filter((item) => item.id !== card.id), card]);
  const candidates = (base.candidates || []).filter((item) => item.keyword !== result.event.theme);
  await writeJson("snapshot.json", { ...base, cards, candidates, summary: summarize(cards, candidates), registered: registeredList(result.registry) });
  console.log(`[events] 已登记 ${result.event.title}（${result.event.indexCode}），阶段=${card.phase.label}，行情=${card.quote.ok ? "有" : "无"}`);
  process.exit(0);
}

const today = localDate();
if (argv.includes("--skip-if-fresh") && snapshot?.cards?.length && coveredByPrimary(snapshot.generatedAt, { primaryAt: 16 * 60 + 20, since: 15 * 60 })) {
  console.log(`[events] 最近一次主取已生成（${snapshot.generatedAt}），跳过`);
  process.exit(0);
}

const started = Date.now();
const board = await buildAllEvents({ day: today, registered: registry.events });
logStats(`全量 ${board.cards.length} 个事件，耗时 ${((Date.now() - started) / 1000).toFixed(0)}s`);
for (const card of board.cards) {
  console.log(`  · ${card.title} | ${card.phase.label} | 指数=${card.quote.ok ? `${card.quote.changePct}%` : "无行情"} | PE分位=${card.valuation.pePercentile ?? "-"} | 热度=${card.news?.heat ?? "-"} | 个股=${card.stocks?.stocks?.length ?? 0}`);
}
if (board.errors.length) console.log(`[events] 降级 ${board.errors.length} 条：\n  ${board.errors.join("\n  ")}`);
if (!board.cards.length) {
  console.error("[events] 没有任何事件构建成功，不发布");
  process.exit(1);
}
// 行情全部失败（多半是 Wind 额度或网络问题）时不覆盖上次的完整快照
if (snapshot?.cards?.length && !board.cards.some((card) => card.quote?.ok)) {
  console.error("[events] 所有事件都取不到行情，保留上次快照");
  process.exit(1);
}

await writeJson("snapshot.json", { ...board, registered: registeredList(registry) });
await writeJson("cache.json", exportSampleCache());
await writeJson("series.json", exportStockSeries());
const history = (await readJson("history.json")) || {};
history[today] = Object.fromEntries(board.cards.map((card) => [card.id, card.phase.key]));
const keep = Object.keys(history).sort().slice(-120);
await writeJson("history.json", Object.fromEntries(keep.map((key) => [key, history[key]])));
console.log(`[events] 已写入 snapshot.json（${today}）`);
