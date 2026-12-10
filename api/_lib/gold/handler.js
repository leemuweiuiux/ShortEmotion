// /api/gold：金价看板。只读 gold-data 分支的 snapshot.json 与 bars.json（日线），不调用 Wind；预测范围在这里按日线算出（outlook.js）。
//   ?resource=summary 题材页卡片：当前金价与 1 周、4 周预测范围；默认返回完整快照。
// 看资料类内容全部免费（2026-11-19），只需登录。
import { DATA_RAW_BASE, githubToken } from "../short-emotion/github.js";
import { requireSession } from "../session.js";
import { applyOutlook, summarizeGold } from "./outlook.js";

const dataBranch = "gold-data";
let cached;
let cachedUntil = 0;

async function readFile(name, fetchImpl) {
  let response = await fetchImpl(`${DATA_RAW_BASE}/${dataBranch}/${name}`, { signal: AbortSignal.timeout(2500) }).catch(() => null);
  if (!response?.ok) {
    const token = githubToken();
    response = await fetchImpl(`https://api.github.com/repos${new URL(DATA_RAW_BASE).pathname}/contents/${name}?ref=${dataBranch}`, {
      signal: AbortSignal.timeout(4000),
      headers: { Accept: "application/vnd.github.raw+json", "User-Agent": "shortemotion", ...(token ? { Authorization: `Bearer ${token}` } : {}) }
    });
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("金价数据暂时不可用");
  return response.json();
}

export async function readGold({ fetchImpl = fetch } = {}) {
  if (Date.now() < cachedUntil) return cached;
  // 日线读不到时照常给价格，只是没有预测
  const [snapshot, bars] = await Promise.all([readFile("snapshot.json", fetchImpl), readFile("bars.json", fetchImpl).catch(() => null)]);
  if (!snapshot) return null;
  cached = applyOutlook(snapshot, bars || { series: {} });
  cachedUntil = Date.now() + 120_000;
  return cached;
}

export default async function gold(req, res) {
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
    const data = await readGold();
    if (!data) return res.status(404).json({ error: "金价数据尚未发布，每日早上生成", code: "not_ready" });
    return res.status(200).json(req.query?.resource === "summary" ? summarizeGold(data) : data);
  } catch (error) {
    return res.status(error.statusCode || 503).json({ error: error.statusCode ? error.message : "金价数据暂时不可用" });
  }
}
