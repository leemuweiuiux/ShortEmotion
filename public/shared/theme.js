// 外观自适应：没有手动选浅色／深色时，系统切换深浅色，已打开的页面立即跟着换；
// 另一个分页在「设置 → 外观」改了选择，这里也同步。首次绘制前的判断仍在各页 <head> 的内联脚本。
(() => {
  const query = window.matchMedia?.("(prefers-color-scheme: dark)");
  const saved = () => { try { return localStorage.getItem("twsvp_theme"); } catch { return null; } };
  function apply() {
    const choice = saved();
    const theme = choice === "light" || choice === "dark" ? choice : query?.matches ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#151922" : "#ffffff");
  }
  query?.addEventListener?.("change", apply);
  window.addEventListener("storage", (event) => { if (!event.key || event.key === "twsvp_theme") apply(); });
})();
