// /api/activeetf：主动ETF持仓看板（2026-12-14 先上 Exp）。只读 active-etf-data 分支的 snapshot.json，不调用 Wind。
//   ?resource=summary 「市场」页卡片：基金数、今日调仓、近5日共识；默认返回完整快照。
// 看资料类内容全部免费（2026-11-19），只需登录。
import { DATA_RAW_BASE, githubToken } from "../short-emotion/github.js";
import { requireSession } from "../session.js";
import { summarizeActiveEtf } from "./compute.js";

const dataBranch = "active-etf-data";
const snapshotUrl = `${DATA_RAW_BASE}/${dataBranch}/snapshot.json`;
const apiUrl = `https://api.github.com/repos${new URL(DATA_RAW_BASE).pathname}/contents/snapshot.json?ref=${dataBranch}`;
let cached;
let cachedUntil = 0;

export async function readActiveEtf({ fetchImpl = fetch } = {}) {
  if (Date.now() < cachedUntil) return cached;
  let response = await fetchImpl(snapshotUrl, { signal: AbortSignal.timeout(2500) }).catch(() => null);
  if (!response?.ok) {
    const token = githubToken();
    response = await fetchImpl(apiUrl, {
      signal: AbortSignal.timeout(4000),
      headers: { Accept: "application/vnd.github.raw+json", "User-Agent": "shortemotion", ...(token ? { Authorization: `Bearer ${token}` } : {}) }
    });
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("主动ETF数据暂时不可用");
  cached = await response.json();
  cachedUntil = Date.now() + 120_000;
  return cached;
}

export default async function activeEtf(req, res) {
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
    const data = await readActiveEtf();
    if (!data) return res.status(404).json({ error: "数据还没准备好，请稍后再来", code: "not_ready" });
    return res.status(200).json(req.query?.resource === "summary" ? summarizeActiveEtf(data) : data);
  } catch (error) {
    return res.status(error.statusCode || 503).json({ error: error.statusCode ? error.message : "主动ETF数据暂时不可用" });
  }
}
