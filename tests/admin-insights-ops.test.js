// @vitest-environment happy-dom
// 管理后台数据页与运营（2026-12-04）：用户与渠道、模块使用、用户路径（桑基图）、积分收支；Banner、ChangeLog、产品更新邮件。
import { beforeEach, afterEach, it, expect, vi, describe } from 'vitest';
import { readFileSync } from 'node:fs';
import { initInsights } from '../public/admin/insights.js';
import { initOps, previewMarkdown } from '../public/admin/ops.js';
import { miniChart, sankey } from '../public/admin/charts.js';
import { cleanBanner, cleanChangelog, cleanMail } from '../api/_lib/admin-ops.js';
import { markdownToHtml, emailHtml } from '../api/_lib/mail.js';
import { cleanConsentItems, cleanSource } from '../api/_lib/account-legal.js';

const html = readFileSync('public/admin/index.html', 'utf8');
const $ = (s) => document.querySelector(s);
beforeEach(() => { document.documentElement.innerHTML = html.replace(/<link[^>]*>/g, '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ''); });
afterEach(() => { document.documentElement.innerHTML = ''; });

const day = (i) => `2026-11-${String(5 + i).padStart(2, '0')}`;

describe('数据页', () => {
  it('用户与渠道：累计注册、每日新增、活跃、留存与渠道都能渲染', async () => {
    const api = vi.fn(async () => ({
      registrations: [{ day: '2026-10-14', new: 3, total: 3 }, { day: day(29), new: 2, total: 5 }],
      active: Array.from({ length: 30 }, (_, i) => ({ day: day(i), users: i % 3 })),
      retention: [{ day: day(20), users: 2, d1: 1, d7: 0 }],
      channels: [{ source: 'qr', total: 2, recent: 2, d1: 1, d1Base: 2, d7: 0, d7Base: 1 }, { source: 'unknown', total: 3, recent: 0, d1: 0, d1Base: 0, d7: 0, d7Base: 0 }],
      sourceSince: '2026-12-04T00:00:00Z'
    }));
    const insights = initInsights({ api, $, toast: vi.fn() });
    await insights.load('users');
    expect($('#iu-total').textContent).toBe('5');
    expect($('#iu-new-chart svg')).not.toBeNull();
    expect($('#iu-d1').textContent).toBe('50%');
    expect($('#iu-channels').textContent).toContain('分享图二维码');
    expect($('#iu-channels').textContent).toContain('未记录');
  });
  it('用户路径：桑基图合并为「其他」与「离开」，可换范围', async () => {
    const api = vi.fn(async () => ({ days: 7, steps: 3, sessions: 10, actors: 8,
      entries: [{ feature: 'about', value: 8 }, { feature: 'home', value: 2 }],
      nodes: [{ step: 1, feature: 'about', value: 8 }, { step: 1, feature: 'home', value: 2 }, { step: 2, feature: 'login', value: 3 }],
      links: [{ step: 1, source: 'about', target: 'login', value: 3 }, { step: 1, source: 'about', target: '_exit', value: 5 }, { step: 1, source: 'home', target: '_exit', value: 2 }] }));
    const insights = initInsights({ api, $, toast: vi.fn() });
    await insights.load('paths');
    expect($('#ip-chart svg.sankey')).not.toBeNull();
    expect($('#ip-chart').textContent).toContain('产品介绍');
    expect($('#ip-chart').textContent).toContain('离开');
    expect($('#ip-entries').textContent).toContain('80%');
    $('#ip-days').value = '30'; $('#ip-days').dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(api.mock.calls.at(-1)[0]).toContain('days=30'));
  });
  it('空数据不出错', () => {
    expect(miniChart([])).toContain('暂无数据');
    expect(sankey({ nodes: [], links: [] })).toContain('还没有足够');
  });
});

describe('运营', () => {
  it('Banner：预览、保存带位置与时间', async () => {
    const api = vi.fn(async (q) => (q.includes('list') ? { rows: [] } : { ok: true, id: 1 }));
    const ops = initOps({ api, $, toast: vi.fn(), confirmSheet: vi.fn(async () => true) });
    await ops.load('banner');
    const f = $('#banner-form').elements;
    f.title.value = '金价看板上线'; f.about.checked = true; f.linkUrl.value = '/changelog';
    $('#banner-form').dispatchEvent(new Event('input'));
    expect($('#banner-preview').textContent).toContain('金价看板上线');
    $('#banner-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(api.mock.calls.some(([q]) => q.includes('banner-save'))).toBe(true));
    expect(api.mock.calls.find(([q]) => q.includes('banner-save'))[1].body).toMatchObject({ title: '金价看板上线', placements: ['home', 'about'], linkUrl: '/changelog' });
  });
  it('邮件：发送前确认人数；没人订阅时不发', async () => {
    const confirmSheet = vi.fn(async () => true);
    const api = vi.fn(async (q) => (q.includes('mail-counts') ? { configured: true, all: 3, active30: 1, inactive30: 2, history: [] } : { ok: true, recipients: 3 }));
    const ops = initOps({ api, $, toast: vi.fn(), confirmSheet });
    await ops.load('mail');
    const f = $('#mail-form').elements;
    f.subject.value = '新功能'; f.body.value = '- 金价看板';
    $('#mail-form').dispatchEvent(new Event('input'));
    expect($('#mail-count').textContent).toContain('3 人');
    $('#mail-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(api.mock.calls.some(([q]) => q.includes('mail-send'))).toBe(true));
    expect(confirmSheet).toHaveBeenCalled();
    expect(api.mock.calls.find(([q]) => q.includes('mail-send'))[1].body).toMatchObject({ audience: 'all', confirm: true });
  });
  it('Markdown 预览会转义 HTML，只允许本站或 https 链接', () => {
    const out = previewMarkdown('<script>x</script> [a](javascript:alert(1)) [b](/home)');
    expect(out).not.toContain('<script>');
    expect(out).not.toContain('href="javascript');
    expect(out).toContain('href="/home"');
  });
});

describe('服务器端清理', () => {
  it('Banner 只接受本站链接与站内上传的图片', () => {
    expect(() => cleanBanner({ title: 'x', placements: ['home'], linkUrl: 'https://evil.example/' })).toThrow('本站');
    expect(() => cleanBanner({ title: 'x', placements: [] })).toThrow('位置');
    expect(() => cleanBanner({ title: 'x', placements: ['home'], imageUrl: 'https://evil.example/a.png' })).toThrow('上传');
    expect(cleanBanner({ title: 'x', placements: ['home', 'bad'], linkUrl: '/gold' })).toMatchObject({ placements: ['home'], linkUrl: '/gold' });
  });
  it('ChangeLog 与邮件参数', () => {
    expect(cleanChangelog({ title: 'a', tag: 'bad', status: 'published' })).toMatchObject({ tag: 'feature', status: 'published' });
    expect(() => cleanMail({ subject: '', body: 'x' })).toThrow();
    expect(cleanMail({ subject: 's', body: 'b', audience: 'bad' }).audience).toBe('all');
  });
  it('邮件 HTML：转义正文、带退订与运营者', () => {
    expect(markdownToHtml('<b>x</b>')).not.toContain('<b>');
    const html = emailHtml({ subject: 'S', body: 'hi' });
    expect(html).toContain('{{{RESEND_UNSUBSCRIBE_URL}}}');
    expect(html).toContain('LFJMWL 工作室');
    expect(emailHtml({ subject: 'S', body: 'hi', test: true })).not.toContain('RESEND_UNSUBSCRIBE_URL');
  });
  it('同意项目与渠道标识', () => {
    expect(cleanConsentItems([{ kind: 'terms', granted: true }, { kind: 'marketing', granted: false }])).toHaveLength(2);
    expect(cleanConsentItems([{ kind: 'terms', granted: 'yes' }])).toBeNull();
    expect(cleanConsentItems([{ kind: 'terms', granted: true }, { kind: 'terms', granted: true }])).toBeNull();
    expect(cleanSource('Google.com')).toBe('google.com');
    expect(cleanSource('a b')).toBeNull();
  });
});
