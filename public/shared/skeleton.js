// 设计系统：加载占位与空状态/失败状态（样式见 /shared/ds.css）。
// 加载中一律用骨架，不写「读取中…」之类的文字；状态文案只用三种句式。
const ROWS = { text: 3, list: 3, tiles: 4, chart: 2, stat: 3 };

/** 骨架：kind = text | list | tiles | chart | stat；rows 为条数。 */
export function skel(kind = "text", rows = ROWS[kind] || 3) {
  return `<div class="ds-skel ds-skel-${kind}" role="status" aria-label="加载中">${"<i></i>".repeat(rows)}</div>`;
}

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** 加载失败：「没加载出来」+ 重试（retry 为按钮的 data-action，由页面自己监听）。 */
export function failed(message = "没加载出来", retry = "retry") {
  return `<div class="ds-state" role="status">${esc(message)}${retry ? `<button type="button" data-action="${esc(retry)}">重试</button>` : ""}</div>`;
}

/** 没有数据：说明什么时候会有。 */
export function empty(message = "今天还没有新数据，开盘后更新") {
  return `<div class="ds-state" role="status">${esc(message)}</div>`;
}
