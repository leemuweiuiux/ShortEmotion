// /api/macro：宏观流动性看板。只读 macro-data 分支，不调用 Wind。
//   2026-12-15 改版：照 lfjDashboard 1215 版面，由 series.json 在服务端算出各模块结论（board.js），snapshot.json 只取更新时间。
//   ?resource=summary 「市场」页卡片；默认返回完整看板。
// 看资料类内容全部免费（2026-11-19），只需登录。
import { DATA_RAW_BASE, githubToken } from "../short-emotion/github.js";
import { requireSession } from "../session.js";
import { buildBoard, summarizeBoard } from "./board.js";
import { PPI_SEED } from "./ppi-seed.js";

const dataBranch = "macro-data";
const rawUrl = (file) => `${DATA_RAW_BASE}/${dataBranch}/${file}`;
const apiUrl = (file) => `https://api.github.com/repos${new URL(DATA_RAW_BASE).pathname}/contents/${file}?ref=${dataBranch}`;
let cached;
let cachedUntil = 0;

async function readFile(file, fetchImpl) {
  let response = await fetchImpl(rawUrl(file), { signal: AbortSignal.timeout(2500) }).catch(() => null);
  if (!response?.ok) {
    const token = githubToken();
    response = await fetchImpl(apiUrl(file), {
      signal: AbortSignal.timeout(4000),
      headers: { Accept: "application/vnd.github.raw+json", "User-Agent": "shortemotion", ...(token ? { Authorization: `Bearer ${token}` } : {}) }
    });
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("宏观数据暂时不可用");
  return response.json();
}

export async function readMacro({ fetchImpl = fetch } = {}) {
  if (Date.now() < cachedUntil) return cached;
  const [series, snapshot] = await Promise.all([readFile("series.json", fetchImpl), readFile("snapshot.json", fetchImpl).catch(() => null)]);
  if (!series) return null;
  // 定时任务还没取到 PPI 时，用随代码发布的历史序列补上（取到后即以 series.json 为准）
  if (!series.ppi) series.ppi = PPI_SEED;
  cached = buildBoard(series, { generatedAt: snapshot?.meta?.generatedAt || null });
  cachedUntil = Date.now() + 120_000;
  return cached;
}

export default async function macro(req, res) {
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
    const data = await readMacro();
    if (!data) return res.status(404).json({ error: "数据还没准备好，请稍后再来", code: "not_ready" });
    return res.status(200).json(req.query?.resource === "summary" ? summarizeBoard(data) : data);
  } catch (error) {
    return res.status(error.statusCode || 503).json({ error: error.statusCode ? error.message : "宏观数据暂时不可用" });
  }
}
