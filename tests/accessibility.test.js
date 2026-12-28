import { readFileSync, readdirSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, it, expect, afterAll } from "vitest";

const win = new Window({ settings: {
  disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true,
  disableCSSFileLoading: true, disableIframePageLoading: true
} });
afterAll(() => win.happyDOM.close());
const pages = readdirSync("public", { recursive: true }).filter(name => name.endsWith(".html"));

describe("页面无障碍结构", () => {
  it.each(pages)("%s", file => {
    const html = readFileSync("public/" + file, "utf8");
    const doc = new win.DOMParser().parseFromString(html, "text/html");
    expect(doc.documentElement.lang).toBeTruthy();
    expect(doc.querySelector('meta[name="viewport"]').content).not.toMatch(/maximum-scale=1\b|user-scalable=no/);
    expect(doc.querySelectorAll("main")).toHaveLength(1);
    expect(doc.querySelector(".se-skip").hash).toBe("#" + doc.querySelector("main").id);
    expect(doc.querySelectorAll('script[src^="/shared/accessibility.js"]')).toHaveLength(1);
    for (const attr of ["aria-labelledby", "aria-describedby", "aria-controls"]) {
      for (const el of doc.querySelectorAll("[" + attr + "]")) {
        for (const id of el.getAttribute(attr).split(/\s+/)) expect(doc.getElementById(id), id).toBeTruthy();
      }
    }
    for (const el of doc.querySelectorAll('input:not([type=hidden]),textarea,select,button,a[href],canvas,[role=dialog]')) {
      const name = el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.title ||
        el.closest("label")?.textContent.trim() || (el.id && doc.querySelector('label[for="'+el.id+'"]')?.textContent.trim()) ||
        (el.matches("button,a") && (el.textContent.trim() || el.querySelector("img")?.alt));
      expect(name, el.outerHTML.slice(0,120)).toBeTruthy();
    }
    expect(doc.querySelectorAll("img:not([alt])")).toHaveLength(0);
  });
});

async function fixture(html, check) {
  const w = new Window();
  try {
    const d = w.document;
    d.body.innerHTML = '<style>* {visibility: visible}</style>' + html;
    w.HTMLElement.prototype.getClientRects = () => [{}];
    w.eval(readFileSync("public/shared/accessibility.js", "utf8"));
    const key = (key, shiftKey = false) => d.activeElement.dispatchEvent(new w.KeyboardEvent("keydown", { key, shiftKey, bubbles:true, cancelable:true }));
    await check(d, key, () => w.happyDOM.waitUntilComplete());
  } finally { await w.happyDOM.close(); }
}

it("弹窗限制正反向 Tab 并在关闭后返回触发按钮", () => fixture(
  '<button>打开</button><div hidden role="dialog" aria-label="选择"><button>一</button><button>二</button></div>',
  async (d, key, flush) => {
    const [opener, first, last] = d.querySelectorAll("button");
    opener.focus(); opener.click();
    d.querySelector("div").hidden = false;
    await flush();
    expect(d.activeElement === first).toBe(true);
    key("Tab", true);
    expect(d.activeElement === last).toBe(true);
    key("Tab");
    expect(d.activeElement === first).toBe(true);
    d.querySelector("div").hidden = true;
    await flush();
    expect(d.activeElement === opener).toBe(true);
  }
));

it("单选组方向键触发选择并保留一个 Tab 停靠点", () => fixture(
  '<div role="radiogroup"><button role="radio" aria-checked="true">浅色</button><button role="radio" aria-checked="false">深色</button></div>',
  async (d, key, flush) => {
    const [first, last] = d.querySelectorAll("button");
    last.onclick = () => { first.setAttribute("aria-checked","false"); last.setAttribute("aria-checked","true"); };
    first.focus(); key("ArrowRight"); await flush();
    expect(d.activeElement === last).toBe(true);
    expect([first.tabIndex,last.tabIndex]).toEqual([-1,0]);
  }
));

it("动态菜单支持首尾导航和 Esc 返回", () => fixture(
  '<button aria-haspopup="menu" aria-expanded="true">导出</button>',
  async (d, key, flush) => {
    const opener = d.querySelector("button");
    opener.focus(); opener.click();
    const menu = d.createElement("div");
    menu.setAttribute("role","menu");
    menu.innerHTML = '<button role="menuitem">长图</button><button role="menuitem">小卡</button>';
    d.body.append(menu); await flush();
    expect(d.activeElement === menu.firstChild).toBe(true);
    key("End"); expect(d.activeElement === menu.lastChild).toBe(true);
    key("ArrowDown"); expect(d.activeElement === menu.firstChild).toBe(true);
    key("Escape"); expect(d.activeElement === opener).toBe(true);
    menu.remove(); await flush();
    expect(opener.hasAttribute("aria-controls")).toBe(false);
  }
));
