// /api/decision：A股投资决策看板（2026-12-15 先上 Exp）。只读 decision-data 分支的 pages.json（数据任务已渲染好），不调用 Wind。
//   ?page=overview|temperature|funds|rotation|options|risk 返回该页 HTML；?resource=summary 「市场」页卡片。
// 看资料类内容免费，只需登录。
import { DATA_RAW_BASE, githubToken } from "../short-emotion/github.js";
import { requireSession } from "../session.js";

// Exp 部署同时看 decision-exp-data（Exp 的取数任务写这里，不覆盖主站）与主站数据，取较新的一份（2026-12-31）
const MAIN_BRANCH = "decision-data";
const dataBranches = () => (process.env.VERCEL_GIT_COMMIT_REF === "exp" ? ["decision-exp-data", MAIN_BRANCH] : [MAIN_BRANCH]);
export const PAGE_KEYS = ["overview", "temperature", "funds", "rotation", "options", "risk"];
let cached;
let cachedUntil = 0;

export async function readDecision({ fetchImpl = fetch } = {}) {
  if (Date.now() < cachedUntil) return cached;
  // 几个分支都有数据时用较新的一份：Exp 自己的数据可能停在旧日期，不该盖过主站刚更新的（2026-12-31）
  const found = await Promise.all(dataBranches().map((dataBranch, index) => readBranch(dataBranch, fetchImpl).catch((error) => {
    if (index === 0 && dataBranches().length === 1) throw error;
    return null;
  })));
  const newest = found.filter(Boolean).sort((a, b) => String(b.meta?.generatedAt || "").localeCompare(String(a.meta?.generatedAt || "")))[0];
  if (newest) {
    cached = newest;
    cachedUntil = Date.now() + 120_000;
    return cached;
  }
  return null;
}

async function readBranch(dataBranch, fetchImpl) {
  let response = await fetchImpl(`${DATA_RAW_BASE}/${dataBranch}/pages.json`, { signal: AbortSignal.timeout(2500) }).catch(() => null);
  if (!response?.ok) {
    const token = githubToken();
    response = await fetchImpl(`https://api.github.com/repos${new URL(DATA_RAW_BASE).pathname}/contents/pages.json?ref=${dataBranch}`, {
      signal: AbortSignal.timeout(4000),
      headers: { Accept: "application/vnd.github.raw+json", "User-Agent": "shortemotion", ...(token ? { Authorization: `Bearer ${token}` } : {}) }
    });
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("决策看板数据暂时不可用");
  return response.json();
}

// 首页「市场四格」用：从温度页、风险页的「决策结论」块取分数与等级（2026-12-16）
export function verdictOf(html) {
  const match = /<div class="verdict v-(ok|warn|danger)">[\s\S]*?<div class="score"><div class="n">(\d+(?:\.\d+)?)<\/div>/.exec(String(html || ""));
  return match ? { level: match[1], score: Number(match[2]) } : null;
}

export default async function decision(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "方法不支持" });
  }
  if (!["lfjmwl.com", "www.lfjmwl.com", "stockmarketshortemotion.vercel.app", "exp.lfjmwl.com", "localhost", "127.0.0.1"].includes(String(req.headers.host || "").split(":")[0])) {
    return res.status(404).json({ error: "接口不存在" });
  }
  try {
    await requireSession(req, res);
    const data = await readDecision();
    if (!data) return res.status(404).json({ error: "数据还没准备好，请稍后再来", code: "not_ready" });
    if (req.query?.resource === "summary") return res.status(200).json({ meta: data.meta, summary: { ...data.summary, temperature: verdictOf(data.pages?.temperature), risk: verdictOf(data.pages?.risk) } });
    const page = PAGE_KEYS.includes(req.query?.page) ? req.query.page : "overview";
    if (!data.pages?.[page]) return res.status(404).json({ error: "这一页的数据还没准备好", code: "not_ready" });
    return res.status(200).json({ meta: data.meta, page, html: data.pages[page], position: data.summary?.position || null });
  } catch (error) {
    return res.status(error.statusCode || 503).json({ error: error.statusCode ? error.message : "决策看板数据暂时不可用" });
  }
}
