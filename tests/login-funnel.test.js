// 登录漏斗监控（2026-12-15）：网页端失败事件、补报、后台异常判断与数据库函数。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { browserEvent } from "../api/_lib/usage.js";
import { loginIssue, loginRowsHtml } from "../public/admin/dashboard.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const id = "0b6e4a3c-5d2f-4a1b-9c8d-7e6f5a4b3c2d";

describe("登录漏斗：网页端事件", () => {
  it("只收 login 的几种固定失败类型", () => {
    expect(browserEvent({ id, feature: "login", action: "client:send_timeout" })).toMatchObject({ action: "client:send_timeout", outcome: "observed", source: "browser" });
    expect(browserEvent({ id, feature: "login", action: "client:verify_network" })).not.toBeNull();
    expect(browserEvent({ id, feature: "home", action: "client:send_timeout" })).toBeNull();
    expect(browserEvent({ id, feature: "login", action: "client:anything" })).toBeNull();
  });
  it("登录页记失败、usage.js 补报，不记邮箱", () => {
    const login = read("public/login/login.js");
    expect(login).toContain('noteFailure("send", error)');
    expect(login).toContain('noteFailure("verify", error)');
    expect(login).not.toMatch(/se_login_issues[^\n]*email/);
    expect(read("public/shared/usage.js")).toContain("globalThis.seFlushLoginIssues");
  });
  it("数据库允许 client:* 浏览器事件，并有漏斗函数", () => {
    const sql = read("supabase/migrations/20261215060000_login_funnel.sql");
    expect(sql).toContain("page_view|click|submit|change|client");
    expect(sql).toContain("function public.admin_login_funnel()");
    expect(sql).toContain("_is_admin()");
  });
});

describe("登录漏斗：后台", () => {
  it("网页端失败占比高时提示异常", () => {
    expect(loginIssue({ d7: { sendClick: 10, clientTimeout: 3, clientNetwork: 1 } })).toMatch(/超时或连不上 4 次/);
    expect(loginIssue({ d7: { sendClick: 50, clientTimeout: 1 } })).toBeNull();
    expect(loginIssue({ d7: { sendClick: 5, sendOk: 2, sendFail: 3 } })).toMatch(/发送失败 3 次/);
    expect(loginIssue(null)).toBeNull();
  });
  it("表格列出各步与三个时间窗", () => {
    const html = loginRowsHtml({ today: { pageView: 3, clientTimeout: 1 }, d7: {}, d30: {} });
    expect(html).toContain("打开登录页");
    expect(html).toContain('class="bad">1<');
    expect(read("public/admin/index.html")).toContain('id="login-funnel-rows"');
  });
});
