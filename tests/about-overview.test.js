import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { expect, it, afterEach } from "vitest";

const read = path => readFileSync("public/" + path, "utf8");
const html = read("about/index.html");
const script = read("about/about.js").replace(/^import .*;$/m, "");
const language = read("shared/lang.js").replace(/^import .*;$/m, "").replace(/^export /gm, "");
const chars = read("short-emotion/hant-map.js").replace(/^export /gm, "");
const days = [38, 42, 71, 67, 82].map((score, i) => ({
  date: "2026-12-" + [16,15,14,11,10][i], score, closed: true,
  url: "/market/2026-12-" + [16,15,14,11,10][i], phase: "退潮", limitUp: 35, limitDown: 37, up: 1512, down: 3942
}));
let window;
afterEach(() => window.close());

async function render({history = days, quoteTime = "20261216 15:00", offline = false, user = null, invite = ""} = {}) {
  window = new Window({ url: "https://www.lfjmwl.com/about" + invite,
    settings: { disableJavaScriptFileLoading: true, disableCSSFileLoading: true, disableIframePageLoading: true } });
  const { document } = window;
  document.body.innerHTML = html.split(/<body[^>]*>/)[1].split("<script")[0];
  const fetch = async url => {
    if (offline) throw new Error("offline");
    const data = url.includes("resource=summary") ? {quoteTime, score: 38, regime: {phase:"退潮"}, dimensions:{limits:21}}
      : url.includes("market-recent") ? {items:history}
      : url.includes("view=latest") ? {items:[{publishedAt:"2026-12-17T00:00:00Z",url:"/news/20261217",title:"早报",summary:"观察点"}]}
      : url.includes("invite-check") ? {valid:true, name:"测试"} : {user};
    return {ok:true, json:async()=>data};
  };
  const names = ["document", "location", "localStorage", "MutationObserver", "Node", "NodeFilter"];
  new Function(...names,"fetch",chars + "\n" + language + "\n" + script)(...names.map(k=>window[k]), fetch);
  await new Promise(resolve => setImmediate(resolve));
  return selector => document.querySelector(selector);
}

it("links the matching public day, draws oldest first, and shows the previous trading day change", async () => {
  const $ = await render();
  expect($(".live-tile").getAttribute("href")).toBe(days[0].url);
  expect($(".live-breadth").textContent).toBe("上涨 1,512 家，下跌 3,942 家");
  expect($(".live-delta").textContent).toBe("较 12/15 -4 分");
  expect($(".trend a b").textContent).toBe("82");
  expect($(".trend a:last-child b").textContent).toBe("38");
  expect($(".trend a:last-child small").textContent).toBe("35/37");
  expect($(".live-dim[data-key=limits] i").style.width).toBe("21%");
  expect($(".news-latest p").textContent).toBe("观察点");
});
it("distinguishes intraday values from a closed session", async () => {
  const $ = await render({history:[{...days[0], closed:false}, ...days.slice(1)], quoteTime:"20261216 11:30"});
  expect($(".live-breadth").hidden).toBe(true);
  expect($(".recent-note").textContent).toContain("盘中");
  expect($(".live-time").textContent).toContain("11:30");
});
it("keeps stale history separate from a newer quote", async () => {
  const $ = await render({quoteTime:"20261217 09:32"});
  expect($(".live-tile").getAttribute("href")).toBe("/market");
  expect($(".live-delta").textContent).not.toContain("较");
});
it("keeps public navigation and the login button if data is unavailable", async () => {
  const $ = await render({offline:true});
  expect($(".live-phase").textContent).toBe("待更新");
  expect($(".recent-wrap").hidden).toBe(true);
  expect($(".news-status").textContent).toContain("暂不可用");
  expect($(".drawer-cta").getAttribute("href")).toBe("/login");
});
it("preserves invite attribution, login routing and the stock query", async () => {
  const $ = await render({invite:"?invite=SEABC234"});
  expect($(".invite-banner").hidden).toBe(false);
  expect(JSON.parse(window.localStorage.getItem("se_invite")).code).toBe("SEABC234");
  const input = $(".se-bar input");
  input.value="  600000 ";
  $(".ta-tile").dispatchEvent(new window.Event("submit",{cancelable:true}));
  expect(input.value).toBe("600000");
});
it("sends signed-in visitors to home", async () => {
  const $ = await render({user:{email:"reader@example.com"}});
  expect($(".drawer-cta").getAttribute("href")).toBe("/home");
});
