// 看板页面的网页版链接：/board?title=…&p=工具名:widget,…。链接里只有标题与看板名称，不含数据、Key 或用户信息，
// 所以不需要存任何内容；打开时重新读取最新的已发布结果。
export const BOARD_PATH = "/board";
const PANEL = /^[a-z_]{3,40}(?::[a-z0-9_]{1,30})?$/;

export const boardLink = (site, title, panels) => panels.length ? `${site}${BOARD_PATH}?title=${encodeURIComponent(title)}&p=${panels.join(",")}` : null;

/** 从网址读出标题与看板；不合规则返回 null。 */
export function parseBoardLink(query, max) {
  const title = String(query.title ?? "").trim(), panels = String(query.p ?? "").split(",").filter(Boolean);
  if (!title || title.length > 30 || !panels.length || panels.length > max || !panels.every((panel) => PANEL.test(panel))) return null;
  return { title, panels };
}
