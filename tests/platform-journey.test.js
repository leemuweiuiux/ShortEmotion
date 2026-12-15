// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { shanghaiToday } from "../public/account/signin/calendar.js";

const $ = (id) => document.getElementById(id);
const page = (name) => {
  const html = readFileSync(`public/${name}/index.html`, "utf8");
  document.body.innerHTML = html.split(/<body[^>]*>/)[1].split("</body>")[0].replace(/<script[^>]*>.*?<\/script>/gs, "");
};
const submit = (id) => $(id).dispatchEvent(new Event("submit", { cancelable: true }));
const answer = (json, status = 200) => Promise.resolve(Response.json(json, { status }));
const actions = () => fetch.mock.calls.map(([path]) => new URL(path, "http://localhost").searchParams.get("action"));
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("fetch", vi.fn());
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.replaceChildren();
});

it("登录先取得同意，发送时锁定邮箱，重发期间不能换邮箱或验证；不额外请求 config", async () => {
  page("login");
  vi.useFakeTimers();
  const first = Promise.withResolvers();
  const resend = Promise.withResolvers();
  fetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(resend.promise);
  await import("../public/login/login.js");
  $("email").value = "User@example.com";
  submit("email-form");
  expect($("agree-sheet").hidden).toBe(false);
  $("agree-no").click();
  expect(fetch).not.toHaveBeenCalled();
  submit("email-form");
  $("agree-yes").click();
  submit("email-form");
  expect($("email").readOnly).toBe(true);
  expect(actions()).toEqual(["otp"]);
  first.resolve(Response.json({ ok: true }));
  await vi.advanceTimersByTimeAsync(61000);
  expect($("sent-email").textContent).toBe("user@example.com");
  $("resend").click();
  $("code").value = "123456";
  submit("code-form");
  expect($("change-email").disabled).toBe(true);
  expect($("verify").disabled).toBe(true);
  expect(actions()).toEqual(["otp", "otp"]);
  resend.resolve(Response.json({ ok: true }));
  await vi.advanceTimersByTimeAsync(1);
  expect($("verify").disabled).toBe(false);
  $("change-email").click();
  $("email").value = "other@example.com";
  submit("email-form");
  expect($("agree-sheet").hidden).toBe(false);
  expect(actions()).toHaveLength(2);
});

it("积分明细首次请求失败可重读，翻页失败可从原位置恢复", async () => {
  page("account/points");
  const rows = Array.from({length:20}, (_,i) => ({ id: 30-i, kind:"signin", delta:5, balanceAfter:100 }));
  fetch.mockResolvedValueOnce(new Response("bad response"))
    .mockImplementationOnce(() => answer({history:rows}))
    .mockImplementationOnce(() => answer({error:"稍后再试"}, 503))
    .mockImplementationOnce(() => answer({history:[{...rows[0], id:10}]}));
  await import("../public/account/points.js");
  const more = $("ledger-more");
  await vi.waitFor(() => expect(more.textContent).toBe("重新加载"));
  more.click();
  await vi.waitFor(() => expect($("ledger").children).toHaveLength(20));
  more.click();
  await vi.waitFor(() => expect(more.textContent).toBe("重新加载"));
  expect($("ledger").children).toHaveLength(20);
  more.click();
  await vi.waitFor(() => expect($("ledger").children).toHaveLength(21));
  expect(fetch.mock.calls.slice(2).map(([url]) => url)).toEqual(Array(2).fill("/api/auth?action=points&before=11"));
  expect(more.hidden).toBe(true);
});

it("签到读取失败可重试，写入响应中断后重新对账，不重复提交", async () => {
  page("account/signin");
  const today = shanghaiToday();
  fetch.mockImplementationOnce(() => answer({error:"服务忙"},503))
    .mockImplementationOnce(() => answer({days:[],today}))
    .mockImplementationOnce(() => answer({balance:50}))
    .mockImplementationOnce(() => answer({days:[],today}))
    .mockRejectedValueOnce(new TypeError("response lost"))
    .mockImplementationOnce(() => answer({balance:55,signedToday:true}))
    .mockImplementationOnce(() => answer({days:[{day:today,points:5}],today}));
  await import("../public/account/signin/signin.js");
  const button = $("signin-submit");
  await vi.waitFor(() => expect(button.textContent).toBe("重新加载签到记录"));
  button.click();
  await vi.waitFor(() => expect(button.textContent).toContain("+5"));
  button.click();
  button.click();
  await vi.waitFor(() => expect(button.textContent).toBe("重新加载签到记录"));
  button.click();
  await vi.waitFor(() => expect(button.textContent).toBe("今日已签到"));
  expect(button.disabled).toBe(true);
  expect($("stat-earned").textContent).toBe("5");
  expect(actions().filter((a) => a === "signin")).toHaveLength(1);
});
