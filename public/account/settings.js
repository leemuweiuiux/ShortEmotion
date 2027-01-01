// 设置 /account/settings（个人中心右上角进入）：外观、隐私与通知（产品更新邮件、使用统计）、积分流水、法律文件、退出登录、注销账号。
import { $ } from "/account/common.js?v=13";
import { installedAndroidVersion, isNewerVersion, needsReinstall, readAndroidRelease } from "/download/android-release.js?v=3";

// 外观：浅色 / 深色 / 跟随系统。记在这台设备的浏览器（localStorage「twsvp_theme」，各页面打开时读取；没有设置 = 自适应）。
const THEME_KEY = "twsvp_theme";
const darkQuery = window.matchMedia?.("(prefers-color-scheme: dark)");
function readThemeChoice() {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === "light" || value === "dark" ? value : "auto";
  } catch {
    return "auto";
  }
}
function applyTheme(choice) {
  const theme = choice === "auto" ? (darkQuery?.matches ? "dark" : "light") : choice;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#151922" : "#ffffff");
  document.querySelectorAll("[data-theme-choice]").forEach((button) => button.setAttribute("aria-checked", String(button.dataset.themeChoice === choice)));
}
document.querySelectorAll("[data-theme-choice]").forEach((button) => button.addEventListener("click", () => {
  const choice = button.dataset.themeChoice;
  try {
    if (choice === "auto") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {}
  applyTheme(choice);
}));
darkQuery?.addEventListener?.("change", () => { if (readThemeChoice() === "auto") applyTheme("auto"); });
applyTheme(readThemeChoice());

const appVersion = installedAndroidVersion(navigator.userAgent);
if (appVersion) {
  const button = $("#check-android-update");
  const result = $("#android-update-result");
  const status = $("#android-update-status");
  const download = $("#android-update-download");
  $("#android-installed-version").textContent = `当前 v${appVersion}`;
  $("#android-update").hidden = false;
  button.addEventListener("click", async () => {
    button.disabled = true;
    download.hidden = true;
    result.hidden = false;
    status.textContent = "正在检查更新…";
    try {
      const release = await readAndroidRelease();
      if (!isNewerVersion(release.version, appVersion)) {
        status.textContent = "当前已是最新版本";
        return;
      }
      status.textContent = needsReinstall(appVersion)
        ? `发现新版本 v${release.version}。请先下载新版，再卸载旧版，然后安装并重新登录。积分和历史记录不受影响。`
        : `发现新版本 v${release.version}，下载后可直接覆盖安装。`;
      download.href = release.url;
      download.hidden = false;
    } catch {
      status.textContent = "暂时无法检查更新，请稍后重试。";
    } finally {
      button.disabled = false;
    }
  });
}

$("#logout").addEventListener("click", async (event) => {
  event.currentTarget.disabled = true;
  try { await fetch("/api/auth?action=logout", { method: "POST", credentials: "same-origin" }); } catch {}
  location.replace("/about");
});

// ── 隐私与通知 ──
// 产品更新邮件：读写同意记录（GET / POST /api/auth?action=consent），同时同步到邮件服务的订阅状态。
const toast = (message) => { const el = $("#toast"); if (!el) return; el.textContent = message; el.className = "toast show"; setTimeout(() => { el.className = "toast"; }, 2400); };
const fmt = (value) => { const d = new Date(value); return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
function markMail(on) { document.querySelectorAll("[data-mail]").forEach((b) => b.setAttribute("aria-checked", String((b.dataset.mail === "on") === on))); }
async function loadConsents() {
  try {
    const res = await fetch("/api/auth?action=consent", { credentials: "same-origin", headers: { Accept: "application/json" } });
    const data = await res.json();
    if (!data.loggedIn) return;
    const items = data.items || {};
    markMail(items.marketing?.granted === true);
    const docs = items.privacy?.granted && items.privacy?.at ? `你于 ${fmt(items.privacy.at)} 同意了现行版本（${items.privacy.version}）的用户协议与隐私政策，并单独同意了境外处理。` : "";
    $("#consent-record").textContent = docs;
  } catch {}
}
document.querySelectorAll("[data-mail]").forEach((button) => button.addEventListener("click", async () => {
  const on = button.dataset.mail === "on";
  if (button.getAttribute("aria-checked") === "true") return;
  markMail(on);
  try {
    const res = await fetch("/api/auth?action=consent", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: [{ kind: "marketing", granted: on }], channel: "settings" }) });
    if (!res.ok) throw new Error();
    toast(on ? "已开启产品更新邮件" : "已关闭产品更新邮件");
  } catch { markMail(!on); toast("保存失败，请稍后再试"); }
}));
// 使用统计：存在这台设备的 se_consent cookie（与 Cookie 横幅同一个选择）。
const readAnalytics = () => (document.cookie.split(";").map((c) => c.trim()).find((c) => c.startsWith("se_consent="))?.slice(11) === "necessary" ? "necessary" : "all");
function markAnalytics(value) { document.querySelectorAll("[data-analytics]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.analytics === value))); }
document.querySelectorAll("[data-analytics]").forEach((button) => button.addEventListener("click", () => {
  const allowed = button.dataset.analytics === "all";
  if (window.seSetAnalytics) window.seSetAnalytics(allowed);
  else {
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `se_consent=${allowed ? "all" : "necessary"}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    if (!allowed) {
      ["se_usage_visit", "se_src"].forEach((name) => { document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax${secure}`; });
      try { localStorage.removeItem("se_login_issues"); } catch {}
    }
  }
  markAnalytics(allowed ? "all" : "necessary");
  toast(allowed ? "已允许使用统计" : "已改为仅必要 Cookie");
}));
markAnalytics(readAnalytics());
loadConsents();
