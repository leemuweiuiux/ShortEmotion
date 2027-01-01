// 只采集功能标识，不采集输入文本、股票、文章 ID、邮箱、完整 URL 或查询参数。
(() => {
  const routes = {'/':'about','/home':'home','/about':'about','/login':'login','/shortemotion/cn':'shortemotion','/short-emotion':'shortemotion','/technicalanalysis':'technicalanalysis','/technical-analysis':'technicalanalysis','/sectorflow':'sectorflow','/etfflow':'etfflow','/account/redeem':'redemption','/redeem':'redemption','/limitup':'limitup','/qdiitrend':'qdii','/watchlist':'watchlist','/kandian':'kandian','/kandian/article':'article','/account':'account','/account/signin':'signin','/account/points':'points','/account/settings':'settings','/account/edit':'profile','/account/invite':'invite','/terms':'legal','/privacy':'legal','/cookies':'legal','/refund':'legal','/funds':'market','/themes':'themes','/gold':'gold','/events':'events','/secondwave':'secondwave','/macro':'macro','/decision':'decision','/decision/temperature':'decision','/decision/funds':'decision','/decision/rotation':'decision','/decision/options':'decision','/decision/risk':'decision','/activeetf':'activeetf','/ai':'ai','/account/mcp':'mcp','/account/mcp/new':'mcp','/account/delete':'settings','/account/buy-points':'buypoints','/download':'download','/changelog':'changelog'};
  // Cookie 横幅、协议更新确认：所有页面共用（见 /shared/consent.js）。
  if (!document.querySelector('script[data-se-consent]')) { const c = document.createElement('script'); c.src = '/shared/consent.js?v=5'; c.defer = true; c.dataset.seConsent = ''; document.head.append(c); }
  const cookie = (name) => document.cookie.split(';').map(c => c.trim()).find(c => c.startsWith(name + '='))?.slice(name.length + 1);
  // 选了「仅必要」：不记录任何统计、不记来源。
  function declined() {
    if (cookie('se_consent') !== 'necessary') return false;
    try { localStorage.removeItem('se_login_issues'); } catch {}
    return true;
  }
  if (declined()) return;
  // 注册渠道（首次落地记一次，30 天）：邀请链接 / 兑换码 / ?from= / utm_source / 外站来源域名 / 直接访问。只存来源标识，不存完整网址。
  if (!cookie('se_src')) {
    const q = new URLSearchParams(location.search);
    let src = q.get('from') || q.get('utm_source') || (q.get('invite') ? 'invite' : '') || (/^\/(account\/)?redeem/.test(location.pathname) && q.get('code') ? 'redeem' : '');
    if (!src && document.referrer) { try { const h = new URL(document.referrer).hostname.replace(/^www\./, ''); if (!/(^|\.)lfjmwl\.com$/.test(h)) src = h; } catch {} }
    src = String(src || 'direct').toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 40) || 'direct';
    document.cookie = `se_src=${src}; Path=/; Max-Age=2592000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
  }
  const path = location.pathname.replace(/\/index\.html$/, '').replace(/\.html$/, '').replace(/\/$/, '') || '/';
  // 公开的每日看点：列表算「看点」，文章算「文章」（简繁同一类）
  const feature = routes[path] || (/^(?:\/zh-hant)?\/news$/.test(path) ? 'kandian' : /^(?:\/zh-hant)?\/news\/[\w-]+$/.test(path) ? 'article' : /^(?:\/zh-hant)?\/market(\/[\w-]+)?$/.test(path) ? 'marketdata' : undefined);
  if (!feature || !crypto.randomUUID) return; // 管理员自身操作不混入产品使用量。
  if (!document.cookie.split(';').some(c => c.trim().startsWith('se_usage_visit='))) {
    document.cookie = `se_usage_visit=${crypto.randomUUID()}; Path=/; Max-Age=2592000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
  }
  function track(action) {
    if (declined()) return;
    fetch('/api/auth?action=usage', { method:'POST', credentials:'same-origin', keepalive:true, headers:{'Content-Type':'application/json'}, body:JSON.stringify({id:crypto.randomUUID(),feature,action}) }).catch(() => {});
  }
  track('page_view');
  // 登录页网页端失败（超时 / 断网 / 很慢）：login.js 先存在本机，这里补报；报成功才删，同一条用同一个 id 不会重复计数
  globalThis.seFlushLoginIssues = () => {
    if (declined()) return;
    let list = [];
    try { list = JSON.parse(localStorage.getItem('se_login_issues') || '[]').filter((x) => /^client:(send|verify)_(timeout|network|slow)$/.test(x?.action || '')).slice(-10); localStorage.setItem('se_login_issues', JSON.stringify(list)); } catch {}
    for (const item of list) {
      fetch('/api/auth?action=usage', { method:'POST', credentials:'same-origin', keepalive:true, headers:{'Content-Type':'application/json'}, body:JSON.stringify({id:item.id,feature:'login',action:item.action}) })
        .then((r) => { if (r.ok && !declined()) { try { const left = JSON.parse(localStorage.getItem('se_login_issues') || '[]').filter((x) => x.id !== item.id); left.length ? localStorage.setItem('se_login_issues', JSON.stringify(left)) : localStorage.removeItem('se_login_issues'); } catch {} } })
        .catch(() => {});
    }
  };
  globalThis.seFlushLoginIssues();
  addEventListener('pageshow', e => { if (e.persisted) track('page_view'); });
  document.addEventListener('click', e => {
    const el = e.target.closest?.('a,button');
    if (!el || el.dataset.v === 'no' || el.dataset.v === 'yes' || el.dataset.analytics || el.disabled || el.getAttribute('aria-busy') === 'true') return;
    // 只使用静态控件 ID，动态内容统一归类，避免记录用户数据。
    let name = el.dataset.export ? 'export' : el.dataset.share ? 'export' : el.classList.contains('like-btn') ? 'like' : el.classList.contains('ta-stock-pill') ? 'stock_pill' : el.classList.contains('timeline-toggle') ? 'chart_switch' : el.id || (el.tagName === 'A' ? 'navigation' : 'button');
    // Destination comes only from the static route whitelist; never transmit URLs, query values or IDs.
    const href = el.tagName === 'A' ? el.getAttribute('href') || '' : '';
    const targetPath = href.startsWith('/') && !href.startsWith('//') ? (href.split(/[?#]/)[0].replace(/\/$/, '') || '/') : '';
    const destination = routes[targetPath] || (/^(?:\/zh-hant)?\/news$/.test(targetPath) ? 'kandian' : /^(?:\/zh-hant)?\/news\/[\w-]+$/.test(targetPath) ? 'article' : null);
    if (destination) name = `to-${destination}`;
    const sections = ['overview','breadth','themes','timeline','lu-overview','lu-highlights-section','lu-ladder-section','lu-down-section','lu-promo-section','lu-concepts-section'];
    if (sections.includes(el.dataset.target)) name = `section-${el.dataset.target}`;
    name = name.toLowerCase().replace(/[^a-z0-9_-]/g,'').slice(0,48);
    track(`click:${name || 'button'}`);
  }, true);
  document.addEventListener('submit', () => track('submit'), true);
  document.addEventListener('change', e => { if (e.target.matches('select,input[type=checkbox],input[type=radio]')) track('change'); }, true);
})();
