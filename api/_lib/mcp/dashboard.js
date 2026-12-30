// build_dashboard：按用户的需求，把多个看板或小组件组装成一个看板页面。
//   每一块都直接调用对应的免费工具，内容、日期与来源和单独查询完全相同；收费工具与会改数据的工具不能放进来。
//   整个结果控制在 50KB 以内：放不下的看板改取它的第一个小组件，仍放不下就列在 skipped。
import { z } from "zod";
import { CARDS, PAGE_TOOL, pickWidget } from "./cards/index.js";
import { any, list, str } from "./schema.js";
import { boardLink } from "./board-link.js";

export const MAX_PANELS = 8;
const LIMIT = 48 * 1024;
const size = (value) => Buffer.byteLength(JSON.stringify(value));
const usable = (tool) => tool && CARDS[tool.name] && !tool.price && !tool.writes;

export const DASHBOARD_TOOL = {
  [PAGE_TOOL]: {
    title: "生成看板页面", category: "市场",
    description: "按用户的需求，把多个看板或小组件组装成一个看板页面（HTML）并显示。回答看板类问题时优先用它，一次取齐，不必先逐个查询；按重要性排序，先放直接回答问题的。不含个股分析。",
    input: {
      title: z.string().trim().min(1).max(30).describe("页面标题，概括用户的需求，例如：今日短线情绪与涨停"),
      panels: z.array(z.string().max(60)).min(1).max(MAX_PANELS).describe(`1–${MAX_PANELS} 个，写工具名或 工具名:widget，例如 get_limit_up_emotion:ladder。只取需要的小组件，整个看板才省略 widget`)
    },
    output: z.looseObject({
      title: z.string(),
      panels: list({ tool: str("工具名"), data: any("与单独调用该工具相同") }),
      skipped: list({ panel: str("没有放进页面的看板"), title: str("名称"), reason: str("原因") }).optional(),
      pageUrl: str("网页版链接：登录并已连接 MCP 的用户可打开").optional()
    }),
    handler: (context) => async (input) => {
      const page = await compose(context, input);
      return page.isError ? page : context.toolOutput(page);
    }
  }
};

/** 组装看板页面：build_dashboard 与网页版（api/board.js）共用。失败时返回 unavailable(...)。 */
export async function compose({ tools, call, site, unavailable }, { title, panels }) {
  const wanted = [...new Set(panels.map((item) => item.trim()))].map((panel) => {
    const [name, widget] = panel.split(":"), tool = tools.find((item) => item.name === name);
    return { panel, name, widget, tool, valid: usable(tool) && (!widget || CARDS[name].widgets.some((item) => item.id === widget)) };
  });
  const wrong = wanted.filter((item) => !item.valid).map((item) => item.panel);
  if (wrong.length) return unavailable(`不能放进看板页面：${wrong.join("、")}。请写成 工具名 或 工具名:widget，可用的值见各看板工具的说明。`, "invalid_panel");

  const reads = new Map(); // 同一个看板取多个小组件时只读一次
  for (const { tool } of wanted) if (!reads.has(tool)) reads.set(tool, call(tool));
  const results = await Promise.all(wanted.map(({ tool }) => reads.get(tool)));
  const page = { title, panels: [], skipped: [] };
  let used = size(page);
  wanted.forEach(({ panel, name, widget }, i) => {
    const skip = (reason) => page.skipped.push({ panel, title: CARDS[name].title, reason });
    if (results[i].isError) return skip(results[i].structuredContent?.message || "暂时无法读取。");
    const full = results[i].structuredContent, first = CARDS[name].widgets[0].id;
    const options = widget ? [widget] : [null, ...(CARDS[name].widgets.length > 1 ? [first] : [])];
    for (const id of options) {
      const item = { tool: name, data: id ? pickWidget(name, full, id) : full }, bytes = size(item) + 1;
      if (used + bytes > LIMIT) continue;
      used += bytes;
      page.panels.push(item);
      return;
    }
    skip("内容较多，请改用 widget 只取一个小组件，或另外生成一页。");
  });
  if (!page.panels.length) return unavailable(page.skipped[0].reason, results.find((item) => item.isError)?.structuredContent?.code || "data_unavailable");
  if (!page.skipped.length) delete page.skipped;
  const link = boardLink(site, title, wanted.filter(({ tool }) => tool.scope === "public").map(({ panel }) => panel));
  if (link) page.pageUrl = link;
  return page;
}
