// A股投资决策看板：移植页面在数据任务里渲染、路由与接线、页面不外露数据来源与门槛。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { PAGES } from "../scripts/decision/pages/index.js";
import { renderPage, linkRoutes } from "../api/_lib/decision/kit.js";
import { POSITIONS, positionOf } from "../api/_lib/decision/position.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const db = () => ({ ...JSON.parse(read("tests/fixtures/decision-db.json")), validity: JSON.parse(read("scripts/decision/validity.json")) });

describe("A股投资决策：渲染", () => {
  it("六个页面都能渲染出内容", async () => {
    for (const [key, page] of Object.entries(PAGES)) {
      const { html } = await renderPage(page.render, db());
      expect(html.length, key).toBeGreaterThan(2000);
      expect(html, key).not.toMatch(/undefined|NaN/);
    }
  });
  it("总览给出综合分与四层，环境层引用 /macro 的结果", async () => {
    const { html, summary } = await renderPage(PAGES.overview.render, db());
    expect(summary.layers.map((x) => x.name)).toEqual(["环境层", "情绪层", "执行层", "仓位层"]);
    expect(Number.isFinite(summary.score)).toBe(true);
    expect(html).toContain("美林时钟<em>复苏</em>");
  });
  it("总仓位只出自总览，各分页引用同一个数字", async () => {
    const { html: overview, summary } = await renderPage(PAGES.overview.render, db());
    expect(positionOf(summary.stance)).toEqual(summary.position);
    expect(overview).toContain(`总仓位${summary.stance === "defensive" ? "压到" : ""} ${summary.position.range}`);
    for (const position of Object.values(POSITIONS)) {
      for (const [key, page] of Object.entries(PAGES)) {
        if (key === "overview") continue;
        const { html } = await renderPage(page.render, { ...db(), position });
        const others = (html.replace(/<[^>]+>/g, "").match(/[1-9](?:-[1-9])? ?成(?!交|分|长|本|功|立|份)/g) || []).filter((text) => text !== position.range);
        expect(others, key).toEqual([]);
        if (["temperature", "funds", "rotation", "risk"].includes(key)) expect(html, key).toContain(position.range);
      }
    }
  });
  it("页面间链接改为站内路由，不出现数据来源", async () => {
    for (const page of Object.values(PAGES)) {
      const { html } = await renderPage(page.render, db());
      expect(html).not.toMatch(/\.html"|Wind|万得 /);
    }
    expect(linkRoutes('<a href="看板01_宏观流动性.html">')).toBe('<a href="/macro">');
  });
  it("说明文字里的判断门槛已改为定性描述", () => {
    const risk = read("scripts/decision/pages/risk.js");
    expect(risk).not.toContain("同步跌破1%");
    expect(risk).not.toContain("量比>1.5）");
    expect(read("scripts/decision/pages/temperature.js")).not.toContain("突破 2 万亿");
  });
});

describe("A股投资决策：接线", () => {
  it("路由、登录、市场页卡片", () => {
    const rewrites = Object.fromEntries(JSON.parse(read("vercel.json")).rewrites.map((r) => [r.source, r.destination]));
    expect(rewrites["/api/decision"]).toBe("/api/market-data?__se_board=decision");
    expect(rewrites["/decision"]).toBe("/decision/index.html");
    expect(read("middleware.js")).toContain('"/decision/:path*"');
    expect(read("public/funds/index.html")).toContain('id="decision-card"');
  });
  it("页面脚本不含判断逻辑，只读接口；导出长图在前", () => {
    const js = read("public/decision/decision.js");
    expect(js).toContain("/api/decision?page=");
    expect(js.indexOf("<b>导出长图</b>")).toBeLessThan(js.indexOf("<b>导出小卡</b>"));
    expect(read("public/decision/index.html")).toContain("不构成投资建议");
  });
  it("取数用固定清单：指数多代码合并，基金个股逐个取", () => {
    const script = read("scripts/decision/refresh.mjs");
    expect(script).toContain('windcode: codes.join(",")');
    expect(script).toContain('SINGLE_CODE = new Set(["fund_data", "stock_data"])');
    expect(script).not.toContain("question");
  });
});

describe("A股投资决策：Exp 与主站数据分开（2026-12-17）", () => {
  it("Exp 同时看 decision-exp-data 与 decision-data，前者没有时用后者；主站只读 decision-data", async () => {
    const { readDecision } = await import("../api/_lib/decision/handler.js?exp-branch");
    const asked = [];
    const fetchImpl = async (url) => {
      asked.push(String(url));
      return String(url).includes("decision-exp-data") ? { ok: false, status: 404 } : { ok: true, status: 200, json: async () => ({ pages: { overview: "ok" } }) };
    };
    const before = process.env.VERCEL_GIT_COMMIT_REF;
    process.env.VERCEL_GIT_COMMIT_REF = "exp";
    try {
      expect(await readDecision({ fetchImpl })).toEqual({ pages: { overview: "ok" } });
    } finally {
      if (before === undefined) delete process.env.VERCEL_GIT_COMMIT_REF; else process.env.VERCEL_GIT_COMMIT_REF = before;
    }
    expect(asked.some((url) => url.includes("/decision-exp-data/pages.json"))).toBe(true);
    expect(asked.some((url) => url.includes("/decision-data/pages.json"))).toBe(true);
  });
  it("取数任务按分支写不同数据分支，定时只作后备且当天已生成则跳过", () => {
    const workflow = read(".github/workflows/decision.yml");
    expect(workflow).toContain("github.ref_name == 'main' && 'decision-data' || 'decision-exp-data'");
    expect(workflow).toContain("github.event_name == 'schedule' || inputs.slot == 'backup'");
    expect(read("scripts/decision/refresh.mjs")).toContain('["801010.SI", "农林牧渔"]');
  });
});
