// 更新日志 /changelog（公开）：读取 GET /api/auth?action=changelog，由管理后台「更新日志」维护。
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TAGS = { feature: "新功能", improve: "优化", fix: "修复" };
function md(text) {
  const inline = (t) => esc(t).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+|\/[^\s)]*)\)/g, '<a href="$2">$1</a>');
  return String(text || "").replace(/\r/g, "").split(/\n{2,}/).map((b) => b.trim()).filter(Boolean).map((block) => {
    const lines = block.split("\n");
    if (lines.every((l) => /^[-*]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^[-*]\s+/, ""))}</li>`).join("")}</ul>`;
    return `<p>${lines.map(inline).join("<br>")}</p>`;
  }).join("");
}
const list = document.querySelector("#changelog-list");
fetch("/api/auth?action=changelog", { headers: { Accept: "application/json" } })
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
  .then(({ entries = [] }) => {
    list.innerHTML = entries.length ? entries.map((e) => `<section class="changelog-entry" id="v${e.id}"><header><time datetime="${esc(e.date)}">${esc(e.date)}</time><span class="tag ${esc(e.tag)}">${TAGS[e.tag] || ""}</span></header><h2>${esc(e.title)}</h2>${md(e.body)}</section>`).join("")
      : '<p class="legal-meta">还没有更新记录。</p>';
  })
  .catch(() => { list.innerHTML = '<p class="legal-meta">暂时无法读取，请稍后再试。</p>'; });
