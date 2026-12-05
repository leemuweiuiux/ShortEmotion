// @vitest-environment happy-dom
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { initRedemption } from '../public/admin/redemption.js';
import { initEvents } from '../public/admin/events.js';
import { BALANCE_BUCKETS } from '../public/admin/overview.js';
import { initDashboard } from '../public/admin/dashboard.js';
import { buildUsageTree, usageRowsHtml } from '../public/admin/usage-tree.js';
import { initInsights } from '../public/admin/insights.js';
import { initOps } from '../public/admin/ops.js';
const html = readFileSync('public/admin/index.html','utf8');
const $=s=>document.querySelector(s);
beforeEach(()=>{document.documentElement.innerHTML=html.replace(/<link[^>]*>/g,'').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'');sessionStorage.clear();});
afterEach(()=>{vi.unstubAllGlobals();document.documentElement.innerHTML='';});
it('概览完整初始化：漏斗、核心数字、待办、看板更新可渲染，并切换兑换码管理',async()=>{
 const dash={generatedAt:'2026-12-05T08:00:00Z',totalUsers:51,windows:{today:{about:17,login:3,send:3,signup:0,returned:0},week:{about:99,login:29,send:11,signup:3,returned:0,active:7,dauAvg:1.9,pv:374,visitors:125},prev:{about:75,login:30,send:10,signup:4,returned:1,active:8,dauAvg:1.7,pv:328,visitors:104}},
  recentUsers:[{code:'U-ABC123',signedUpAt:'2026-12-03T02:00:00Z',source:'qr',lastActive:'2026-12-03',activeDays30:1,watch:2,features:['shortemotion']}],todo:{candidates:2,bannersLive:0,mailConfigured:true,mail:{all:0}}};
 const health={generatedAt:'2026-12-05T08:00:00Z',boards:[{key:'emotion',name:'短线情绪',status:'ok',lastWrite:'2026-12-05T07:35:00Z',rule:'收盘快照',runs:{today:{success:9,failure:0,running:0},latest:null,lastFailure:null}},{key:'gold',name:'金价',status:'late',lastWrite:'2026-12-03T23:50:00Z',expectedSince:'2026-12-04T22:00:00Z',rule:'每天 11:00 前',runs:{today:{success:0,failure:1,running:0},latest:{conclusion:'failure'},lastFailure:{at:'2026-12-05T02:30:00Z',step:'Generate snapshot',url:'https://github.com/x'}}}]};
 vi.stubGlobal('fetch',vi.fn(async url=>{const u=String(url);return Response.json(u.includes('redemption-list')?{ok:true,rows:[]}:u.includes('action=dashboard')?dash:u.includes('action=health')?health:{generatedAt:'2026-11-05T02:00:00Z',usage:{rows:[]},balances:{accounts:0},points:{},limits:{maxAmount:1000,dailyLimit:50,undoMinutes:10}});}));
 const source=readFileSync('public/admin/admin.js','utf8').replace(/^import .*;\n/gm,'');
 new Function('BALANCE_BUCKETS','initRedemption','initEvents','buildUsageTree','usageRowsHtml','openDateRange','rangeLabel','initInsights','initOps','initDashboard',source)(BALANCE_BUCKETS,initRedemption,initEvents,buildUsageTree,usageRowsHtml,()=>{},()=>null,initInsights,initOps,initDashboard);
 await vi.waitFor(()=>expect($('#dash-funnel').children.length).toBe(5));
 expect($('#paid-features')).toBeNull();
 expect($('#dash-funnel').textContent).toContain('（+24）');
 expect($('#dash-kpis').children.length).toBe(6);
 expect($('#iu-recent').textContent).toContain('分享图二维码');
 await vi.waitFor(()=>expect($('#dash-health-summary').textContent).toBe('2 个看板：1 个正常，1 个异常'));
 expect($('#dash-todo').textContent).toContain('1 个看板更新异常：金价');
 expect($('#dash-todo').textContent).toContain('2 个新闻发现的候选事件待登记');
 expect($('#health-rows').textContent).toContain('Generate snapshot');
 expect($('#balance-bars').children.length).toBe(6);
 document.querySelector('[data-tab="redemption"]').click();
 expect($('#tab-overview').hidden).toBe(true);expect($('#tab-redemption').hidden).toBe(false);
 await vi.waitFor(()=>expect($('#code-list').textContent).toContain('没有符合条件'));
});
it('定向码生成表单校验邮箱、去重，生成后直接打开分享面板（链接、文案、卡片）',async()=>{
 const code={id:'test-id',name:'测试活动',code:'ABCD1234ABCD1234ABCD',mode:'targeted',amount:100,max_claims:1,claimed:0,issued:0,status:'active',audience:'all'};
 const api=vi.fn(async (query,options)=>{
  if(query.includes('create'))return {ok:true,code};
  if(query.includes('detail'))return {ok:true,code,claims:[],targets:[{email:'a@example.com',claimed:false}]};
  return {ok:true,rows:[code]};
 });
 initRedemption({api,toast:vi.fn(),confirmSheet:vi.fn(),onChange:vi.fn()});
 $('#code-new').click();const e=$('#code-form').elements;
 e.namedItem('name').value='测试活动';e.mode.value='targeted';e.mode.dispatchEvent(new Event('change'));
 expect($('#code-limit-field').hidden).toBe(true);expect($('#code-email-field').hidden).toBe(false);expect($('#code-audience-field').hidden).toBe(true);
 e.amount.value='100';e.emails.value='A@example.com\na@example.com';$('#code-form').dispatchEvent(new Event('input'));
 expect($('#code-email-count').textContent).toContain('已识别 1 个');
 expect($('#code-budget').textContent).toBe('最多发出 1 人 × 100 分 = 100 分');
 $('#code-form').dispatchEvent(new Event('submit',{cancelable:true}));
 await vi.waitFor(()=>expect(api.mock.calls.some(([q])=>q.includes('create'))).toBe(true));
 const payload=api.mock.calls.find(([q])=>q.includes('create'))[1].body;
 expect(payload).toMatchObject({name:'测试活动',mode:'targeted',amount:100,emails:['a@example.com'],audience:'all',codeStyle:'short'});
 await vi.waitFor(()=>expect($('#cc-code').textContent).toBe('ABCD-1234-ABCD-1234-ABCD'));
 expect($('#code-share-dialog').open).toBe(true);
 expect($('#share-preview').textContent).toContain('点击领取：https://www.lfjmwl.com/redeem?code=ABCD1234ABCD1234ABCD');
 expect($('#cc-rules').textContent).toContain('仅限受邀账号');
 expect($('#code-card').innerHTML).not.toContain('<script>');
});
it('自定义口令与领取对象写进请求；不限人数且长期有效要再按一次才生成',async()=>{
 const api=vi.fn(async query=>query.includes('create')?{ok:true,code:{id:'x',name:'口令',code:'LFJ2026',mode:'unlimited',amount:20,audience:'new'}}:{ok:true,rows:[]});
 initRedemption({api,toast:vi.fn(),confirmSheet:vi.fn(),onChange:vi.fn()});
 $('#code-new').click();const e=$('#code-form').elements;
 expect(e.expiresAt.value).toMatch(/T23:59$/); // 默认 7 天后截止
 e.namedItem('name').value='口令';e.mode.value='unlimited';e.mode.dispatchEvent(new Event('change'));e.amount.value='20';e.audience.value='new';
 document.querySelector('[data-code-style="custom"]').click();e.customCode.value='lfj-2026';e.customCode.dispatchEvent(new Event('input'));
 expect(e.customCode.value).toBe('LFJ2026');
 document.querySelector('[data-expiry=""]').click();
 expect($('#code-budget').classList.contains('warn')).toBe(true);
 $('#code-form').dispatchEvent(new Event('submit',{cancelable:true}));
 await vi.waitFor(()=>expect($('#code-error').hidden).toBe(false));
 expect(api.mock.calls.some(([q])=>q.includes('create'))).toBe(false);
 expect($('#code-create').textContent).toBe('仍然生成');
 $('#code-form').dispatchEvent(new Event('submit',{cancelable:true}));
 await vi.waitFor(()=>expect(api.mock.calls.some(([q])=>q.includes('create'))).toBe(true));
 expect(api.mock.calls.find(([q])=>q.includes('create'))[1].body).toMatchObject({customCode:'LFJ2026',audience:'new',expiresAt:null,mode:'unlimited'});
 await vi.waitFor(()=>expect($('#cc-code').textContent).toBe('LFJ2026'));
});
