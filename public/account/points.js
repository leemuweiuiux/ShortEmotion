// 积分流水 /account/points（设置页进入）：全部记录，每次 20 笔，「加载更多」往前翻。
import { $, setText, toast, readPoints, readPointsBefore, renderLedger } from "/account/common.js?v=12";

// 返回：从设置、首页积分卡或顶栏积分进来就回到原页面；直接打开时回设置
(() => {
  try {
    const from = new URL(document.referrer);
    if (from.origin === location.origin && from.pathname !== location.pathname) $("#back").href = from.pathname + from.search;
  } catch {}
})();

const list = $("#ledger");
const more = $("#ledger-more");
let oldestId = null;

function show(rows, append) {
  renderLedger(list, rows, { append });
  if (rows.length) oldestId = rows.at(-1).id;
  more.hidden = rows.length < 20;
}

async function load() {
  if (more.disabled) return;
  const append = oldestId != null;
  more.disabled = true;
  try {
    const payload = append ? await readPointsBefore(oldestId) : await readPoints();
    if (!Array.isArray(payload.history)) throw new Error("积分记录暂时无法读取");
    show(payload.history, append);
    setText(more, "加载更多");
  } catch (error) {
    if (!append) {
      const item = document.createElement("li");
      item.className = "ledger-empty";
      setText(item, "积分记录加载失败，请重试。");
      list.replaceChildren(item);
    }
    setText(more, "重新加载");
    more.hidden = false;
    toast(error.message, true);
  } finally {
    more.disabled = false;
  }
}

more.addEventListener("click", load);
load();
