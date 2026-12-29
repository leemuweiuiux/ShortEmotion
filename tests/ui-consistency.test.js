import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { notFoundPage } from "../api/_lib/news/render.js";
import { notFound } from "../api/_lib/market/pages.js";

const root = new URL("../public/", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const files = readdirSync(root, { recursive: true }).map(String).map((f) => f.replaceAll("\\", "/"));
const pages = files.filter((f) => f.endsWith(".html") && !f.startsWith("demo/"));
const DS = 'href="/shared/ds.css?v=';

describe("全站样式一致", () => {
  it("每个页面都载入设计系统变量，且排在其他站内样式之前（缺了它字级会全部失效）", () => {
    expect(pages.length).toBeGreaterThan(30);
    const rendered = [["/news 404", notFoundPage().body], ["/market 404", notFound().body]];
    for (const [name, html] of [...pages.map((f) => [f, read(f)]), ...rendered]) {
      expect(html, name).toContain(DS);
      const first = html.match(/<link[^>]*href="(\/[^"]+\.css)[^"]*"/)[1];
      expect(first, name).toBe("/shared/ds.css");
    }
  });

  it("同一份样式在各页面用同一个版本号", () => {
    const seen = new Map();
    const sources = [...pages.map((f) => [f, read(f)]), ...["news/render.js", "market/pages.js", "mcp/docs.js"].map((f) => [f, readFileSync(new URL(`../api/_lib/${f}`, import.meta.url), "utf8")])];
    for (const [name, html] of sources) {
      for (const [, path, version] of html.matchAll(/(\/[\w./-]+\.css)\?v=([\w-]+)/g)) {
        if (!seen.has(path)) seen.set(path, version);
        expect(version, `${name} ${path}`).toBe(seen.get(path));
      }
    }
  });

  it("看板页面不自设版心宽度，字级与圆角取设计系统变量", () => {
    for (const path of ["gold/gold.css", "macro/macro.css", "active-etf/active-etf.css", "second-wave/second-wave.css", "events/events.css", "decision/decision.css"]) {
      expect(read(path), path).not.toMatch(/-page \{[^}]*max-width/);
    }
    for (const path of ["decision/decision.css", "download/download.css"]) {
      expect(read(path).replace(/\[style\*="[^"]*"\]/g, ""), path).not.toMatch(/font-size: ?[\d.]+px/);
    }
  });

  it("没有数据的 /market 日期显示站内版式，且不收录", () => {
    const { status, body } = notFound();
    expect(status).toBe(404);
    expect(body).toContain('content="noindex"');
    expect(body).not.toContain("index,follow");
    expect(body).not.toContain('rel="canonical"');
    expect(body).toContain('class="nav news-nav"');
  });
});
