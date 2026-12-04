// 用户协议 /terms、隐私政策 /privacy：公开页面（不经过登录判断），简体 / 繁体跟随介绍页、登录页的语言设置。
// 返回键：从本站页面点进来时回上一页（例如登录页，已填的邮箱还在）；直接打开时回介绍页。
import { initLanguage } from "/shared/lang.js?v=20";

initLanguage();

const back = document.querySelector("#back");
let fromSite = false;
try { fromSite = Boolean(document.referrer) && new URL(document.referrer).origin === location.origin && history.length > 1; } catch {}
if (back && fromSite) {
  back.addEventListener("click", (event) => {
    event.preventDefault();
    history.back();
  });
}

// Cookie 政策页：直接更改使用统计的选择（与 Cookie 横幅、设置页是同一个 se_consent）。
const choices = document.querySelectorAll(".legal-inline-btn[data-analytics]");
if (choices.length) {
  const current = () => (document.cookie.split(";").map((c) => c.trim()).find((c) => c.startsWith("se_consent="))?.slice(11) || "");
  const mark = () => {
    const value = current();
    choices.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.analytics === value)));
    const state = document.querySelector("#cookie-state");
    if (state) state.textContent = value === "necessary" ? "当前：仅必要" : value === "all" ? "当前：接受统计" : "当前：尚未选择（默认记录匿名统计）";
  };
  choices.forEach((b) => b.addEventListener("click", () => {
    if (window.seSetAnalytics) window.seSetAnalytics(b.dataset.analytics === "all");
    else document.cookie = `se_consent=${b.dataset.analytics}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    mark();
  }));
  mark();
}
