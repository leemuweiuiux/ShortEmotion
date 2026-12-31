// 长列表先显示前几条，其余点按钮展开（题材二波的指数列表与跟踪清单、全球联动各市场共用）。
// 全部条目都在页面里，只是先隐藏：导出图片时去掉隐藏即可得到完整内容。样式见 fold-list.css。

/**
 * @param {HTMLElement} list 列表容器（需有 id，供 aria-controls 指向）
 * @param {{ limit: number, noun: string, expanded: boolean, onToggle: (expanded: boolean) => void }} options
 */
export function foldList(list, { limit, noun, expanded, onToggle }) {
  const items = [...list.children];
  const extra = items.slice(limit);
  let button = list.nextElementSibling?.matches(".fold-more") ? list.nextElementSibling : null;
  if (!extra.length) {
    button?.remove();
    return;
  }
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.className = "fold-more";
    button.setAttribute("aria-controls", list.id);
    list.after(button);
  }
  const apply = (open) => {
    extra.forEach((item) => { item.hidden = !open; });
    button.textContent = open ? `收起${noun}` : `展开其余 ${extra.length} 个${noun}`;
    button.setAttribute("aria-expanded", String(open));
  };
  let open = expanded;
  apply(open);
  button.onclick = () => {
    open = !open;
    apply(open);
    onToggle(open);
    if (open) {
      // 焦点移到第一条新内容：键盘与读屏接着往下读，不必倒回去找
      if (!extra[0].hasAttribute("tabindex")) extra[0].tabIndex = -1;
      extra[0].focus({ preventScroll: true });
    } else {
      button.scrollIntoView({ block: "nearest" }); // 收起后页面变短，留在原来的列表
    }
  };
}

/** 导出用的克隆：显示折叠起来的条目。 */
export function unfoldForExport(clone) {
  clone.querySelectorAll(".fold-list > [hidden]").forEach((item) => { item.hidden = false; });
}
