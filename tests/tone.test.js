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

  it("主调不用渐变、光晕和圆角", () => {
    const css = read("shared/tone.css");
    expect(css).not.toMatch(/gradient\(/);
    expect(css).not.toMatch(/box-shadow: (?!none)/);
    expect(css).not.toMatch(/border-radius: (?!0)/);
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
