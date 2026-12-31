// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { foldList, unfoldForExport } from "../public/shared/fold-list.js";
import { dedupeNews } from "../api/_lib/short-emotion/news-dedupe.js";

const setup = (count) => {
  document.body.innerHTML = `<ol id="list" class="fold-list">${"<li>x</li>".repeat(count)}</ol>`;
  return document.getElementById("list");
};
const hiddenCount = (list) => [...list.children].filter((item) => item.hidden).length;

describe("长列表先显示前几条", () => {
  beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });

  it("默认收起，展开后焦点到第一条新内容，再点收起", () => {
    const list = setup(10);
    const onToggle = vi.fn();
    foldList(list, { limit: 6, noun: "指数", expanded: false, onToggle });
    const button = list.nextElementSibling;
    expect(hiddenCount(list)).toBe(4);
    expect(button.textContent).toBe("展开其余 4 个指数");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("aria-controls")).toBe("list");
    button.click();
    expect(hiddenCount(list)).toBe(0);
    expect(document.activeElement).toBe(list.children[6]);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    button.click();
    expect(hiddenCount(list)).toBe(4);
    expect(onToggle.mock.calls).toEqual([[true], [false]]);
  });

  it("重新渲染不重复加按钮；条数不够时没有按钮", () => {
    const list = setup(10);
    const options = { limit: 6, noun: "指数", expanded: true, onToggle() {} };
    foldList(list, options);
    foldList(list, options);
    expect(document.querySelectorAll(".fold-more")).toHaveLength(1);
    expect(hiddenCount(list)).toBe(0);
    list.innerHTML = "<li>x</li>";
    foldList(list, options);
    expect(document.querySelector(".fold-more")).toBeNull();
  });

  it("导出时显示全部条目", () => {
    const list = setup(10);
    foldList(list, { limit: 6, noun: "指数", expanded: false, onToggle() {} });
    const clone = document.body.cloneNode(true);
    unfoldForExport(clone);
    expect(hiddenCount(clone.querySelector("ol"))).toBe(0);
  });
});

describe("事件催化去重", () => {
  it("标题相同只留一条，优先留公开来源，顺序不变", () => {
    const vendor = { title: "早盘 速递", url: "https://t.wind.com.cn/x" };
    const open = { title: "早盘速递", url: "http://mp.weixin.qq.com/s?x=1" };
    const other = { title: "市场观点", url: "https://example.com" };
    expect(dedupeNews([vendor, other, open])).toEqual([open, other]);
    expect(dedupeNews([open, other, vendor])).toEqual([open, other]);
  });
  it("数据供应商网站的链接不给出，新闻本身保留", () => {
    const items = dedupeNews([{ title: "早报", url: "https://news.windin.com/ns/findsnap.php?id=1" }, { title: "观点", url: "https://window.com.cn/a" }]);
    expect(items).toEqual([{ title: "早报" }, { title: "观点", url: "https://window.com.cn/a" }]);
  });
  it("没有标题时比对内容；空数据不报错", () => {
    expect(dedupeNews([{ content: "甲" }, { content: "甲" }, { content: "乙" }])).toHaveLength(2);
    expect(dedupeNews(undefined)).toEqual([]);
    expect(dedupeNews([{}, {}])).toHaveLength(2);
  });
});
