import fs from "node:fs";
import { BOARD_SPECS } from "../api/_lib/mcp/board-tools.js";
import { describe, expect, it } from "vitest";
import { createPublicMcp } from "../api/_lib/mcp/public-tools.js";
import { cardFiles } from "../api/_lib/mcp/cards/build.js";
import { CARDS, cardHtml, cardUri, CARD_MIME, hasCard } from "../api/_lib/mcp/cards/index.js";
import { pickWidget, renderCard, safeUrl } from "../api/_lib/mcp/cards/widgets.js";
import { fileName, renderPage, standalone } from "../api/_lib/mcp/cards/page.js";
import { TOOLS } from "../api/_lib/mcp/registry.js";

const LIMIT = 50 * 1024;
const handler = createPublicMcp({});
async function request(method, params) {
  const response = await handler.fetch(new Request("https://www.lfjmwl.com/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  }));
  const text = await response.text();
  return JSON.parse(text.startsWith("{") ? text : text.match(/^data: (.+)$/m)[1]).result;
}

describe("看板卡片", () => {
  it("生成的模板与源码一致（改了卡片要执行 node scripts/build-mcp-docs.mjs）", () => {
    for (const [file, content] of Object.entries(cardFiles(process.cwd()))) expect(fs.readFileSync(file, "utf8") === content, file).toBe(true);
  });

  it("除了查代码与增减关注，每个工具都有卡片", () => {
    const without = TOOLS.map((tool) => tool.name).filter((name) => !hasCard(name));
    expect(without.sort()).toEqual(["add_to_watchlist", "remove_from_watchlist", "resolve_stock"]);
  });

  it("工具指向可读取的卡片资源，清单与单张卡片都在 50KB 以内，看板页面在 56KB 以内", async () => {
    const listed = await request("tools/list", {});
    expect(Buffer.byteLength(JSON.stringify(listed))).toBeLessThan(LIMIT);
    for (const tool of listed.tools.filter(({ _meta }) => _meta?.ui)) {
      expect(tool._meta.ui.resourceUri).toBe(cardUri(tool.name));
      const { contents: [card] } = await request("resources/read", { uri: tool._meta.ui.resourceUri });
      expect(card.mimeType).toBe(CARD_MIME);
      const page = tool.name === "build_dashboard";
      expect(Buffer.byteLength(card.text)).toBeLessThan(page ? 56 * 1024 : LIMIT);
      if (page) continue;
      expect(card.text).toContain(`data-tool="${tool.name}"`);
      const ids = CARDS[tool.name].widgets.map((widget) => widget.id);
      expect(tool.inputSchema.properties?.widget?.enum).toEqual(ids.length > 1 ? ids : undefined);
    }
  });

  it("卡片文案遵守网站用语：不出现快照、口径、样本等内部用语", () => {
    for (const tool of ["get_events", "build_dashboard"]) expect(cardHtml(tool).match(/快照|口径|样本|补齐|取数|置信度|正在读取|正在加载/)).toBeNull();
  });

  it("卡片不引用任何外部资源", () => {
    for (const html of [cardHtml("get_events"), cardHtml("build_dashboard")]) {
      expect(html).not.toMatch(/<(?:script|link|img|iframe)[^>]+(?:src|href)=/i);
      expect(html).not.toMatch(/@import|url\(/);
    }
  });

  it("指定 widget 时只留下那个小组件的数据与内容", () => {
    const data = { tradingDate: "2026-12-29", sourceUrl: "https://www.lfjmwl.com/limitup", metrics: { limitUpCount: 69 }, ladder: [{ label: "4连板", count: 1, stocks: [{ name: "甲" }] }], themes: [{ name: "乙" }] };
    const picked = pickWidget("get_limit_up_emotion", data, "ladder");
    expect(picked).toEqual({ tradingDate: data.tradingDate, sourceUrl: data.sourceUrl, ladder: data.ladder, widget: "ladder" });
    const html = renderCard("get_limit_up_emotion", picked);
    expect(html).toContain("涨停天梯");
    expect(html).not.toContain('role="tablist"');
  });

  it("数据里的 HTML 一律转义，只连到自己的网站", () => {
    const html = renderCard("get_theme_anomalies", { sourceUrl: "javascript:alert(1)", themes: [{ name: "<img src=x onerror=alert(1)>", score: 1 }] });
    expect(html).not.toContain("<img");
    expect(html).not.toContain("javascript:");
    expect(safeUrl("https://www.lfjmwl.com.evil.com/")).toBeNull();
    expect(safeUrl("https://www.lfjmwl.com/gold")).toBe("https://www.lfjmwl.com/gold");
    expect(cardHtml("get_events", { title: "</script><script>alert(1)</script>" })).not.toContain("</script><script>alert(1)");
  });

  it("涨停天梯与网站相同：断板提示、封板时间、龙头，首板最多 12 只并注明其余家数", () => {
    const stocks = Array.from({ length: 15 }, (_, i) => ({ code: `0000${i + 10}.SZ`, name: `股${i}`, sealTime: `10:${59 - i}:00` }));
    const board = { tradingDate: "20261230", stocks: [...stocks, { code: "A", name: "晚", sealTime: "13:00:00" }, { code: "B", name: "早", sealTime: "09:25:03", primaryConcept: "地产" }], summary: { maxStreak: 3, ladderDepth: 2 },
      ladder: [{ streak: 1, label: "首板", count: 15, stocks: stocks.map((s) => s.code) }, { streak: 3, label: "3连板", count: 2, stocks: ["A", "B"] }],
      brokenStreaks: { streak: 4, brokenCount: 1, totalCount: 1, broken: [{ code: "002212.SZ", name: "天融信", concept: "算力" }] } };
    const data = BOARD_SPECS.get_limit_up_emotion.build(board);
    expect(data.ladder[0].stocks.map((s) => s.name)).toEqual(["早", "晚"]);
    expect(data.ladder[1].stocks).toHaveLength(12);
    expect(data.ladder[1].stocks[0]).toMatchObject({ name: "股14", sealTime: "10:45" });
    const html = CARDS.get_limit_up_emotion.widgets.find((widget) => widget.id === "ladder").render(data);
    expect(html).toContain("断板 4板 1/1 家未晋级，高度回落于 3板");
    expect(html.match(/龙头/g)).toHaveLength(1);
    expect(html).toContain("其余 3 只");
    expect(BOARD_SPECS.get_limit_up_emotion.build({ ...board, brokenStreaks: null }).brokenStreaks).toBeNull();
  });

  it("没有数据时每张卡片都能显示，不出现 undefined 或 NaN", () => {
    for (const tool of Object.keys(CARDS)) for (const { id } of CARDS[tool].widgets) expect(renderCard(tool, { widget: id }), `${tool}.${id}`).not.toMatch(/undefined|NaN|\[object/);
  });

  it("口径与看板相同：跌停减少算好转，事后样本不到 5 次不算比例", () => {
    const limit = renderCard("get_limit_up_emotion", { widget: "overview", metrics: { limitDownCount: 30 }, previous: { limitDownCount: 61 } });
    expect(limit).toContain('<span class="up">-31</span>');
    const track = renderCard("get_active_etf", { widget: "tracking", tracking: [{ signal: "疑似建仓", logged: 4, t5: { samples: 4, hitRate: 1, avgPct: 3 }, t20: null }] });
    expect(track).toContain("记录中（4）");
    expect(track).not.toContain("100%");
  });

  it("Skill 的对照表与卡片一致", () => {
    const skill = fs.readFileSync("public/ai/market-emotion/SKILL.md", "utf8");
    for (const [tool, card] of Object.entries(CARDS)) {
      const row = skill.split("\n").find((line) => line.startsWith(`| ${card.title} | \`${tool}\` |`));
      expect(row, tool).toBeTruthy();
      expect(card.widgets.length > 1 ? [...row.split("|")[3].matchAll(/`(\w+)`/g)].map((match) => match[1]) : [], tool).toEqual(card.widgets.length > 1 ? card.widgets.map((widget) => widget.id) : []);
    }
  });
});

describe("看板页面", () => {
  const data = { tradingDate: "2026-12-29", asOf: "2026-12-29 15:10", metrics: { limitUpCount: 69 }, ladder: [{ label: "4连板", count: 1, stocks: [{ name: "甲" }] }] };
  const page = (skipped) => ({ title: "今日<b>涨停", panels: [{ tool: "get_limit_up_emotion", data: { ...data, widget: "ladder" } }, { tool: "get_limit_up_emotion", data }], ...(skipped ? { skipped } : {}) });
  const tool = (name, handler) => ({ ...TOOLS.find((item) => item.name === name), ...(handler ? { handler } : {}) });
  const run = async (tools, args) => {
    const response = await createPublicMcp({ tools }).fetch(new Request("https://www.lfjmwl.com/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "build_dashboard", arguments: args } }) }), { authInfo: { token: `me_${"a".repeat(48)}`, clientId: "k", scopes: [] } });
    const text = await response.text();
    return JSON.parse(text.startsWith("{") ? text : text.match(/^data: (.+)$/m)[1]).result;
  };
  const board = (value) => () => async () => ({ content: [], structuredContent: value });

  it("多个小组件同页：标题转义、id 不重复、标题层级连续、免责说明只出现一次", () => {
    const html = renderPage(page([{ panel: "get_events", title: "事件看板", reason: "x" }]));
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(html).toContain("今日&lt;b&gt;涨停");
    expect(html).toContain("暂时无法显示：事件看板");
    expect(html).toContain('<h2 id="p0-title">涨停天梯</h2>');
    expect(html.match(/不构成投资建议/g)).toHaveLength(1);
    expect(renderPage({ title: "空", panels: [] })).toContain("暂时没有可显示的看板");
  });

  it("保存的文件不依赖外部资源，数据不能跳出脚本", () => {
    const html = standalone({ title: "a/b", panels: [{ tool: "x", data: { name: "</script><script>alert(1)</script>" } }] }, { css: "body{}", script: "1" });
    expect(html).not.toContain("</script><script>alert(1)");
    expect(html).not.toMatch(/<(?:script|link|img|iframe)[^>]+(?:src|href)=/i);
    expect(fileName({ title: "a/b c" })).toBe("Market-Emotion-a-b-c.html");
  });

  it("按要求的顺序组装；失败的看板列在 skipped，不影响其他看板", async () => {
    const tools = [tool("build_dashboard"), tool("get_limit_up_emotion", board(data)), tool("get_events", () => async () => { throw new Error("x"); })];
    const { structuredContent, isError } = await run(tools, { title: "测试", panels: ["get_limit_up_emotion:ladder", "get_events", "get_limit_up_emotion"] });
    expect(isError).toBeFalsy();
    expect(structuredContent.panels.map((item) => item.data.widget || null)).toEqual(["ladder", null]);
    expect(structuredContent.panels[0].data.metrics).toBeUndefined();
    expect(structuredContent.skipped).toMatchObject([{ panel: "get_events", title: "事件看板" }]);
  });

  it("超过 50KB 时改取第一个小组件，仍放不下就列出来", async () => {
    const big = { events: [{ id: "a", title: "甲", keyPoints: ["长".repeat(20000)] }] };
    const tools = [tool("build_dashboard"), tool("get_events", board(big))];
    const { structuredContent } = await run(tools, { title: "测试", panels: ["get_events", "get_events:news"] });
    expect(Buffer.byteLength(JSON.stringify(structuredContent))).toBeLessThan(LIMIT);
    expect(structuredContent.panels.map((item) => item.data.widget)).toEqual(["overview"]);
    expect(structuredContent.skipped).toHaveLength(1);
  });

  it("收费、会改数据与不存在的项目不能放进页面", async () => {
    for (const panel of ["analyze_stock", "add_to_watchlist", "build_dashboard", "get_events:nope", "nope"]) expect((await run(TOOLS, { title: "测试", panels: [panel] })).structuredContent.code, panel).toBe("invalid_panel");
  });

  it("Skill 里写的 panels 都能用，并规定优先用我们的看板", () => {
    const skill = fs.readFileSync("public/ai/market-emotion/SKILL.md", "utf8");
    const section = skill.slice(skill.indexOf("### 1. 按需求挑选"), skill.indexOf("### 3. 个股分析"));
    const panels = [...section.matchAll(/[`"](get_\w+)(?::(\w+))?[`"]/g)];
    expect(panels.length).toBeGreaterThan(15);
    for (const [text, name, widget] of panels) expect(CARDS[name] && (!widget || CARDS[name].widgets.some((item) => item.id === widget)), text).toBeTruthy();
    expect(skill).toContain("就必须用它来呈现，不要自己另外设计图表");
  });
});
