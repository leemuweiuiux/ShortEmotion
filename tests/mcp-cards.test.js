import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { createPublicMcp } from "../api/_lib/mcp/public-tools.js";
import { cardFiles } from "../api/_lib/mcp/cards/build.js";
import { CARDS, cardHtml, cardUri, CARD_MIME } from "../api/_lib/mcp/cards/index.js";
import { pickWidget, renderCard, safeUrl } from "../api/_lib/mcp/cards/widgets.js";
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
    const without = TOOLS.map((tool) => tool.name).filter((name) => !CARDS[name]);
    expect(without.sort()).toEqual(["add_to_watchlist", "remove_from_watchlist", "resolve_stock"]);
  });

  it("工具指向可读取的卡片资源，清单与单张卡片都在 50KB 以内", async () => {
    const listed = await request("tools/list", {});
    expect(Buffer.byteLength(JSON.stringify(listed))).toBeLessThan(LIMIT);
    for (const tool of listed.tools.filter(({ name }) => CARDS[name])) {
      expect(tool._meta.ui.resourceUri).toBe(cardUri(tool.name));
      const { contents: [card] } = await request("resources/read", { uri: tool._meta.ui.resourceUri });
      expect(card.mimeType).toBe(CARD_MIME);
      expect(card.text).toContain(`data-tool="${tool.name}"`);
      expect(Buffer.byteLength(card.text)).toBeLessThan(LIMIT);
      const ids = CARDS[tool.name].widgets.map((widget) => widget.id);
      expect(tool.inputSchema.properties?.widget?.enum).toEqual(ids.length > 1 ? ids : undefined);
    }
  });

  it("卡片文案遵守网站用语：不出现快照、口径、样本等内部用语", () => {
    expect(cardHtml("get_events").match(/快照|口径|样本|补齐|取数|置信度|正在读取|正在加载/)).toBeNull();
  });

  it("卡片不引用任何外部资源", () => {
    const html = cardHtml("get_events");
    expect(html).not.toMatch(/<(?:script|link|img|iframe)[^>]+(?:src|href)=/i);
    expect(html).not.toMatch(/@import|url\(/);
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
