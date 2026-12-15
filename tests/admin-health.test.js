// 管理后台「看板更新」（2026-12-05）：排程推算、状态判定、任务统计、读取失败时不报错。
import { it, expect, describe } from 'vitest';
import { BOARDS, expectedSince, boardStatus, summarizeRuns, kvTime, readHealth } from '../api/_lib/admin-health.js';
import { delta, funnelHtml, todoItems, healthSummary } from '../public/admin/dashboard.js';

const board = (key) => BOARDS.find((b) => b.key === key);
const sh = (s) => new Date(`${s}+08:00`); // 北京时间

describe('排程推算', () => {
  it('盘中：最近 45 分钟内要有写入', () => {
    expect(expectedSince(board('emotion'), sh('2026-12-04T11:00:00')).since.toISOString()).toBe(sh('2026-12-04T10:15:00').toISOString());
  });
  it('收盘后看今天收盘，周末与开盘前看上一个交易日收盘', () => {
    expect(expectedSince(board('emotion'), sh('2026-12-04T17:00:00')).since.toISOString()).toBe(sh('2026-12-04T14:55:00').toISOString());
    expect(expectedSince(board('emotion'), sh('2026-12-06T12:00:00')).since.toISOString()).toBe(sh('2026-12-04T14:55:00').toISOString());
    expect(expectedSince(board('emotion'), sh('2026-12-07T09:40:00')).since.toISOString()).toBe(sh('2026-12-04T14:55:00').toISOString());
  });
  it('休市的工作日按非交易日处理', () => {
    const closed = new Set(['2026-12-04']);
    expect(expectedSince(board('emotion'), sh('2026-12-04T17:00:00'), closed).since.toISOString()).toBe(sh('2026-12-03T14:55:00').toISOString());
  });
  it('检查点：看点按早报 / 午间 / 收评；金价周二至周六', () => {
    expect(expectedSince(board('kandian'), sh('2026-12-04T13:00:00')).note).toContain('午间');
    expect(expectedSince(board('kandian'), sh('2026-12-04T07:00:00')).since.toISOString()).toBe(sh('2026-12-03T15:30:00').toISOString());
    expect(expectedSince(board('gold'), sh('2026-12-07T12:00:00')).since.toISOString()).toBe(sh('2026-12-05T06:00:00').toISOString());
  });
});

describe('状态与任务', () => {
  const exp = { since: sh('2026-12-04T14:55:00') };
  it('按时写入为正常；过期且最近一次任务失败为失败，否则为延迟', () => {
    expect(boardStatus('2026-12-04T07:35:00Z', exp, null)).toBe('ok');
    expect(boardStatus('2026-12-04T05:00:00Z', exp, { conclusion: 'failure' })).toBe('failed');
    expect(boardStatus('2026-12-04T05:00:00Z', exp, { conclusion: 'success' })).toBe('late');
    expect(boardStatus(null, exp, null)).toBe('missing');
  });
  it('今天的成功 / 失败按北京时间计', () => {
    const runs = [
      { id: 3, status: 'completed', conclusion: 'failure', run_started_at: '2026-12-04T17:00:00Z', html_url: 'u3' }, // 12-05 01:00
      { id: 2, status: 'completed', conclusion: 'success', run_started_at: '2026-12-04T07:00:00Z' },
      { id: 1, status: 'completed', conclusion: 'failure', run_started_at: '2026-12-04T03:00:00Z', html_url: 'u1' }
    ];
    const s = summarizeRuns(runs, sh('2026-12-04T20:00:00'));
    expect(s.today).toEqual({ success: 1, failure: 1, running: 0 });
    expect(s.lastFailure.url).toBe('u1');
    expect(s.latest.id).toBe(3);
  });
  it('kv 数据时间：优先数据本身，看点取最新一篇', () => {
    expect(kvTime({ value: { capturedAt: 'a', tradingDate: '20261204' }, updatedAt: 'b' })).toEqual({ at: 'a', detail: '交易日 20261204' });
    expect(kvTime({ value: [{ generatedAt: '2026-12-04T03:00:00Z', title: '午间' }, { generatedAt: '2026-12-04T08:00:00Z' }] }).at).toBe('2026-12-04T08:00:00Z');
  });
  it('读不到 GitHub 时不报错，标为「读不到」', async () => {
    const fetchImpl = async (url) => String(url).includes('raw.githubusercontent')
      ? Response.json({ value: { capturedAt: '2026-12-04T07:35:00Z', tradingDate: '20261204' }, updatedAt: '2026-12-04T07:35:00Z' })
      : new Response('no', { status: 500 });
    const h = await readHealth({ fetchImpl, now: sh('2026-12-04T17:00:00'), fresh: true });
    expect(h.boards.find((b) => b.key === 'emotion').status).toBe('ok');
    expect(h.boards.find((b) => b.key === 'gold').status).toBe('unknown');
    expect(h.boards.find((b) => b.key === 'emotion').runs).toBeNull();
  });
});

describe('总览呈现', () => {
  it('对比前 7 日与漏斗转化率', () => {
    expect(delta(5, 3)).toEqual({ text: '+2', tone: 'up' });
    expect(delta(2, 2).text).toBe('持平');
    const html = funnelHtml({ week: { about: 100, login: 30, send: 10, signup: 5, returned: 2 }, prev: { about: 80 } });
    expect(html).toContain('30%');
    expect(html).toContain('（+20）');
  });
  it('待办与看板摘要', () => {
    const items = todoItems({ candidates: 0, bannersLive: 1, codesEnding: 1, mailConfigured: false }, { boards: [{ name: '金价', status: 'late' }] });
    expect(items.map((i) => i[1]).join('|')).toContain('金价');
    expect(items.map((i) => i[1]).join('|')).toContain('兑换码 3 天内到期');
    expect(healthSummary({ boards: [{ status: 'ok' }], closedToday: true })).toBe('1 个看板都已按排程更新（今天休市）');
  });
});

describe("看板更新完整性", () => {
  it("午休不误报，也不放过缺失的午盘", () => {
    const expected = expectedSince(board("emotion"), sh("2026-12-15T13:05:00"));
    expect(boardStatus(sh("2026-12-15T11:32:00"), expected)).toBe("ok");
    expect(boardStatus(sh("2026-12-15T11:02:00"), expected)).toBe("late");
    expect(boardStatus(sh("2026-12-15T11:32:00"), expectedSince(board("emotion"), sh("2026-12-15T13:20:00")))).toBe("late");
  });

  it("同日失败与旧行情不构成休市，只有明确的休市结果才跳过", async () => {
    const now = sh("2026-12-15T11:10:00");
    const read = (status) => readHealth({ fresh: true, now, fetchImpl: async (url) => Response.json({
      value: url.includes("cron_last-run") ? { status, startedAt: now.toISOString() }
        : { tradingDate: "20261214", capturedAt: "2026-12-14T07:35:00Z" }
    }) });
    const failed = await read("error");
    expect(failed.closedToday).toBe(false);
    expect(failed.boards.find((b) => b.key === "emotion").status).toBe("late");
    expect((await read("holiday")).closedToday).toBe(true);
  });

  it("收盘已更新但 09:30 缺采时列明时段，15:35 重算不能填补", async () => {
    const now = sh("2026-12-15T15:55:00");
    const history = ["10:02","10:32","11:02","11:32","13:02","13:32","14:02","14:32","15:02","15:35"]
      .map((time) => ({ inSession: true, record: { capturedAt: sh("2026-12-15T" + time + ":00").toISOString() } }));
    const health = await readHealth({ fresh: true, now, fetchImpl: async (url) => Response.json(url.includes("/history/") ? history
      : { value: { capturedAt: "2026-12-15T07:35:00Z", tradingDate: "20261215" } }) });
    expect(health.boards.find((b) => b.key === "emotion")).toMatchObject({ status: "incomplete", detail: "交易日 20261215 · 缺少采样 09:30" });
    expect(health.boards.map((b) => b.workflow)).toEqual(expect.arrayContaining(["active-etf.yml","macro.yml","decision.yml"]));
  });
});
