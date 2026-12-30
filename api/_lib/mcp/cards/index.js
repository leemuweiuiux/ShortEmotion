// 对话卡片在 MCP 服务端的部分：工具 → ui:// 资源、widget 参数、按小组件裁剪数据。
// 标准：MCP Apps（ui:// + text/html;profile=mcp-app），Claude 与 ChatGPT 通用；不支持的客户端照常收到文字与 JSON。
import { z } from "zod";
import { CARDS, pickWidget } from "./widgets.js";
import { CARD_TEMPLATE, CARD_VERSION } from "./template.generated.js";

export { CARDS, pickWidget };
export const CARD_MIME = "text/html;profile=mcp-app";
export const hasCard = (tool) => Object.hasOwn(CARDS, tool);
/** 网址带内容版本：客户端会缓存模板，内容变了网址就变。 */
export const cardUri = (tool) => `ui://market-emotion/${CARD_VERSION}/${tool}.html`;

/** 工具的 _meta：告诉客户端用哪张卡片显示结果。 */
export const toolMeta = (tool) => hasCard(tool) ? { ui: { resourceUri: cardUri(tool) } } : undefined;

/** 有多个小组件的看板才提供 widget 参数。 */
export function widgetInput(tool) {
  const widgets = CARDS[tool]?.widgets || [];
  if (widgets.length < 2) return {};
  return { widget: z.enum(widgets.map((widget) => widget.id)).optional().describe(`只看一个小组件：${widgets.map((widget) => `${widget.id}=${widget.title}`).join("；")}。省略则返回整个看板。`) };
}

/** 填入工具名；data 有值时把数据一起放进页面（不依赖 MCP 客户端）。 */
export const cardHtml = (tool, data = null) => CARD_TEMPLATE
  .replace("__CARD_TOOL__", () => tool)
  .replace("__CARD_DATA__", () => data ? JSON.stringify(data).replace(/</g, "\\u003c") : "");

/** 卡片资源（resources/read）。页面不连任何外部网址，所以 CSP 全部留空。 */
export function cardResource(tool) {
  const title = CARDS[tool].title;
  const meta = { ui: { prefersBorder: true, csp: { connectDomains: [], resourceDomains: [] } },
    "openai/widgetDescription": `已向用户显示「${title}」卡片，含主要数据、更新时间与来源。回答时只需点出重点，不必逐项重复卡片内容。` };
  return { uri: cardUri(tool), name: `card_${tool}`, config: { title: `${title}卡片`, description: `以卡片显示「${title}」的结果`, mimeType: CARD_MIME, _meta: meta },
    read: () => ({ contents: [{ uri: cardUri(tool), mimeType: CARD_MIME, text: cardHtml(tool), _meta: meta }] }) };
}
