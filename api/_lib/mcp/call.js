// 工具结果的统一写法，以及看板页面调用其他工具的方式（MCP 与网页版共用）。
export const unavailable = (message, code = "data_unavailable") => ({
  isError: true,
  content: [{ type: "text", text: message }],
  structuredContent: { code, message }
});
export const toolOutput = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });

/** 调用另一个免费工具；单个看板失败不影响其他看板。 */
export const createCaller = (context) => async (tool) => {
  try {
    const part = await tool.handler(context)({});
    return part.isError || tool.output.safeParse(part.structuredContent).success ? part : unavailable("结果格式异常，请稍后再试。", "output_invalid");
  } catch (error) {
    console.error("Market Emotion MCP panel failed", tool.name, error?.code || error?.name);
    return unavailable("暂时无法读取。");
  }
};

/** 单独查询看板时附上的下一步：提醒 AI 把相关看板组装成一页。放在 structuredContent，因为部分客户端只把它交给 AI。 */
export function nextStep(tool, input) {
  if (tool.scope !== "public" || !tool.card) return null;
  const panel = input?.widget ? `${tool.name}:${input.widget}` : tool.name;
  return `还没有给用户看板页面时，下一步请调用 build_dashboard，把 ${panel} 与其他相关看板一次组装成一页，不要自己画图表或网页；不需要先逐个查询。用户只要这一个看板时不用再调用。`;
}
