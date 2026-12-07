// 底部主导航（2026-11-19 重整；2026-12-02 「资金」改为「市场」）：只在这 5 个一级页面显示。
// 市场 → 题材 → 个股 按「从大到小」排：资金是观察角度而不是对象，按层级拆进各页，不单独成 Tab。
//   首页：今日短线情绪、每日预测、板块速览、每日看点
//   市场（/funds，沿用旧网址）：涨停情绪、宽基ETF、全球联动、QDII 温度计、金价
//   题材：当日题材异动、资金流向（板块资金）、题材二波、事件进程
//   个股：个股分析输入框 + 关注股票池（/watchlist）
//   我的：个人中心
export const PRIMARY_TABS = [
  ["/home", "首页", '<path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"/>'],
  ["/funds", "市场", '<path d="M3.5 12.5h3.8l2.4-6 4.6 11.5 2.6-5.5h3.6"/>'],
  ["/themes", "题材", '<path d="M12 3.5c.6 3.2 4.8 5.2 4.8 9.7a4.8 4.8 0 0 1-9.6 0c0-2.3 1.2-3.8 2.4-4.8.2 1.7 1 2.7 2.2 3.2.2-2.9-.8-5.4.2-8.1z"/>'],
  ["/watchlist", "个股", '<path d="M7.5 4v16M16.5 4v16"/><rect x="5.5" y="8" width="4" height="7" rx="1"/><rect x="14.5" y="6.5" width="4" height="8" rx="1"/>'],
  ["/account", "我的", '<circle cx="12" cy="8" r="3.5"/><path d="M5 20v-1a7 7 0 0 1 14 0v1"/>']
];
const current = location.pathname.replace(/\/$/, "");
if (["lfjmwl.com", "www.lfjmwl.com", "stockmarketshortemotion.vercel.app", "exp.lfjmwl.com", "localhost", "127.0.0.1"].includes(location.hostname) && PRIMARY_TABS.some(([href]) => href === current)) {
  const nav = document.createElement("nav");
  nav.className = "se-primary-tabs";
  nav.setAttribute("aria-label", "主导航");
  const traditional = document.documentElement.dataset.lang === "hant";
  nav.innerHTML = '<div>' + PRIMARY_TABS.map(([href, label, icon], index) =>
    `<a href="${href}"${href === current ? ' aria-current="page"' : ""}><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span>${traditional ? ["首頁", "市場", "題材", "個股", "我的"][index] : label}</span></a>`
  ).join("") + '</div>';
  document.body.classList.add("has-se-primary-tabs");
  document.body.append(nav);
}
