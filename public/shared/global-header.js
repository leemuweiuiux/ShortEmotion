import { readAccount, readPoints, clearRequestCache } from '/shared/request.js?v=1';
// One shared header for every Market Emotion page.
// Existing page-specific account menus remain in charge of their own account button.
const $ = (s, root=document) => root.querySelector(s);
const features = [['/home','首页'],['/shortemotion/cn','短线情绪'],['/limitup','涨停情绪'],['/sectorflow','资金流向'],['/etfflow','宽基ETF'],['/qdiitrend','QDII 温度计'],['/technicalanalysis','个股分析'],['/kandian','看点'],['/watchlist','个股'],['/funds','市场'],['/themes','题材']];
// 宽屏顶部导航与底部 Tab 同一套分区（2026-11-19；2026-12-02 改为 市场 → 题材 → 个股）：详情页高亮所属分区。
const sections = [['/home','首页',['/shortemotion/cn','/kandian','/kandian/article']],['/funds','市场',['/limitup','/etfflow','/qdiitrend','/gold','/macro','/activeetf','/decision']],['/themes','题材',['/sectorflow','/secondwave','/events']],['/watchlist','个股',['/technicalanalysis']],['/account','我的',[]]];
// 一级页面（底部 Tab 五项）：一律左上 Logo，不用返回箭头（2026-12-18，「我的」原来带返回箭头）
const primaryPaths = ['/home','/funds','/themes','/watchlist','/account'];
const labels = {...Object.fromEntries(features),"/qdiitrend":"美股 QDII 温度计","/activeetf":"主动ETF持仓","/about":"Market Emotion","/login":"Market Emotion","/short-emotion":"短线情绪","/kandian/article":"看点文章","/account":"个人中心","/account/signin":"每日签到","/account/points":"积分流水","/account/settings":"设置","/account/edit":"编辑个人信息","/account/invite":"邀请好友","/redeem":"领取积分","/account/redeem":"领取积分"};
let state = { authenticated: false, enabled: true, signedToday: null, unlimited: false };
let busy = false;
let refreshAgain = false;
const nav = document.querySelector('nav.nav, nav.subnav');
function iconAccount(){ return '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="8.5" r="3.5" stroke="currentColor" stroke-width="1.6"/><path d="M5 19.5c1.2-3.3 3.8-5 7-5s5.8 1.7 7 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'; }
function iconCheck(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18m-13 5 2.5 2.5 5-5"/></svg>'; }
function iconCoins(){ return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="9" cy="6" rx="6" ry="3"/><path d="M3 6v4c0 1.7 2.7 3 6 3m-6-3v4c0 1.7 2.7 3 6 3m-6-3v4c0 1.7 2.7 3 6 3"/><ellipse cx="16" cy="13" rx="5" ry="2.5"/><path d="M11 13v4c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5v-4"/></svg>'; }
function notify(message){ const toast=$('#toast'); if(toast){ toast.textContent=message; toast.className='toast show'; setTimeout(()=>toast.className='toast',3000); }else{ const tip=document.createElement('div');tip.className='global-header-tip';tip.textContent=message;document.body.append(tip);setTimeout(()=>tip.remove(),3000); } }
if (nav && !$('.global-header-space',nav)) {
  nav.classList.add('global-header');
  // Secondary/tertiary pages use the original in-header back control, not a logo.
  // Its explicit href preserves the intended parent (e.g. points -> settings -> account).
  let back = $('.mr-back, .subnav-btn[aria-label="返回"]',nav);
  if (back && primaryPaths.includes(location.pathname.replace(/\/$/,''))) { back.remove(); back = null; }
  const secondary = Boolean(back);
  nav.classList.toggle('global-header-secondary', secondary);
  let logo = $('.nav-logo, .brand',nav);
  if (secondary) {
    logo?.remove();
    back.classList.add('global-header-back');
  } else {
    if(!logo){
      logo=document.createElement('a');logo.className='nav-logo';logo.innerHTML='<img src="/short-emotion/logo.svg?v=2" alt="Market Emotion">';
      nav.insertBefore(logo,nav.firstChild);
    }
    // 看板详情页：Logo 回到所属的一级页面（例如金价 → 市场）；一级页面的 Logo 回首页，未登录回介绍页。
    const here=location.pathname.replace(/\/$/,'')||'/';
    const parent=sections.find(([,,children])=>children.includes(here));
    logo.href=parent?.[0] || '/about';
    logo.setAttribute('aria-label',parent ? `返回${parent[1]}` : '返回首页或介绍页');
    if(!parent) logo.addEventListener('click',async event=>{
      event.preventDefault();
      try {
        const {response:res,payload:data}=await readAccount();
        location.assign(res.ok && (data.user || data.enabled===false) ? '/home' : '/about');
      }catch{ location.assign('/about'); }
    });
  }
  let title=$('.nav-title, .subnav-title',nav);
  if(!title){title=document.createElement('div');title.className='nav-title';(back||logo).after(title);}
  title.classList.add('global-header-title');
  const path=location.pathname.replace(/\/$/,'')||'/';
  if(labels[path])title.textContent=labels[path];
  const showAccountActions = !secondary && path !== '/login' && nav.dataset.accountActions !== 'hidden';
  // Keep article titles managed by the report detail page.
  const space=document.createElement('span');space.className='global-header-space';title.after(space);
  // Wide dashboard pages share the same navigation; secondary pages retain their back button.
  if ((document.body.classList.contains('wide-page') || primaryPaths.includes(path)) && !secondary && !$('.wide-nav-links',nav)) {
    const links=document.createElement('div');links.className='wide-nav-links';
    links.setAttribute('role','navigation');links.setAttribute('aria-label','主要功能');
    for (const [href,label,children] of sections) {
      const link=document.createElement('a');link.href=href;link.textContent=label;
      if(path===href||children.includes(path))link.setAttribute('aria-current','page');links.append(link);
    }
    space.after(links);
  }
  const extra=$('.subnav-save, .mr-share',nav);
  if(extra){extra.classList.add('global-header-extra');space.after(extra);}
  const lang=$('.lang-toggle',nav);
  if(lang){lang.classList.add('global-header-lang');}
  const signin=document.createElement('a');signin.id='global-signin';signin.className='global-header-signin';signin.href='/account/signin';
  signin.innerHTML=iconCheck()+'<span>签到</span>';
  let points=$('#nav-points',nav);
  if(!points){points=document.createElement('a');points.id='nav-points';}
  points.href='/account/points';points.title='积分';points.className='global-header-points';points.innerHTML=iconCoins()+'<span aria-live="polite">—</span>';
  let account=$('#account',nav);
  const ownsAccount=!account;
  if(!account){account=document.createElement('button');account.id='account';account.className='nav-btn';account.type='button';account.innerHTML=iconAccount();}
  account.setAttribute('aria-label','个人中心');account.title='个人中心';
  // Secondary pages retain only their own actions (settings, save, share).
  // In particular /account must finish with its existing settings button.
  // 顶栏右侧只放「签到＋积分」；页面自带的设置按钮（个人中心）放在最右
  if (showAccountActions) { nav.append(signin,points); const settings=$('.subnav-btn[aria-label="设置"]',nav); if(settings) nav.append(settings); }
  if(ownsAccount && showAccountActions){
    account.setAttribute('aria-haspopup','menu');
    account.setAttribute('aria-expanded','false');
    const closeMenu=()=>{
      nav.querySelector('.global-header-menu')?.remove();
      account.setAttribute('aria-expanded','false');
    };
    document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu();});
    document.addEventListener('click',e=>{
      if(!account.contains(e.target) && !e.target.closest('.global-header-menu'))closeMenu();
    });
    account.addEventListener('click',()=>{
      if(!state.authenticated){location.assign('/login');return;}
      const existing=$('.global-header-menu');if(existing){closeMenu();return;}
      const menu=document.createElement('div');menu.className='global-header-menu';
      menu.setAttribute('role','menu');
      account.setAttribute('aria-expanded','true');
      menu.innerHTML='<a href="/account">个人中心</a><a href="/account/points">积分流水</a><button type="button">退出登录</button>';
      menu.querySelector('button').addEventListener('click',async()=>{
        clearRequestCache();
        await fetch('/api/auth?action=logout',{method:'POST',credentials:'same-origin'}).catch(()=>{});
        location.replace('/about');
      });
      for(const item of menu.children)item.setAttribute('role','menuitem');
      nav.append(menu);
    });
  }
  function renderSignin(){
    signin.hidden=!showAccountActions||!state.authenticated||state.unlimited;
    signin.classList.toggle('is-signed',Boolean(state.signedToday));
    signin.querySelector('span').textContent=state.signedToday?'已签到':'签到';
    signin.setAttribute('aria-label',state.signedToday?'查看每日签到（今日已签到）':'进入每日签到页面');
    points.hidden=!showAccountActions||!state.authenticated;
    account.setAttribute('aria-label',state.authenticated?'个人中心':'登录');
    if(ownsAccount)account.title=state.authenticated?'个人中心':'登录';
  }
  renderSignin();
  async function refresh(){
    if(busy)return;
    busy=true;
    try{
      const accountRequest=readAccount();
      const pointsRequest=showAccountActions?readPoints().catch(()=>null):null;
      const {response:auth,payload:a}=await accountRequest;
      state.enabled=a.enabled!==false;
      state.authenticated=Boolean(a.user) || !state.enabled;
      if(!state.authenticated){state.signedToday=null;renderSignin();return;}
      if (!showAccountActions) { renderSignin(); return; }
      const pointsResult=await pointsRequest;
      if(!pointsResult){renderSignin();return;}
      const {response:res,payload:p}=pointsResult;
      if(!res.ok){renderSignin();return;}
      state.unlimited=Boolean(p.unlimited);
      state.signedToday=Boolean(p.signedToday);
      updateNavPoints(p);renderSignin();
    }catch{renderSignin();}
    finally{busy=false;if(refreshAgain){refreshAgain=false;refresh();}}
  }
  refresh();
  window.addEventListener('focus',refresh);
  window.addEventListener('pageshow',event=>{if(event.persisted)refresh();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
  window.addEventListener('se:points-updated',()=>{if(busy)refreshAgain=true;else refresh();});
}
export function updateNavPoints(payload){
  if(payload?.balance==null)return;
  const label=payload.unlimited?'不限额':Number(payload.balance).toLocaleString('zh-CN');
  const node=$('#nav-points span');if(node)node.textContent=label;
  const link=$('#nav-points');if(link)link.setAttribute('aria-label',payload.unlimited?'积分不限额': '剩余 '+label+' 积分');
}
