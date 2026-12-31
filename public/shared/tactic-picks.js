// 短线打法三选一：打板、低吸、观望并排，只点亮今天的那一个（短线情绪页与首页共用）。
const PICKS = [["board", "打板"], ["dip", "低吸"], ["wait", "观望"]];
export function renderPicks(node, tactic) {
  if (!node) return;
  node.hidden = !PICKS.some(([key]) => key === tactic?.key);
  if (node.hidden) return;
  node.innerHTML = PICKS.map(([key, name]) => key === tactic.key
    ? `<li aria-current="true"><b>${name}</b><small>今日打法</small></li>`
    : `<li><b>${name}</b><small>今日不做</small></li>`).join("");
}
