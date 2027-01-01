import { readFileSync, readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notFoundPage } from "../api/_lib/news/render.js";
import { notFound } from "../api/_lib/market/pages.js";

const root = new URL("../public/", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const pages = readdirSync(root, { recursive: true }).map(String).map((f) => f.replaceAll("\\", "/")).filter((f) => f.endsWith(".html") && !f.startsWith("demo/"));

describe("主调", () => {
  it("每个页面最后载入 tone.css，并载入跟随系统的 theme.js", () => {
    for (const [name, html] of [...pages.map((f) => [f, read(f)]), ["/news 404", notFoundPage().body], ["/market 404", notFound().body]]) {
      const sheets = [...html.matchAll(/<link[^>]*href="(\/[^"?]+\.css)/g)].map((m) => m[1]);
      expect(sheets.at(-1), name).toBe("/shared/tone.css");
      expect(html, name).toContain('src="/shared/theme.js?v=');
    }
  });

  // 涨停情绪的 lu-free 是未解锁时的替代版，两块不会同时出现
  it("一页最多一个结论区，没有重复的 id", () => {
    for (const path of pages) {
      const html = read(path);
      expect((html.match(/class="(?![^"]*lu-free)[^"]*\btone-hero\b/g) || []).length, path).toBeLessThanOrEqual(1);
      const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
      expect(ids.filter((id, i) => ids.indexOf(id) !== i), path).toEqual([]);
    }
  });

  it("颜色与外形取设计系统变量，亮版与暗版都有", () => {
    const ds = read("shared/ds.css");
    const dark = ds.slice(ds.indexOf(':root[data-theme="dark"] {'));
    for (const name of ["--brand-soft", "--brand-text", "--amber-soft", "--green-soft", "--blue-soft", "--price-up", "--price-down"]) {
      expect(ds.match(new RegExp(`${name}: `, "g")).length, name).toBeGreaterThanOrEqual(2);
      expect(dark, name).toContain(`${name}: `);
    }
    // 看板与介绍页不再各自覆盖底色、圆角，否则换主调时会漏掉
    for (const path of ["short-emotion/twsvp.css", "about/about.css"]) expect(read(path), path).not.toMatch(/^\s*--(bg|surface|panel|ink|border|radius-card):/m);
  });
});

describe("Exp 的决策数据", () => {
  beforeEach(() => { vi.resetModules(); vi.stubEnv("VERCEL_GIT_COMMIT_REF", "exp"); });
  afterEach(() => vi.unstubAllEnvs());

  it("两份数据取较新的一份", async () => {
    const { readDecision } = await import("../api/_lib/decision/handler.js");
    const asked = [];
    const fetchImpl = async (url) => {
      asked.push(String(url));
      const generatedAt = String(url).includes("decision-exp-data") ? "2026-12-17T15:00:00Z" : "2026-12-30T15:00:00Z";
      return new Response(JSON.stringify({ meta: { generatedAt }, summary: {}, pages: {} }));
    };
    expect((await readDecision({ fetchImpl })).meta.generatedAt).toBe("2026-12-30T15:00:00Z");
    expect(asked).toHaveLength(2);
  });
});

describe("红强绿弱", () => {
  const css = readFileSync("public/shared/tone.css", "utf8");
  const card = readFileSync("api/_lib/mcp/cards/card.css", "utf8");
  it("决策、宏观与 MCP 卡片的强弱色都跟随涨跌色", () => {
    for (const name of ["mc", "dc"]) {
      expect(css).toContain(`--${name}-ok: var(--price-up)`);
      expect(css).toContain(`--${name}-danger: var(--price-down)`);
    }
    expect(card).toContain(".t-ok { --tone: var(--price-up)");
    expect(card).toContain(".t-danger { --tone: var(--price-down)");
  });
  it("风险高低不用红绿", () => {
    expect(css).toMatch(/body\[data-decision="risk"\] \.dc-root \{ --ok: var\(--ink\); --danger: var\(--warn\); \}/);
  });
});
