// 站内公告 Banner（首页 / 介绍页）：读取 GET /api/auth?action=banner&placement=…，由管理后台「首页 Banner」维护。
// 用户点 × 关闭后，同一条（id + 更新时间）在这个浏览器不再出现。只显示本站内容，不是第三方广告。
(() => {
  const slot = document.querySelector("[data-site-banner]");
  if (!slot) return;
  const placement = slot.dataset.siteBanner;
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const style = document.createElement("style");
  style.textContent = `
.site-banner{position:relative;display:flex;align-items:center;gap:12px;background:var(--surface,#fff);color:var(--ink,#121417);border:1px solid var(--border,#e0e0e0);padding:12px 40px 12px 12px;text-decoration:none;min-height:56px}
.site-banner img{width:96px;height:56px;object-fit:cover;flex:0 0 auto;background:var(--panel,#f3f3f3)}
.site-banner-text{display:grid;gap:2px;min-width:0;flex:1}
.site-banner-text b{font-size:15px;line-height:1.4}
.site-banner-text span{color:var(--muted,#6b7280);font-size:13px;line-height:1.5}
.site-banner-cta{flex:0 0 auto;font-size:13px;font-weight:600;white-space:nowrap}
.site-banner-close{position:absolute;top:6px;right:6px;width:28px;height:28px;border:0;background:none;color:var(--muted,#6b7280);font-size:18px;line-height:28px;cursor:pointer;text-align:center}
.site-banner-close:hover{color:var(--ink,#121417)}
[data-site-banner]{grid-column:1/-1}
[data-site-banner]:empty{display:none}
.page>[data-site-banner]:not(:empty){margin-bottom:16px}
@media(max-width:520px){.site-banner img{width:64px;height:48px}.site-banner-cta{display:none}}`;
  document.head.append(style);
  const key = (b) => `se_banner_closed_${b.id}_${b.updatedAt}`;
  fetch(`/api/auth?action=banner&placement=${encodeURIComponent(placement)}`, { headers: { Accept: "application/json" } })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      const b = data?.banner;
      if (!b) return;
      try { if (localStorage.getItem(key(b))) return; } catch {}
      const tag = b.linkUrl ? "a" : "div";
      slot.innerHTML = `<${tag} class="site-banner"${b.linkUrl ? ` href="${esc(b.linkUrl)}"` : ""} aria-label="站内公告">${b.imageUrl ? `<img src="${esc(b.imageUrl)}" alt="" loading="lazy">` : ""}<span class="site-banner-text"><b>${esc(b.title)}</b>${b.body ? `<span>${esc(b.body)}</span>` : ""}</span>${b.linkUrl ? `<span class="site-banner-cta">${esc(b.linkLabel || "查看")} ›</span>` : ""}<button type="button" class="site-banner-close" aria-label="关闭公告">×</button></${tag}>`;
      slot.querySelector(".site-banner-close").addEventListener("click", (e) => {
        e.preventDefault(); e.stopPropagation();
        try { localStorage.setItem(key(b), "1"); } catch {}
        slot.innerHTML = "";
      });
    })
    .catch(() => {});
})();
