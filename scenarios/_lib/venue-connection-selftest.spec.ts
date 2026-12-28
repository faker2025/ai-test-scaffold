// 受管浏览器离线回归。所有事件和页面都是替身，不启动 Chrome、不访问环境。
import { EventEmitter } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { connectionProblem, watchBrowser } from './managed-browser';
import { finalReport, matchBets, type Visit } from '../娱乐场馆游戏投注与资金对账/ai';
import { checkConnection, createVenueLedger, interruption, interruptionText, loadHome, readVenueLedger, reviewClock, visitVenues, type Job } from '../娱乐场馆游戏投注与资金对账/venue-sequence';
import { pollVenues } from '../娱乐场馆游戏投注与资金对账/verify';

const names = ['OP彩票', 'EB体育', 'OP体育', 'PP电子', 'OP电竞', 'EB真人'] as const;
const jobs: Job[] = names.map(venue => ({ venue, wallet: venue }));
function mockRun() {
  const browser = Object.assign(new EventEmitter(), { isConnected: () => true });
  const page = Object.assign(new EventEmitter(), { isClosed: () => false });
  const guard = watchBrowser(browser as unknown as Browser, page as unknown as Page, async () => {});
  const visits: Visit[] = [], recovered: string[] = [], announced: string[] = [];
  const recover = async (venue: string) => { recovered.push(venue); return true; };
  const progress = async (v: Visit) => { announced.push(v.venue); };
  return { browser, page, guard, visits, recovered, announced, recover, progress };
}

test('第一场已记尝试时断线，保留原单，不回收、不进后五场、不建议重投', async () => {
  const s = mockRun();
  const opened: string[] = [];
  const result = visitVenues(jobs, s.visits, s.guard, {
    ...s,
    play: async (job, draft) => {
      opened.push(job.venue);
      draft.bets.push({ venue: job.venue, game: '模拟游戏', stake: 1, at: 1, seen: false });
      s.browser.emit('disconnected');
      throw Error('页面检查超时');
    },
  });
  await expect(result).rejects.toThrow('浏览器连接已断开');
  expect(opened).toEqual(['OP彩票']);
  expect(s.recovered).toEqual([]);
  expect(s.announced).toEqual([]);
  expect(s.visits).toHaveLength(1);
  expect(s.visits[0]).toMatchObject({ interrupted: true, returned: false, bets: [{ stake: 1 }] });
  const note = interruptionText(interruption(s.visits[0].problem!, names, s.visits), '20000101-000001');
  const report = finalReport('模拟', 1, s.visits, new Map(), [note]);
  expect(report.ok).toBe(false);
  expect(report.text).toContain('BLOCKED');
  expect(report.text).toContain('未执行：EB体育、OP体育、PP电子、OP电竞、EB真人');
  expect(report.text).toContain('20000101-000001');
  expect(report.text).not.toContain('换一个游戏');
  s.guard.dispose();
});

test('中断后查到原单仍保留未测名单、回收待核和整轮阻塞，复核不写原流水', async ({}, info) => {
  const file = info.outputPath('round.jsonl');
  const visit = { venue: names[0], from: 1000, to: 1000, picks: [] };
  const bet = { venue: names[0], game: '模拟游戏', stake: 1, at: 1500, seen: false };
  const writer = createVenueLedger(file, 1);
  try {
    writer.save({ visit });
    writer.save({ bet });
    writer.save({ interruption: interruption('浏览器连接已断开', names, [
      { ...visit, bets: [bet], interrupted: true, to: 2000, returned: false },
    ]) });
  } finally { writer.close(); }
  const before = readFileSync(file, 'utf8');
  const { visits, count, notes } = readVenueLedger(file, '20000101-000001');
  expect(visits).toHaveLength(1);
  expect(visits[0]).toMatchObject({ interrupted: true, returned: false, to: 2000, bets: [bet] });
  const check = matchBets(visits[0], [{ id: 'MOCK-1', amount: 1, at: bet.at }]);
  expect(check.missing).toHaveLength(0);
  const report = finalReport('复核', count!, visits, new Map([[visits[0], check]]), notes);
  expect(report.ok).toBe(false);
  for (const label of ['BLOCKED', '后台全部查到', 'MOCK-1', '余额未确认收回', '不补投',
    '未执行：EB体育、OP体育、PP电子、OP电竞、EB真人']) expect(report.text).toContain(label);
  expect(report.text).not.toContain('换一个游戏');
  expect(readFileSync(file, 'utf8')).toBe(before);
});

test('场间中断不能污染前一个已回收场馆，未开始项仍不能按整轮通过', async ({}, info) => {
  const file = info.outputPath('between.jsonl');
  const visit = { venue: names[0], from: 1000, to: 2000, picks: [], bets: [], returned: true };
  const writer = createVenueLedger(file, 1);
  try {
    writer.save({ visit });
    writer.save({ interruption: interruption('页面已关闭', names, [visit]) });
  } finally { writer.close(); }
  const { visits, notes } = readVenueLedger(file, '20000101-000002');
  expect(visits[0].returned).toBe(true);
  expect(visits[0].interrupted).toBeUndefined();
  expect(notes[0]).toContain('[中断] 页面已关闭，未执行：EB体育');
});

test('旧格式流水可复核，同名新轮次创建必须失败且不能碰旧记录', async ({}, info) => {
  const file = info.outputPath('legacy.jsonl');
  const before = [{ count: 2 }, { visit: { venue: '', from: 500, to: 500, picks: [] } }, { venue: '甲场馆' },
    { bet: { venue: '甲场馆', game: '测试游戏', at: 800, stake: 2, seen: false } }].map(e => JSON.stringify(e)).join('\n');
  writeFileSync(file, before, { flag: 'wx' });
  expect(() => createVenueLedger(file, 1)).toThrow(/EEXIST/);
  const saved = readVenueLedger(file, '20000101-000003');
  expect(saved.count).toBe(2);
  expect(saved.notes).toEqual([]);
  expect(saved.visits[0]).toMatchObject({ venue: '甲场馆', to: 800, picks: ['测试游戏'] });
  expect(readFileSync(file, 'utf8')).toBe(before);
});

test('普通业务异常不误判成浏览器断开，其他场馆继续', async () => {
  const s = mockRun();
  await visitVenues(jobs, s.visits, s.guard, {
    ...s,
    play: async (job, draft) => {
      if (job.venue === names[0]) {
        checkConnection(s.guard, Error('场馆维护'));
        draft.problem = '场馆维护';
      }
      return draft;
    },
  });
  expect(s.visits.map(v => v.venue)).toEqual(names);
  expect(s.recovered).toEqual(names);
  expect(s.announced).toEqual(names.slice(0, -1));
  expect(s.visits.some(v => v.interrupted)).toBe(false);
  s.guard.dispose();
});

test('页面导航失败与断线分开报告，只有成功的页面操作登记活动', async () => {
  let activity = 0;
  const guard = { check() {}, activity: async () => { activity++; } };
  expect(await loadHome(guard, async () => null)).toContain('没有收到页面响应');
  expect(await loadHome(guard, async () => ({ status: () => 503 }))).toContain('HTTP 503');
  expect(await loadHome(guard, async () => { throw Error('page.goto: Timeout 200ms http://mock.invalid/auth'); }))
    .toBe('首页未打开：页面加载超时');
  await expect(loadHome(guard, async () => { throw Error('page.goto: Connection closed'); })).rejects.toThrow('Connection closed');
  expect(activity).toBe(0);
  expect(await loadHome(guard, async () => ({ status: () => 200 }))).toBeUndefined();
  expect(activity).toBe(1);
});

test('页面关闭发生在场间，不能把未开始的第二场记失败', async () => {
  const s = mockRun();
  await expect(visitVenues(jobs, s.visits, s.guard, {
    ...s,
    play: async (_, draft) => draft,
    progress: async () => { s.page.emit('close'); },
  })).rejects.toThrow('页面已关闭');
  expect(s.visits.map(v => v.venue)).toEqual([names[0]]);
  expect(s.recovered).toEqual([names[0]]);
  expect(s.visits[0].interrupted).toBeUndefined();
  s.guard.dispose();
});

test('钱包回收遇到连接关闭，事件还没到也必须停，错误不能包含连接信息', async () => {
  const s = mockRun();
  const error = Error('page.goto: Target page, context or browser has been closed\nws://mock.invalid/private');
  await expect(visitVenues(jobs, s.visits, s.guard, {
    ...s,
    play: async (_, draft) => draft,
    recover: async () => { checkConnection(s.guard, error); return true; },
  })).rejects.toThrow(error);
  expect(s.visits).toHaveLength(1);
  expect(s.visits[0]).toMatchObject({ interrupted: true, problem: connectionProblem(error), returned: false });
  expect(s.visits[0].problem).not.toContain('private');
  s.guard.dispose();
});

test('后台查单轮询等待期间掉线，立即结束等待，不发第二次请求', async () => {
  test.setTimeout(5000);
  const s = mockRun();
  let requests = 0;
  const wait = pollVenues([names[0]], async () => {
    requests++;
    return 'retry';
  }, reviewClock(s.guard));
  setImmediate(() => s.browser.emit('disconnected'));
  await expect(wait).rejects.toThrow('浏览器连接已断开');
  expect(requests).toBe(1);
  s.guard.dispose();
});
