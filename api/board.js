// 看板页面的网页版（/board）：AI 工具不能显示卡片时，用户点链接也能看到同一个页面。
//   谁能打开：登录并且已连接 MCP（有未撤销的 Key 或登录授权）的用户，与通过 MCP 能免费查到的内容相同。
//   保留多久：不保存任何内容；每次打开都读取最新的已发布结果，不调用 Wind。
import { authConfig, requireSession } from "./_lib/session.js";
import { SITE } from "./_lib/news/render.js";
import { getStore } from "./_lib/short-emotion/store.js";
import { readResource } from "./_lib/short-emotion/service.js";
import { defaultReaders } from "./_lib/mcp/board-tools.js";
import { boardLink, parseBoardLink } from "./_lib/mcp/board-link.js";
import { createCaller, toolOutput, unavailable } from "./_lib/mcp/call.js";
import { cardHtml, PAGE_TOOL } from "./_lib/mcp/cards/index.js";
import { compose, MAX_PANELS } from "./_lib/mcp/dashboard.js";
import { listKeys, MCP_KEYS_PATH } from "./_lib/mcp/keys.js";
import { TOOLS } from "./_lib/mcp/registry.js";

const PUBLIC_TOOLS = TOOLS.filter((tool) => tool.scope === "public");
const CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export default async function board(req, res, { config = authConfig(), keys = listKeys, readers = defaultReaders, readEmotion = () => readResource("emotion", "cn"), store = () => getStore("cn"), tools = PUBLIC_TOOLS } = {}) {
  const site = req.headers.host === "exp.lfjmwl.com" ? "https://exp.lfjmwl.com" : SITE;
  const send = (status, data) => {
    res.statusCode = status;
    for (const [name, value] of [["Content-Type", "text/html; charset=utf-8"], ["Cache-Control", "no-store"], ["X-Robots-Tag", "noindex, nofollow"], ["X-Content-Type-Options", "nosniff"], ["Referrer-Policy", "same-origin"], ["Content-Security-Policy", CSP]]) res.setHeader(name, value);
    return res.end(req.method === "HEAD" ? undefined : cardHtml(PAGE_TOOL, data));
  };
  const notice = (status, title, message, url = null, label = "") => send(status, { title, panels: [], message, ...(url ? { action: { url: `${site}${url}`, label } } : {}) });
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return notice(405, "无法打开", "这个网址只能用浏览器打开。");
  }

  const wanted = parseBoardLink(req.query || {}, MAX_PANELS);
  if (!wanted) return notice(400, "链接不完整", "请回到 AI 工具重新生成看板页面，或直接打开网站上的看板。", "/home", "打开首页");

  let session;
  try { session = await requireSession(req, res, config); }
  catch { return notice(401, "请先登录", "登录后即可查看这个看板页面。", `/login?next=${encodeURIComponent(boardLink("", wanted.title, wanted.panels))}`, "登录"); }

  if (session.enabled) {
    let connected;
    try { connected = session.accessToken ? (await keys(config, session.accessToken))?.length > 0 : null; } catch { connected = null; }
    if (connected == null) return notice(503, "暂时无法打开", "登录服务暂时不可用，请稍后再试。");
    if (!connected) return notice(403, "需要先连接 MCP", "这个页面由 AI 工具生成，连接 MCP 后即可查看。", MCP_KEYS_PATH, "前往连接");
  }

  const context = { key: null, site, store, readEmotion, readers, toolOutput, unavailable, tools };
  context.call = createCaller(context);
  const page = await compose(context, wanted);
  if (page.isError) return page.structuredContent.code === "invalid_panel" ? notice(400, "链接不完整", "链接里有无法识别的看板，请回到 AI 工具重新生成。", "/home", "打开首页")
    : notice(503, "暂时无法显示", page.structuredContent.message);
  delete page.pageUrl; // 已经在网页版里
  return send(200, page);
}
