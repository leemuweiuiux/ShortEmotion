// 全站共用（由 /shared/usage.js 载入）：
//   1. Cookie 横幅：第一次访问时在底部出现，可选「仅必要」或「接受统计」。选择存 se_consent（1 年），之后可在 /cookies 或设置里更改。
//      选「仅必要」后不再记录任何使用统计，并清掉统计用的 se_usage_visit、se_src。
//   2. 协议更新确认：已登录、但还没同意现行版本的《用户协议》《隐私政策》与境外处理时，弹出确认框；
//      不同意可直接退出登录。同一个浏览器分页确认过一次就不再询问。
(() => {
  if (window.__seConsent) return;
  window.__seConsent = true;
  const SKIP = /^\/(login|terms|privacy|cookies|refund|admin)(\/|$)/;
  const secure = location.protocol === "https:" ? "; Secure" : "";
  const getCookie = (name) => document.cookie.split(";").map((c) => c.trim()).find((c) => c.startsWith(name + "="))?.slice(name.length + 1);
  const setCookie = (name, value, maxAge) => { document.cookie = `${name}=${value}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`; };
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const style = document.createElement("style");
  style.textContent = `
.se-cookie{position:fixed;left:8px;right:8px;bottom:calc(8px + env(safe-area-inset-bottom));z-index:9998;max-width:720px;margin:0 auto;background:var(--surface,#fff);color:var(--ink,#121417);border:1px solid var(--border,#e0e0e0);box-shadow:0 6px 20px rgba(0,0,0,.10);padding:10px 12px;font-size:12px;line-height:1.5;display:flex;gap:10px;align-items:center}
body.has-se-primary-tabs .se-cookie{bottom:calc(76px + env(safe-area-inset-bottom))}
.se-cookie .se-actions .se-btn{padding:5px 10px;font-size:12px;white-space:nowrap}
.se-cookie p{margin:0;flex:1 1 auto;min-width:0;color:var(--muted,#6b7280)}
.se-cookie a{color:inherit;text-decoration:underline}
.se-cookie .se-actions{display:flex;gap:8px;flex:0 0 auto}
.se-btn{appearance:none;border:1px solid var(--ink,#121417);background:transparent;color:var(--ink,#121417);font:inherit;font-weight:600;padding:7px 14px;cursor:pointer}
.se-btn.primary{background:var(--ink,#121417);color:var(--surface,#fff)}
.se-btn:disabled{opacity:.4;cursor:not-allowed}
.se-modal{position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center}
@media(min-width:640px){.se-modal{align-items:center}}
.se-sheet{background:var(--surface,#fff);color:var(--ink,#121417);width:100%;max-width:520px;max-height:90vh;overflow:auto;padding:22px 20px calc(20px + env(safe-area-inset-bottom));border:1px solid var(--border,#e0e0e0)}
.se-sheet h2{font-size:18px;margin:0 0 8px}
.se-sheet p{font-size:14px;line-height:1.7;color:var(--muted,#6b7280);margin:0 0 12px}
.se-sheet ul{font-size:13px;line-height:1.7;color:var(--muted,#6b7280);margin:0 0 14px;padding-left:18px}
.se-check{display:flex;gap:10px;align-items:flex-start;font-size:14px;line-height:1.6;margin:10px 0;cursor:pointer}
.se-check input{margin-top:4px;width:16px;height:16px;flex:0 0 auto;accent-color:var(--ink,#121417)}
.se-check a{color:inherit}
.se-sheet .se-actions{display:flex;flex-direction:column;gap:8px;margin-top:16px}
.se-sheet .se-actions .se-btn{width:100%;padding:11px}
.se-link{background:none;border:0;color:var(--muted,#6b7280);font:inherit;font-size:13px;text-decoration:underline;cursor:pointer;padding:6px}
.se-error{color:#d92d20;font-size:13px;min-height:1em;margin:6px 0 0}`;
  document.head.append(style);

  // ── 1. Cookie 横幅 ──
  window.seSetAnalytics = (allowed) => {
    setCookie("se_consent", allowed ? "all" : "necessary", 31536000);
    if (!allowed) {
      setCookie("se_usage_visit", "", 0);
      setCookie("se_src", "", 0);
      try { localStorage.removeItem("se_login_issues"); } catch {}
    }
    document.querySelector(".se-cookie")?.remove();
    document.querySelector(".se-cookie-space")?.remove();
  };
  function cookieBanner() {
    if (getCookie("se_consent") || document.querySelector(".se-cookie")) return;
    const bar = document.createElement("div");
    bar.className = "se-cookie";
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Cookie 设置");
    bar.innerHTML = `<p>我们用 Cookie 保持登录，并做匿名的使用统计，不用于广告。<a href="/cookies">了解更多</a></p>
<div class="se-actions"><button type="button" class="se-btn" data-v="no">仅必要</button><button type="button" class="se-btn primary" data-v="yes">同意</button></div>`;
    bar.addEventListener("click", (e) => { const v = e.target.closest("[data-v]")?.dataset.v; if (v) window.seSetAnalytics(v === "yes"); });
    // 横幅固定在底部：页尾留出同样高度，最后一张卡片（例如「怎么看」）不会被挡住
    const spacer = document.createElement("div");
    spacer.className = "se-cookie-space";
    spacer.setAttribute("aria-hidden", "true");
    document.body.append(bar, spacer);
    spacer.style.height = `${bar.offsetHeight + 16}px`;
  }

  // ── 2. 协议更新确认 ──
  async function policyCheck() {
    if (SKIP.test(location.pathname)) return;
    let cached = null;
    try { cached = sessionStorage.getItem("se_policy_ok"); } catch {}
    if (cached) return;
    let data;
    try {
      const res = await fetch("/api/auth?action=consent", { credentials: "same-origin", headers: { Accept: "application/json" } });
      if (!res.ok) return;
      data = await res.json();
    } catch { return; }
    if (!data.loggedIn) return;
    if (!data.needsUpdate) { try { sessionStorage.setItem("se_policy_ok", "1"); } catch {} return; }
    showPolicy(data.items || {});
  }

  function showPolicy(items) {
    const first = !items.terms?.version;
    const marketingOn = items.marketing?.granted === true;
    const modal = document.createElement("div");
    modal.className = "se-modal";
    modal.innerHTML = `<div class="se-sheet" role="dialog" aria-modal="true" aria-labelledby="se-policy-title">
<h2 id="se-policy-title">${first ? "请确认用户协议与隐私政策" : "用户协议与隐私政策已更新"}</h2>
<p>${first ? "继续使用 Market Emotion 前，请阅读并确认以下内容。" : "我们更新了《用户协议》与《隐私政策》，并新增了 Cookie 政策与退款政策。主要变化："}</p>
${first ? "" : `<ul><li>运营者更新为 LFJMWL 工作室；</li><li>新增 MCP 接口、积分充值、关注与每日预测、注册渠道统计、产品更新邮件的说明；</li><li>你的个人信息存放在中国境外，需要你单独同意；</li><li>可以在「设置」里自助注销账号。</li></ul>`}
<label class="se-check"><input type="checkbox" data-k="docs"> <span>我已阅读并同意<a href="/terms" target="_blank">《用户协议》</a>与<a href="/privacy" target="_blank">《隐私政策》</a></span></label>
<label class="se-check"><input type="checkbox" data-k="cross_border"> <span><b>单独同意</b>：为提供本服务，我的邮箱、账号与使用数据将存储在中国境外（韩国、美国等）的服务商处，详见《隐私政策》第五部分</span></label>
<label class="se-check"><input type="checkbox" data-k="marketing"${marketingOn ? " checked" : ""}> <span>接收产品更新邮件（选填，可随时退订）</span></label>
<p class="se-error" aria-live="polite"></p>
<div class="se-actions"><button type="button" class="se-btn primary" data-a="agree" disabled>同意并继续</button><button type="button" class="se-link" data-a="decline">不同意，退出登录</button></div>
</div>`;
    const agree = modal.querySelector('[data-a="agree"]');
    const box = (k) => modal.querySelector(`[data-k="${k}"]`);
    const update = () => { agree.disabled = !(box("docs").checked && box("cross_border").checked); };
    modal.addEventListener("change", update);
    modal.addEventListener("click", async (e) => {
      const a = e.target.closest("[data-a]")?.dataset.a;
      if (a === "decline") {
        try { await fetch("/api/auth?action=logout", { method: "POST", credentials: "same-origin" }); } catch {}
        location.replace("/about");
      }
      if (a !== "agree" || agree.disabled) return;
      agree.disabled = true;
      const items = [{ kind: "terms", granted: true }, { kind: "privacy", granted: true }, { kind: "cross_border", granted: true }, { kind: "marketing", granted: box("marketing").checked }];
      try {
        const res = await fetch("/api/auth?action=consent", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items, channel: first ? "web" : "update" }) });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "提交失败，请稍后再试");
        try { sessionStorage.setItem("se_policy_ok", "1"); } catch {}
        modal.remove();
      } catch (error) {
        modal.querySelector(".se-error").textContent = error.message;
        update();
      }
    });
    document.body.append(modal);
  }

  // 登录页提交前记下的选择：登录成功后由 /login 页面直接提交，这里只在其他页面兜底。
  const run = () => { cookieBanner(); policyCheck(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run); else run();
})();
