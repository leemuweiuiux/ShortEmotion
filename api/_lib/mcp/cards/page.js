// 看板页面：把多个看板或小组件组装成一个页面。每一块沿用卡片的画法（widgets.js），这里只管排版、标题与保存。
import { esc } from "./ui.js";
import { CARDS, LOGO, NOTICE, link, renderCard } from "./widgets.js";

const DEFAULT_TITLE = "我的看板";
const WIDE = 860;

const panel = (item, i) => {
  const html = item?.data && CARDS[item.tool] ? renderCard(item.tool, item.data, { prefix: `p${i}-` }) : "";
  return html && `<article class="board" aria-labelledby="p${i}-title">${html}</article>`;
};

export function renderPage(data) {
  const panels = (Array.isArray(data.panels) ? data.panels : []).map(panel).filter(Boolean);
  const skipped = Array.isArray(data.skipped) ? data.skipped : [];
  return `<header class="page-head"><div class="bar">${LOGO}<h1 id="card-title">${esc(data.title || DEFAULT_TITLE)}</h1><span class="acts"></span></div>${panels.length ? `<p class="hint">共 ${panels.length} 项内容，更新时间以各项标注为准。</p>` : ""}${
    skipped.length ? `<p class="pending">暂时无法显示：${skipped.map((item) => esc(item.title || item.panel)).join("、")}</p>` : ""}</header>${
    panels.length ? `<div class="cols"><div>${panels.join("")}</div><div></div></div>` : `<div class="board"><p>${esc(data.message || "暂时没有可显示的看板。")}</p>${data.action ? `<p class="next">${link(data.action.url, data.action.label).replace(' target="_blank" rel="noopener"', "")}</p>` : ""}</div>`}<footer>${data.pageUrl ? link(data.pageUrl, "打开网页版") : ""}<span>${NOTICE}</span></footer>`;
}

/** 宽屏分两栏：按要求的顺序先左后右，找出两栏高度最接近的分界；窄屏只有一栏，顺序不变。 */
export function arrange(window, main) {
  const cols = main.querySelector(".cols");
  if (!cols) return;
  const items = [...cols.querySelectorAll(".board")], [left, right] = cols.children;
  const two = window.innerWidth >= WIDE && items.length > 1;
  if (cols.classList.contains("two") === two) return;
  cols.classList.toggle("two", two);
  left.append(...items);
  if (!two) return;
  const heights = items.map((item) => item.offsetHeight), sum = (list) => list.reduce((a, b) => a + b, 0);
  let best = 1, gap = Infinity;
  for (let k = 1; k < items.length; k++) { const value = Math.abs(sum(heights.slice(0, k)) - sum(heights.slice(k))); if (value < gap) { gap = value; best = k; } }
  right.append(...items.slice(best));
}

/** 页面本身就是一个不依赖外部资源的 HTML：把同一份样式、脚本与数据重新包成一个文件。 */
export function standalone(data, { css, script }) {
  const title = esc(data.title || DEFAULT_TITLE);
  return `<!doctype html>\n<html lang="zh-Hans">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>${title} · Market Emotion</title>\n<style>${css}</style>\n</head>\n<body>\n<main aria-labelledby="card-title"></main>\n<script type="application/json" id="card-data">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>\n<script>${script}</script>\n</body>\n</html>\n`;
}

export const fileName = (data) => `Market-Emotion-${String(data.title || DEFAULT_TITLE).replace(/[\\/:*?"<>|\s]+/g, "-")}.html`;

/** 传给 client.js 的页面版本。 */
export function pageView(window) {
  const { document } = window, source = { css: document.querySelector("style")?.textContent || "", script: document.currentScript?.textContent || "" };
  let current = null, host = null;
  const button = (label, run) => { const el = document.createElement("button"); el.type = "button"; el.textContent = label; el.onclick = run; return el; };
  function save() {
    const url = window.URL.createObjectURL(new window.Blob([standalone(current, source)], { type: "text/html" }));
    Object.assign(document.createElement("a"), { href: url, download: fileName(current) }).click();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 10_000);
  }
  function actions(main) {
    const box = main.querySelector(".acts");
    if (!box || !current?.panels?.length) return;
    // 网页版：浏览器直接下载；已保存的文件（file://）不再显示按钮
    if (!host) return /^https?:$/.test(window.location.protocol) && window.parent === window ? box.replaceChildren(button("保存 HTML", save)) : undefined;
    box.replaceChildren(...[
      host.can.downloadFile && button("保存 HTML", () => host.ask("ui/download-file", { contents: [{ type: "resource", resource: { uri: `file:///${encodeURIComponent(fileName(current))}`, mimeType: "text/html", text: standalone(current, source) } }] }).catch(() => {})),
      host.modes.includes("fullscreen") && button("全屏", () => host.ask("ui/request-display-mode", { mode: "fullscreen" }).catch(() => {}))
    ].filter(Boolean));
  }
  return {
    title: DEFAULT_TITLE,
    modes: ["inline", "fullscreen"],
    render: (data) => { current = data; return renderPage(data); },
    shown: (main) => { if (!host && current) document.title = `${current.title || DEFAULT_TITLE} · Market Emotion`; arrange(window, main); actions(main); },
    connected: (value, main) => { host = value; actions(main); }
  };
}
