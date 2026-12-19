// 仅使用离线页面、合成数据和本机脱敏截图。不要在此文件加载用户配置。
import { test, expect } from '@playwright/test';
import { Journal, amounts, describe, planFrom, playOnce, ledgerRoot, localDay, localTime, ownerId, UnresolvedRound } from '../娱乐场馆游戏投注与资金对账/run';
import { lockPort, lockRun } from './run-lock';
import { openSession } from '../娱乐场馆游戏投注与资金对账/session';
import { SportsLedger } from '../体育单关串关与资金对账/ledger';
import { verifyOrders } from '../娱乐场馆游戏投注与资金对账/verify';
import { matchOrders, orderDays } from '../娱乐场馆游戏投注与资金对账/admin';
import { Evidence } from '../娱乐场馆游戏投注与资金对账/evidence';
import { needsQuery, ordersVerified, reviewCandidate, switchStatus, type Resolution } from '../娱乐场馆游戏投注与资金对账/review';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkWallet } from '../娱乐场馆游戏投注与资金对账/wallet-checks';
import { checkVerify } from '../娱乐场馆游戏投注与资金对账/verify-checks';
import { reconcileWallet } from '../娱乐场馆游戏投注与资金对账/wallet';
import { checkEbSlidingPanel, checkSports } from '../娱乐场馆游戏投注与资金对账/sports-checks';
import { checkEbSubmission } from '../娱乐场馆游戏投注与资金对账/eb-submit-checks';
import { checkLiveSelection } from '../娱乐场馆游戏投注与资金对账/live-checks';
import { checkSportsOpening, checkSportsTransfers } from '../娱乐场馆游戏投注与资金对账/sports-wallet-checks';
import { checkAdmin, checkAdminUI } from '../娱乐场馆游戏投注与资金对账/admin-checks';
import { checkLottery } from '../娱乐场馆游戏投注与资金对账/lottery-checks';
import { checkSlots } from '../娱乐场馆游戏投注与资金对账/slots-checks';
import { availableRound, playLive } from '../娱乐场馆游戏投注与资金对账/live';
import { venues, type Attempt } from '../娱乐场馆游戏投注与资金对账/model';

test.use({ offline: true, viewport: { width: 393, height: 659 }, deviceScaleFactor: 1, isMobile: false });
const settings = {
  TESTENV_NAME: 'uat', TESTENV_VENUES: venues.join(','), SCENARIO_VENUE_MODE: 'new',
  SCENARIO_VENUE_SANDBOX: '1', SCENARIO_VENUE_RUN: '20261216-06', SCENARIO_VENUE_ONLY: 'OP彩票',
};
const plan = (overrides = {}) => planFrom({ ...settings, ...overrides }, '2026-12-16');
const matched = (matchedAttempts: Attempt[]) => ({ matchedAttempts, possibleAttempts: [], slotPayouts: new Map<Attempt, number>() });

test('只读查单忽略投注额度，计划和新轮次仍拒绝超限', () => {
  const low = { SCENARIO_VENUE_ONLY: 'OP体育', SCENARIO_VENUE_LIMIT: '5' };
  for (const mode of ['date', 'review', 'check']) {
    const p = plan({ ...low, SCENARIO_VENUE_MODE: mode, SCENARIO_VENUE_SANDBOX: '0',
      SCENARIO_VENUE_RUN: mode === 'check' ? '20261216-06' : '2026-12-16' });
    expect(describe(p)).toMatch(/不投注|仅查原轮次/);
  }
  for (const mode of ['new', 'preview']) expect(() =>
    plan({ ...low, SCENARIO_VENUE_MODE: mode })).toThrow(/超过本轮上限/);
});

test('只读复核、指定日期、原单复查和新轮次共用锁，失败后释放', async ({}, info) => {
  const root = info.outputPath('sessions');
  const active = await lockRun(['mock']);
  try {
    for (const mode of ['review', 'date', 'check', 'new'] as const) {
      await expect(openSession({ ...plan(), mode }, root, 'mock', 'mock-admin')).rejects.toThrow(/并行/);
    }
  } finally { active(); }
  await expect(openSession({ ...plan(), mode: 'check' }, root, 'mock', 'mock-admin')).rejects.toThrow(/ENOENT/);
  const read = await openSession({ ...plan(), mode: 'review' }, root, 'mock', 'mock-admin');
  try { await expect(lockRun(['mock'])).rejects.toThrow(/并行/); } finally { read.release(); }
  expect(existsSync(join(root, 'venue-runs'))).toBe(false);
});

test('流水目录默认在仓库内，固定目录须为绝对路径且已迁入两类流水', ({}, info) => {
  expect(ledgerRoot({})).toBe('.playwright-mcp');
  const dir = info.outputPath('ledger');
  const read = (value: string) => () => ledgerRoot({ TESTENV_LEDGER_DIR: value });
  expect(read('ledger')).toThrow(/绝对路径/);
  expect(read(dir)).toThrow(/未迁入原流水/);
  mkdirSync(join(dir, 'venue-runs'), { recursive: true });
  expect(read(dir)).toThrow(/未迁入原流水/);
  mkdirSync(join(dir, 'sports-runs'));
  expect(read(dir)()).toBe(dir);
});

test('不同账号在不同目录可同时跑，同账号或同目录被拦，冲突时不残留占用', async ({}, info) => {
  const home = process.cwd(), other = info.outputPath('other');
  mkdirSync(other, { recursive: true });
  const first = await lockRun(['member-a', 'admin-a']);
  try {
    await expect(lockRun(['member-b', 'admin-b'])).rejects.toThrow(/工作目录.*并行/);
    process.chdir(other);
    await expect(lockRun(['member-b', 'Admin-A'])).rejects.toThrow(/测试账号.*并行/);
    (await lockRun(['member-b', 'admin-b']))();
    await expect(lockRun(['member-b', ' '])).rejects.toThrow(/缺少账号/);
  } finally { process.chdir(home); first(); }
});

test('占用登记跨进程生效，持有进程被强制结束后自动释放', async () => {
  const code = `require('net').createServer().listen({host:'127.0.0.1',port:${lockPort('account/mock')}},()=>console.log('held'))`;
  const holder = spawn(process.execPath, ['-e', code]);
  try {
    await once(holder.stdout, 'data');
    await expect(lockRun(['mock'])).rejects.toThrow(/并行/);
  } finally {
    const closed = once(holder, 'exit');
    holder.kill('SIGKILL');
    await closed;
  }
  (await lockRun(['mock']))();
});

test('体育未核流水拦截场馆，提示准确查单命令，不创建场馆流水', async ({}, info) => {
  const root = info.outputPath('sports-block');
  const ledger = SportsLedger.create(join(root, 'sports-runs'), '20261216-09', 'mock');
  ledger.begin({ provider: 'OP', kind: 'single', amount: 10, legs: [{ home: '模拟甲', away: '模拟乙', odds: '1.85' }] }, 50);
  ledger.accept(40);
  await expect(openSession(plan(), root, 'mock', 'mock-admin')).rejects.toThrow(/npm run scenario:sports -- --check 20261216-09/);
  expect(existsSync(join(root, 'venue-runs'))).toBe(false);
  expect(() => new UnresolvedRound('20261301-01', '体育单关串关未核流水')).toThrow(/轮次号异常/);
  const unlock = await lockRun(['mock']);
  unlock();
});

test('S5 钱包已清但 S6 超时，两个场景都必须等原单核齐，重查幂等', async ({ page }, info) => {
  const root = info.outputPath('orders'), venue = 'OP体育';
  const p = plan({ SCENARIO_VENUE_ONLY: venue });
  const j = Journal.open(root, p, 'mock');
  const read = () => Journal.open(root, { ...p, mode: 'check' }, 'mock');
  const history = () => Journal.assertHistoryClear(root, 'mock');
  const next = () => Journal.open(root, { ...p, run: '20261216-07' }, 'mock');
  j.enter(venue);
  for (const before of [100, 90]) {
    await playOnce(p, j, { venue, page, shot: async () => {} }, async c => {
      await c.submit({ before, event: '模拟赛事' + before }, async () => {});
      return { nativeBefore: before, before, after: before - 10 };
    });
  }
  j.reconciled(venue);
  const partial = matched([j.attempts[0]]);
  await expect(verifyOrders(venue, j.attempts, { log: () => {} },
    async () => ({ ...partial, matched: 1, summary: '只匹配首单' }), undefined,
    { now: () => j.attempts[1].at + 31 * 60_000, wait: async () => {} })).rejects.toThrow(/未逐笔匹配/);
  expect(() => j.confirmOrders(venue, partial)).toThrow(/未逐笔核齐/);
  expect(read().outstanding).toBeUndefined();
  expect(read().unverifiedOrders).toHaveLength(2);
  expect(next).toThrow(/npm run scenario:venues -- --check 20261216-06/);
  expect(history).toThrow(/后台注单未核齐/);
  const check = read();
  expect(check.confirmOrders(venue, matched(check.attempts))).toBe(2);
  const again = read();
  expect(again.unverifiedOrders).toHaveLength(0);
  expect(again.confirmOrders(venue, matched(again.attempts))).toBe(0);
  const file = join(j.folder, 'events.jsonl');
  expect(readFileSync(file, 'utf8').match(/"action":"verified"/g)).toHaveLength(1);
  expect(history).not.toThrow();
  expect(next).not.toThrow();
  appendFileSync(file, JSON.stringify({ action: 'verified', venue, indices: [0], at: Date.now() }) + '\n');
  expect(history).toThrow(/核单凭证/);
});

test('同轮多个场馆独立核单，重启后不能用前一场的结果放行后一场', async ({ page }, info) => {
  const root = info.outputPath('many-venues');
  const p = plan({ SCENARIO_VENUE_ONLY: 'OP体育,OP电竞', SCENARIO_VENUE_COUNT: '1' });
  const j = Journal.open(root, p, 'mock');
  for (const venue of p.only) {
    const amount = amounts(p, venue)[0];
    j.enter(venue);
    await playOnce(p, j, { venue, page, shot: async () => {} }, async c => {
      await c.submit({ before: 100, event: '模拟' + venue }, async () => {});
      return { nativeBefore: 100, before: 100, after: 100 - amount };
    });
    j.reconciled(venue);
  }
  expect(j.confirmOrders('OP体育', matched([j.attempts[0]]))).toBe(1);
  const restored = Journal.open(root, { ...p, mode: 'check' }, 'mock');
  expect(restored.unverifiedOrders.map(a => a.venue)).toEqual(['OP电竞']);
  expect(() => restored.confirmOrders('OP电竞', matched([restored.attempts[0]]))).toThrow(/未逐笔核齐/);
  expect(() => Journal.assertHistoryClear(root, 'mock')).toThrow(/后台注单未核齐/);
  expect(restored.confirmOrders('OP电竞', matched([restored.attempts[1]]))).toBe(1);
  expect(() => Journal.assertHistoryClear(root, 'mock')).not.toThrow();
});

test('不填写授权也能只读，写模式拒绝超限、其他环境、未决历史与重复场馆', () => {
  expect(planFrom({}).mode).toBe('preview');
  expect(plan({ SCENARIO_VENUE_MODE: 'review', SCENARIO_VENUE_RUN: '', SCENARIO_VENUE_SANDBOX: '0' }).run).toBe('2026-12-16');
  for (const bad of [
    { TESTENV_NAME: 'prod' }, { TESTENV_NAME: 'test', TESTENV_SANDBOX: 'true', TESTENV_PRODUCTION: 'true' }, { SCENARIO_DRY_RUN: '1' }, { SCENARIO_VENUE_COUNT: '3' },
    { SCENARIO_VENUE_ONLY: '双赢棋牌' }, { SCENARIO_VENUE_ONLY: 'EB体育' }, { SCENARIO_VENUE_ONLY: 'OP彩票,OP彩票' },
    { SCENARIO_VENUE_LIMIT: '11' }, { SCENARIO_VENUE_ONLY: 'OP体育', SCENARIO_VENUE_LIMIT: '5' },
    { SCENARIO_VENUE_SANDBOX: '0' }, { SCENARIO_VENUE_RUN: '../a' }, { SCENARIO_VENUE_RUN: '20261215-01' },
    { SCENARIO_VENUE_MODE: 'review', SCENARIO_VENUE_RUN: '2026-02-30' },
  ]) expect(() => plan(bad)).toThrow();
  expect(plan({ TESTENV_NAME: 'test', TESTENV_SANDBOX: 'true' }).mode).toBe('new');
  const owners = ['uat', 'test'].map(name => {
    const old = process.env.TESTENV_NAME;
    process.env.TESTENV_NAME = name;
    try { return ownerId('mock'); } finally { if (old === undefined) delete process.env.TESTENV_NAME; else process.env.TESTENV_NAME = old; }
  });
  expect(owners[0]).toBe(createHash('sha256').update('uat/mock').digest('hex'));
  expect(owners[1]).not.toBe(owners[0]);
  expect(amounts(plan({ SCENARIO_VENUE_ONLY: 'EB真人' }), 'EB真人')).toEqual([10, 10]);
  expect(amounts(plan({ SCENARIO_VENUE_ONLY: 'EB真人', SCENARIO_VENUE_H40: '1' }), 'EB真人')).toEqual([10, 20]);
  expect(localDay(Date.parse('2026-12-15T16:00:00Z'))).toBe('2026-12-16');
});

test('同一钱包互斥，先记流水再操作。中断、复用轮次、重复开奖都不会多出一次点击', async ({ page }, info) => {
  const unlock = await lockRun(['mock']);
  try { await expect(lockRun(['mock'])).rejects.toThrow(/并行/); } finally { unlock(); }
  const p = plan();
  const root = info.outputPath('fake');
  const j = Journal.open(root, p, 'mock');
  j.enter('OP彩票');
  const read = () => Journal.open(root, { ...p, mode: 'check' }, 'mock');
  const ctx = { page, venue: 'OP彩票' as const, shot: async () => {} };
  let clicks = 0;
  const click = async () => { clicks++; };
  await playOnce(p, j, ctx, async c => {
    await c.submit({}, async () => {
      expect(read().attempts[0].status).toBe('pending');
      await click();
    });
    await c.startOnce(click);
    return { before: 100, after: 100.97, payout: 1.97, issue: '00001', ticket: '000001' };
  });
  await expect(playOnce(p, j, ctx, async c => {
    await c.submit({}, click);
    await c.startOnce(click);
    await c.startOnce(click);
    throw Error('不应执行');
  })).rejects.toThrow(/重复/);
  await expect(playOnce(p, j, ctx, async () => { await click(); throw Error(); })).rejects.toThrow(/未决/);
  expect(clicks).toBe(4);
  expect(read().attempts.map(a => a.status)).toEqual(['accepted', 'pending']);
  expect(() => Journal.open(root, p, 'mock')).toThrow(/已经使用/);
  expect(() => Journal.open(root, { ...p, run: '20261216-07' }, 'mock')).toThrow(/未决/);
  expect(() => Journal.open(root, { ...p, mode: 'check' }, 'other')).toThrow(/不符/);
});

test('进场中断不拦新轮次，原轮次仍标记钱包待核，人工登记须有编号', ({}, info) => {
  const root = info.outputPath('wallet-test');
  const p = plan();
  const next = { ...p, run: '20261216-07' };
  Journal.open(root, p, 'mock').enter('OP彩票');
  const check = Journal.open(root, { ...p, mode: 'check' }, 'mock');
  expect(check.outstanding).toBe('OP彩票');
  const confirmed = Journal.open(root, { ...p, mode: 'check', walletReviewed: 'OP彩票' }, 'mock');
  for (const ref of ['', 'other', 'QA-123456789']) expect(() => confirmed.confirmWallet('OP彩票', ref)).toThrow(/编号/);
  expect(confirmed.outstanding).toBe('OP彩票');
  confirmed.confirmWallet('OP彩票', 'QA-123');
  const wallet = join(confirmed.folder, 'wallet.jsonl');
  expect(JSON.parse(readFileSync(wallet, 'utf8').trim().split('\n').at(-1)!)).toMatchObject({ action: 'manual', ref: 'QA-123' });
  const fresh = Journal.open(root, next, 'mock');
  fresh.enter('OP彩票');
  fresh.reconciled('OP彩票');
  expect(fresh.outstanding).toBeUndefined();
});

test('当场或查单复核后登记核清，同一场馆不重复登记', ({}, info) => {
  const root = info.outputPath('checked');
  const p = plan();
  const run = Journal.open(root, p, 'mock');
  run.enter('OP彩票');
  const check = Journal.open(root, { ...p, mode: 'check' }, 'mock');
  expect(Math.abs(Date.now() - check.enteredAt)).toBeLessThan(5000);
  expect(() => check.checkedWallet('OP体育')).toThrow();
  check.checkedWallet('OP彩票');
  expect(() => check.checkedWallet('OP彩票')).toThrow(/状态不符/);
  const next = Journal.open(root, { ...p, run: '20261216-07' }, 'mock');
  expect(next.outstanding).toBeUndefined();
  expect(next.previousTail('OP彩票')).toBeUndefined();
});

test('按会员隔离历史，原会员仍受保护，旧版人工凭证可读，坏表头不得当成他人', ({}, info) => {
  const root = info.outputPath('members');
  const p = plan();
  const first = Journal.open(root, p, ' TestA ');
  first.enter('OP彩票');
  expect(Journal.assertHistoryClear(root, 'testa')).toHaveLength(1);
  expect(() => Journal.open(root, { ...p, mode: 'check' }, 'TestB')).toThrow(/会员/);
  expect(Journal.assertHistoryClear(root, 'testb')).toEqual([]);
  const second = Journal.open(root, { ...p, run: '20261216-07' }, 'TestB');
  second.enter('OP彩票');
  second.reconciled('OP彩票', { opening: 0, closing: 0.34 });
  appendFileSync(join(first.folder, 'wallet.jsonl'), JSON.stringify({ action: 'manual', venue: 'OP彩票', at: Date.now() }) + '\n');
  expect(Journal.assertHistoryClear(root, 'testa')).toHaveLength(1);
  const third = Journal.open(root, { ...p, run: '20261216-08' }, 'TestA');
  expect(third.previousTail('OP彩票')).toBeUndefined();
  writeFileSync(join(first.folder, 'plan.json'), JSON.stringify({ ...first.header, owner: 'invalid' }));
  expect(() => Journal.assertHistoryClear(root, 'testb')).toThrow(/20261216-06.*归属不明/);
});

test('钱包登记强制原轮次、独立证据、非投注模式', () => {
  const input = { SCENARIO_VENUE_MODE: 'check', SCENARIO_VENUE_SANDBOX: '0',
    SCENARIO_VENUE_WALLET_REVIEWED: 'EB体育', SCENARIO_VENUE_REF: 'QA-456' };
  expect(plan(input)).toMatchObject({ walletReviewed: 'EB体育', walletRef: 'QA-456', resolution: undefined });
  for (const flag of [{ SCENARIO_VENUE_REF: '' }, { SCENARIO_VENUE_REF: 'bad' }, { SCENARIO_VENUE_SANDBOX: '1' },
    { SCENARIO_VENUE_TICKET: '123456' }, { SCENARIO_VENUE_WALLET_REVIEWED: '未知' }]) {
    expect(() => plan({ ...input, ...flag })).toThrow();
  }
});

test('只读关闭告警，写模式未开启或未识别禁止进场', () => {
  expect(switchStatus(false, false)).toBe('WARN');
  expect(switchStatus(true, false)).toBe('PASS');
  expect(switchStatus(true, true)).toBe('PASS');
  expect(() => switchStatus(false, true)).toThrow(/禁止进场/);
  expect(() => switchStatus(undefined as unknown as boolean, false)).toThrow();
});

test('只读关闭在报告首页告警，S6 可保留独立查询结果', async ({}, info) => {
  const evidence = new Evidence(info, plan({ SCENARIO_VENUE_MODE: 'review', SCENARIO_VENUE_RUN: '2026-12-16' }));
  evidence.log('S2 OP彩票', switchStatus(false, false), '自动转账关闭');
  evidence.log('S6 OP彩票', 'PASS', '离线模拟查询');
  await evidence.finish([]);
  const report = readFileSync(info.outputPath('执行记录.md'), 'utf8');
  expect(report).toMatch(/1 项告警：S2 OP彩票 自动转账关闭[\s\S]*S2 OP彩票 \| WARN[\s\S]*S6 OP彩票 \| PASS/);
  expect(evidence.errors).toEqual([]);
  expect(info.annotations.some(a => a.type === 'WARN')).toBe(true);
});

test('结案命令限制原轮次、证据号和票据，拒绝组合授权或同时解锁钱包', () => {
  const flags = { SCENARIO_VENUE_MODE: 'check', SCENARIO_VENUE_SANDBOX: '0', SCENARIO_VENUE_RESOLVE: '2',
    SCENARIO_VENUE_OUTCOME: 'booked', SCENARIO_VENUE_REF: 'QA-123', SCENARIO_VENUE_TICKET: 'T12345' };
  expect(plan(flags).resolution).toMatchObject({ index: 1, outcome: 'booked', ticket: 'T12345' });
  for (const value of [
    { SCENARIO_VENUE_RESOLVE: '0' }, { SCENARIO_VENUE_RESOLVE: '2.5' }, { SCENARIO_VENUE_REF: 'http://example.invalid' },
    { SCENARIO_VENUE_OUTCOME: 'not-booked' }, { SCENARIO_VENUE_TICKET: '123456789' }, { SCENARIO_VENUE_REF: '' },
    { SCENARIO_VENUE_MODE: 'date' }, { SCENARIO_VENUE_MODE: 'new', SCENARIO_VENUE_SANDBOX: '1' },
    { SCENARIO_VENUE_WALLET_REVIEWED: 'OP彩票' },
  ]) expect(() => plan({ ...flags, ...value })).toThrow();
});

test('赔率变化、换局均零提交，离场核清后新场馆和新轮次可运行', async ({ page }, info) => {
  const p = plan({ SCENARIO_VENUE_ONLY: 'OP体育,EB真人,OP电竞' });
  const root = info.outputPath('precheck');
  const journal = Journal.open(root, p, 'mock');
  for (const venue of ['OP体育', 'EB真人'] as const) {
    journal.enter(venue);
    await expect(playOnce(p, journal, { venue, page, shot: async () => {} }, async () => {
      throw Error(venue === 'OP体育' ? '盘口已变化' : '已换局');
    })).rejects.toThrow(/盘口|换局/);
    expect(journal.attempts.filter(needsQuery)).toEqual([]);
    journal.reconciled(venue);
  }
  journal.enter('OP电竞');
  await playOnce(p, journal, { venue: 'OP电竞', page, shot: async () => {} }, async ctx => {
    await ctx.submit({}, async () => {});
    return { before: 100, after: 98 };
  });
  journal.reconciled('OP电竞');
  journal.confirmOrders('OP电竞', matched(journal.attempts.filter(needsQuery)));
  expect(Journal.open(root, { ...p, mode: 'check' }, 'mock').attempts.map(a => a.status))
    .toEqual(['not-submitted', 'not-submitted', 'accepted']);
  expect(Journal.open(root, { ...p, run: '20261216-07' }, 'mock').outstanding).toBeUndefined();
});

test('点击后中断仍待核，核实未入账、迟到更正、钱包复核、跨场馆解锁及审计回读', async ({ page }, info) => {
  const p = plan({ SCENARIO_VENUE_ONLY: 'OP体育' });
  const root = info.outputPath('resolution');
  const journal = Journal.open(root, p, 'mock');
  journal.enter('OP体育');
  const read = () => Journal.open(root, { ...p, mode: 'check' }, 'mock');
  const next = () => Journal.open(root, { ...p, only: ['OP彩票'], run: '20261216-07' }, 'mock');
  let clicks = 0;
  await expect(playOnce(p, journal, { venue: 'OP体育', page, shot: async () => {} }, async ctx => {
    await ctx.submit({ event: '甲队 vs 乙队' }, async () => { clicks++; throw Error('点击超时'); });
    throw Error('不应到达');
  })).rejects.toThrow(/点击超时/);
  const j = read();
  const [pending] = j.attempts;
  const absent: Resolution = { index: 0, outcome: 'not-booked', ref: 'QA-001' };
  const booked: Resolution = { index: 0, outcome: 'booked', ticket: 'T00001', ref: 'QA-002' };
  const after = pending.at + 30 * 60_000;
  const rows = (a: Attempt, found: boolean) => matchOrders('OP体育', 'mock', localDay(a.at), [a],
    ['注单号/IP', '平台/会员', '时间', '游戏场馆', '内容', '状态', '投注金额'], found ? [
      ['T00001', 'mock', localTime(a.at), 'FB体育', '甲队 vs 乙队 是否滚球：否', '注单状态：已确认', '¥10.00'],
    ] : []);
  expect(() => j.confirmWallet('OP体育', 'QA-123')).toThrow(/未决/);
  expect(() => reviewCandidate(j.attempts, absent, after - 1)).toThrow(/30/);
  expect(() => reviewCandidate(j.attempts, { ...absent, index: 4 }, after)).toThrow(/待核/);
  const first = reviewCandidate(j.attempts, absent, after);
  expect(() => j.resolve(absent, first, rows(first, true))).toThrow(/关联/);
  expect(read().attempts[0].status).toBe('pending');
  j.resolve(absent, first, rows(first, false));
  const checked = read();
  expect(checked.attempts[0].status).toBe('not-booked');
  expect(() => ordersVerified(checked.attempts, rows(checked.attempts[0], true))).toThrow(/关联/);
  const late = reviewCandidate(checked.attempts, booked, after + 1);
  expect(() => checked.resolve(booked, late, rows(late, false))).toThrow(/后台/);
  checked.resolve(booked, late, rows(late, true));
  expect(() => checked.resolve(booked, late, rows(late, true))).toThrow();
  expect(read().attempts[0]).toMatchObject({ status: 'booked', review: { ref: 'QA-002' } });
  expect(readFileSync(join(j.folder, 'events.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line).action))
    .toEqual(['submit', 'review', 'review']);
  read().confirmWallet('OP体育', 'QA-123');
  expect(next().outstanding).toBeUndefined();
  expect(clicks).toBe(1);
});

test('彩票首击后开奖预检失败保留待核，按单号与期号结案，不能重复提交', async ({ page }, info) => {
  const p = plan(), root = info.outputPath('draw');
  const journal = Journal.open(root, p, 'mock');
  journal.enter('OP彩票');
  await expect(playOnce(p, journal, { venue: 'OP彩票', page, shot: async () => {} }, async ctx => {
    await ctx.submit({}, async () => {});
    throw Error('开奖前金额变化');
  })).rejects.toThrow(/开奖/);
  const j = Journal.open(root, { ...p, mode: 'check' }, 'mock');
  expect(j.attempts[0].status).toBe('pending');
  const resolution: Resolution = { index: 0, outcome: 'booked', ticket: 'T00001', ref: 'QA-003', issue: '00001' };
  expect(() => reviewCandidate(j.attempts, { ...resolution, issue: undefined })).toThrow(/期号/);
  const candidate = reviewCandidate(j.attempts, resolution);
  const matches = matchOrders('OP彩票', 'mock', localDay(candidate.at), [candidate],
    ['注单号/IP','平台/会员','时间','游戏场馆','内容','注单状态','投注额','派彩','有效提款'],
    [['T00001','mock',localTime(candidate.at),'OP彩票','竞速秒秒彩 期号：00001','已结算','1','1.97','0.97']]);
  j.resolve(resolution, candidate, matches);
  j.confirmWallet('OP彩票', 'QA-123');
  expect(Journal.open(root, { ...p, mode: 'check' }, 'mock').attempts[0].status).toBe('booked');
});

test('彩票尾款跨轮留存，进场余额与转入差 1 元以上时首笔零点击，复核后可继续', async ({ page }, info) => {
  const p = plan(), root = info.outputPath('residue');
  const j = Journal.open(root, p, 'mock');
  j.enter('OP彩票');
  const context = { venue: 'OP彩票' as const, page, shot: async () => {} };
  await playOnce(p, j, context, async ctx => {
    await ctx.submit({ before: 100 }, async () => {});
    await ctx.startOnce(async () => {});
    return { before: 100, after: 100.97, payout: 1.97, ticket: 'T00001', issue: '00001' };
  });
  j.reconciled('OP彩票', { opening: 0, closing: 0.97 });
  j.confirmOrders('OP彩票', matched(j.attempts));
  const next = { ...p, run: '20261216-07' };
  const fresh = Journal.open(root, next, 'mock');
  expect(fresh.previousTail('OP彩票')).toBe(0.97);
  expect(fresh.previousTail('PP电子')).toBeUndefined();
  fresh.enter('OP彩票');
  fresh.checkOpening('OP彩票', 100.97, 100);
  fresh.checkOpening('OP彩票', 100.12, 100); // 手动进出过，尾款已变
  let clicks = 0;
  await expect(playOnce(next, fresh, context, async ctx => {
    await ctx.submit({ before: 101 }, async () => { clicks++; });
    throw Error('不应点击');
  }, { incoming: 100 })).rejects.toThrow(/转入不符/);
  expect(clicks).toBe(0);
  expect(() => fresh.reconciled('OP彩票')).toThrow(/尾款/);
  // 未复核就开下一轮，旧尾款也不沿用
  expect(Journal.open(root, { ...next, run: '20261216-09' }, 'mock').previousTail('OP彩票')).toBeUndefined();
  fresh.checkedWallet('OP彩票');
  expect(Journal.open(root, { ...next, run: '20261216-08' }, 'mock').previousTail('OP彩票')).toBeUndefined();
});

test('PP 派彩逐笔核验后受理，冲突保留待核和原余额，人工按唯一尾号核实', async ({ page }, info) => {
  const p = plan({ SCENARIO_VENUE_ONLY: 'PP电子' });
  const at = Date.parse('2025-12-31T23:59:59+08:00');
  const midnight: Attempt = { venue: 'PP电子', at, amount: 4, status: 'pending' };
  expect(orderDays('PP电子', [midnight], '')).toEqual(['2025-12-31', '2026-01-01']);
  expect(orderDays('PP电子', [{ ...midnight, at: at - 55_000, status: 'not-booked' }], ''))
    .toEqual(['2025-12-31', '2026-01-01']);
  for (const payout of [0, 1.60, 4, 10, 8]) {
    const root = info.outputPath('spin-' + payout);
    const j = Journal.open(root, p, 'mock');
    j.enter('PP电子');
    const read = () => Journal.open(root, { ...p, mode: 'check' }, 'mock');
    const query = (a: Attempt) => matchOrders('PP电子', 'mock', localDay(a.at), [a],
      ['游戏场馆', '平台/会员', '投注ID/IP', '游戏id-游戏名称', '投注时间', '投注金额', '派彩金额'],
      [['PP电子', 'mock', 'T00006', '小丑珠宝', localTime(a.at), '4', String(payout === 8 ? 10 : payout)]]);
    const run = playOnce(p, j, { venue: 'PP电子', page, shot: async () => {} }, async ctx => {
      await ctx.submit({ event: '小丑珠宝', before: 100 }, async () => {});
      return { before: 100, after: 96 + payout };
    }, { incoming: 100, verifyPending: async a => {
      expect(read().attempts[0]).toMatchObject({ status: 'pending', before: 100, after: 96 + payout });
      expect(read().attempts[0].payout).toBeUndefined();
      return query(a);
    } });
    if (payout === 8) {
      await expect(run).rejects.toThrow(/派彩/);
      const check = read();
      expect(check.attempts[0].status).toBe('pending');
      const resolution: Resolution = { index: 0, outcome: 'booked', ticket: 'T00006', ref: 'QA-004' };
      const candidate = reviewCandidate(check.attempts, resolution);
      check.resolve(resolution, candidate, query(candidate));
      expect(read().attempts[0]).toMatchObject({ status: 'booked', after: 104 });
      expect(read().attempts[0].payout).toBeUndefined();
      expect(read().outstanding).toBe('PP电子');
    } else {
      await expect(run).resolves.toMatchObject({ status: 'accepted', payout });
      expect(read().attempts[0].status).toBe('accepted');
    }
  }
});

test('PP 弹窗隐藏角分时按后台派彩入账，尾款跨轮进位且与彩票隔离', async ({ page }, info) => {
  const root = info.outputPath('pp-carry');
  const p = plan({ SCENARIO_VENUE_ONLY: 'PP电子' });
  const context = { page, venue: 'PP电子' as const, shot: async () => {} };
  const spin = async (run: string, incoming: number, shown: number, opening: number | undefined,
      exactBefore: number, exactAfter: number, closing: number) => {
    const j = Journal.open(root, { ...p, run }, 'mock');
    expect(j.previousTail('PP电子')).toBe(opening);
    expect(j.previousTail('OP彩票')).toBeUndefined();
    j.enter('PP电子');
    const result = await playOnce({ ...p, run }, j, context, async ctx => {
      expect(ctx.previousSlotAt !== undefined).toBe(opening !== undefined);
      await ctx.submit({ event: '小丑珠宝', before: incoming }, async () => {});
      return { before: incoming, after: shown };
    }, { incoming, baseline: 0, verifyPending: async a => {
      const accepted = a.at + 6_000;
      return matchOrders('PP电子', 'mock', localDay(accepted), [a],
        ['游戏场馆','平台/会员','投注ID/IP','游戏id-游戏名称','投注时间','投注金额','派彩金额'],
        [['PP电子','mock','T00006','vs5joker - 小丑珠宝',localTime(accepted),'4','1.60']]);
    } });
    expect(result).toMatchObject({ before: incoming, after: shown, payout: 1.6,
      slotBalance: { before: exactBefore, after: exactAfter }, status: 'accepted' });
    const saved = Journal.open(root, { ...p, mode: 'check', run }, 'mock');
    expect(saved.attempts[0]).toMatchObject({ slotBalance: result.slotBalance, payout: 1.6 });
    const { note, tail } = reconcileWallet('PP电子', { main: incoming, game: 0, enabled: true, at: result.at },
      { incoming, main: shown, returned: shown, game: 0 }, saved.attempts);
    expect(note).toContain('推算');
    expect(tail).toEqual({ opening: opening ?? 0, closing });
    j.reconciled('PP电子', tail);
    j.confirmOrders('PP电子', matched(j.attempts));
    if (opening === undefined) {
      const evidence = new Evidence(info, { ...p, run });
      await evidence.finish(saved.attempts);
      expect(readFileSync(info.outputPath('执行记录.md'), 'utf8')).toContain('后台派彩 1.6，核算余额 ' + exactBefore + ' → ' + exactAfter);
    }
  };
  await spin('20261216-06', 100, 97, undefined, 100, 97.60, 0.60);
  await spin('20261216-07', 97, 95, 0.60, 97.60, 95.20, 0.20);
  const next = { ...p, run: '20261216-08' };
  const j = Journal.open(root, next, 'mock');
  expect(j.previousTail('PP电子')).toBe(0.20);
  j.enter('PP电子');
  let clicks = 0;
  await expect(playOnce(next, j, context, async ctx => {
    await ctx.submit({ before: 95.19 }, async () => { clicks++; });
    throw Error('不应点击');
  }, { incoming: 95, verifyPending: async () => { throw Error('不应查单'); } })).rejects.toThrow(/期初尾款/);
  expect(clicks).toBe(0);
  expect(() => j.reconciled('PP电子')).toThrow(/尾款/);
});

test('PP 同轮同额双单按后台逐笔核算，上一笔尾款在第二笔进位', async ({ page }, info) => {
  const root = info.outputPath('pp-double');
  const p = plan({ SCENARIO_VENUE_ONLY: 'PP电子' });
  const j = Journal.open(root, p, 'mock');
  j.enter('PP电子');
  // 先放入一笔已核实的本地流水，实际时间间隔由 slotWaitMs 的边界用例另测。
  const first: Attempt = { venue: 'PP电子', at: Date.now() - 125_000, amount: 4, event: '小丑珠宝', status: 'pending' };
  j.record('submit', 0, first);
  j.record('observe', 0, { ...first, before: 100, after: 97 });
  j.record('accept', 0, { ...first, status: 'accepted', before: 100, after: 97, payout: 1.6,
    slotBalance: { before: 100, after: 97.60 } });
  const second = await playOnce(p, j, { venue: 'PP电子', page, shot: async () => {} }, async ctx => {
    await ctx.submit({ event: '小丑珠宝', before: 97 }, async () => {});
    return { before: 97, after: 95 };
  }, { incoming: 100, verifyPending: async a => {
    const firstTime = first.at + 60_000, nextTime = Math.ceil(a.at / 1000) * 1000 - 60_000;
    return matchOrders('PP电子', 'mock', [localDay(firstTime), localDay(nextTime)], j.attempts,
      ['游戏场馆','平台/会员','投注ID/IP','游戏名称','投注时间','投注金额','派彩金额'], [
        ['PP电子','mock','T00002','小丑珠宝',localTime(nextTime),'4','1.45'],
        ['PP电子','mock','T00001','小丑珠宝',localTime(firstTime),'4','1.60'],
      ]);
  } });
  expect(second.slotBalance).toEqual({ before: 97.6, after: 95.05 });
  expect(second.payout).toBe(1.45);
  const original = Journal.open(root, { ...p, mode: 'check' }, 'mock');
  const { tail } = reconcileWallet('PP电子', { main: 100, game: 0, at: first.at, enabled: true },
    { incoming: 100, main: 95, returned: 95, game: 0 }, original.attempts);
  expect(tail).toEqual({ opening: 0, closing: 0.05 });
  j.reconciled('PP电子', tail);
  expect(Journal.open(root, { ...p, mode: 'check' }, 'mock').outstanding).toBeUndefined();
});

test('PP 余额超扣、可见小数不符、后台同额多单或无派彩，都不能继续旋转', async ({ page }, info) => {
  const p = plan({ SCENARIO_VENUE_ONLY: 'PP电子' });
  for (const [id, shown, payout] of [['over', 95.99, '0'], ['fraction', 97.59, '1.60'],
    ['duplicate', 97, '1.60'], ['empty', 97, ''], ['missing', 97, '1.60']] as const) {
    const root = info.outputPath(id);
    const journal = Journal.open(root, p, 'mock');
    journal.enter('PP电子');
    const ctx = { venue: 'PP电子' as const, page, shot: async () => {} };
    let clicks = 0;
    const run = () => playOnce(p, journal, ctx, async c => {
      await c.submit({ event: '小丑珠宝', before: 100 }, async () => { clicks++; });
      return { before: 100, after: shown };
    }, { incoming: 100, verifyPending: async a => {
      const row = ['PP电子','mock','T00001','小丑珠宝',localTime(a.at),'4',payout];
      return matchOrders('PP电子', 'mock', localDay(a.at), [a],
        ['游戏场馆','平台/会员','投注ID/IP','游戏名称','投注时间','投注金额','派彩金额'],
        id === 'missing' ? [] : id === 'duplicate' ? [row, row.map(c => c === 'T00001' ? 'T00002' : c)] : [row]);
    } });
    await expect(run()).rejects.toThrow(/未逐笔匹配|派彩|金额/);
    await expect(run()).rejects.toThrow(/未决/);
    expect(clicks).toBe(1);
    const read = Journal.open(root, { ...p, mode: 'check' }, 'mock');
    expect(read.attempts[0]).toMatchObject({ status: 'pending', before: 100, after: shown });
    expect(read.attempts[0].payout).toBeUndefined();
    expect(() => read.confirmWallet('PP电子', 'QA-123')).toThrow(/未决/);
  }
});

test('体育逐笔核价，回执或后台缺一可核，价差或都缺时停在待核，不能重投或抹去扣款', async ({ page }, info) => {
  const p = plan({ SCENARIO_VENUE_ONLY: 'EB体育', SCENARIO_VENUE_EB_REVIEWED: '1' });
  const ctx = { venue: 'EB体育' as const, page, shot: async () => {} };
  for (const [i, [receiptOdds, backend, ok]] of ([
    [1.91, 1.91, true], [undefined, 1.91, true], [1.91, undefined, true],
    [1.92, 1.91, false], [1.91, 1.89, false], [undefined, undefined, false],
  ] as const).entries()) {
    const root = info.outputPath('prices-' + i);
    const journal = Journal.open(root, p, 'mock');
    journal.enter(ctx.venue);
    let clicks = 0;
    const execute = () => playOnce(p, journal, ctx, async c => {
      const details = { event: 'A vs B', previewOdds: 1.91, oddsPolicy: 'better' as const, before: 100 };
      await c.submit(details, async () => { clicks++; });
      return { ...details, nativeBefore: 100, after: 95, ticket: 'TEST01', receiptOdds };
    }, { verifyPending: async a => ({ ...matched([a]), oddsChecks: new Map([[a, { backend }]]) }) });
    if (ok) {
      await expect(execute()).resolves.toMatchObject({ status: 'accepted', backendOdds: backend });
      const accepted = journal.attempts[0];
      expect(() => journal.confirmOrders(ctx.venue, matched([accepted]))).toThrow(/赔率/);
      journal.confirmOrders(ctx.venue, { ...matched([accepted]), oddsChecks: new Map([[accepted, { backend }]]) });
    } else {
      await expect(execute()).rejects.toThrow(/赔率/);
      await expect(execute()).rejects.toThrow(/未决/);
    }
    expect(clicks).toBe(1);
    const check = Journal.open(root, { ...p, mode: 'check' }, 'mock');
    const a = check.attempts[0];
    expect(a).toMatchObject({ status: ok ? 'accepted' : 'pending', before: 100, after: 95, ticket: 'TEST01', previewOdds: 1.91 });
    if (!ok) {
      const resolution = { index: 0, outcome: 'booked', ticket: 'TEST01', ref: 'QA-789' } as const;
      expect(() => reviewCandidate([a], { ...resolution, ticket: 'TEST02' })).toThrow(/尾号/);
      expect(() => reviewCandidate([a], { index: 0, outcome: 'not-booked', ref: 'QA-789' }, a.at + 1800001)).toThrow(/扣款/);
      const candidate = reviewCandidate([a], resolution);
      check.resolve(resolution, candidate, matched([candidate]));
      expect(check.outstanding).toBe(ctx.venue);
      expect(Journal.open(root, { ...p, mode: 'check' }, 'mock').attempts[0].status).toBe('booked');
    }
  }
});

test('投注时后台没查到的体育、电竞单，补查唯一匹配且赔率一致后自动结案，缺回执或价差仍待核', async ({ page }, info) => {
  const p = plan({ SCENARIO_VENUE_ONLY: 'OP电竞' });
  const ctx = { venue: 'OP电竞' as const, page, shot: async () => {} };
  for (const receipt of [true, false]) {
    const root = info.outputPath('settle-' + receipt);
    const journal = Journal.open(root, p, 'mock');
    journal.enter(ctx.venue);
    await expect(playOnce(p, journal, ctx, async c => {
      const details = { event: 'A vs B', previewOdds: 2.13, oddsPolicy: 'latest' as const, before: 100 };
      await c.submit(details, async () => {});
      if (!receipt) throw Error('回执超时');
      return { ...details, nativeBefore: 100, after: 98, ticket: 'TEST01', receiptOdds: 2.13 };
    }, { verifyPending: async () => { throw Error('后台未就绪'); } })).rejects.toThrow();
    const check = Journal.open(root, { ...p, mode: 'check' }, 'mock');
    const pending = check.settleable(ctx.venue);
    const rows = (a: Attempt, backend: number) => ({ ...matched([a]), oddsChecks: new Map([[a, { backend }]]) });
    if (!receipt) {
      expect(pending).toBeUndefined();
      expect(() => check.settle(ctx.venue, rows(check.attempts[0], 2.13))).toThrow(/待核/);
      continue;
    }
    expect(check.settleable('OP体育')).toBeUndefined();
    expect(() => check.settle(ctx.venue, matched([]))).toThrow(/核齐/);
    expect(() => check.settle(ctx.venue, rows(pending!, 2.1))).toThrow(/赔率/);
    expect(check.attempts[0].status).toBe('pending');
    check.settle(ctx.venue, rows(pending!, 2.13));
    check.checkedWallet(ctx.venue);
    const read = Journal.open(root, { ...p, mode: 'check' }, 'mock');
    expect(read.attempts[0]).toMatchObject({ status: 'accepted', backendOdds: 2.13, after: 98 });
    expect(read.unverifiedOrders).toEqual([]);
    expect(read.outstanding).toBeUndefined();
    expect(Journal.assertHistoryClear(root, 'mock')).toHaveLength(1);
  }
});

test('最新或任意赔率下本金固定，价格变化或手势结果不明只保留一次待核，流水重启后仍受保护', async ({ page }, info) => {
  for (const venue of ['OP电竞', 'EB体育'] as const) {
    const isEb = venue === 'EB体育';
    const p = plan({ SCENARIO_VENUE_ONLY: venue, SCENARIO_VENUE_EB_REVIEWED: '1' });
    const ctx = { venue, page, shot: async () => {} };
    for (const outcome of ['equal', 'better', 'worse', 'interrupted', 'unknown'] as const) {
      const root = info.outputPath(venue + '-' + outcome);
      const j = Journal.open(root, p, 'mock');
      j.enter(venue);
      let actions = 0;
      const execute = () => playOnce(p, j, ctx, async c => {
        expect(c.amount).toBe(isEb ? 5 : 2);
        await c.submit({ event: '甲 vs 乙', before: 100, previewOdds: 2,
          oddsPolicy: outcome === 'unknown' ? 'unknown' : isEb ? 'any' : 'latest',
          submissionKind: isEb ? 'slide' : 'click' }, async () => {
          actions++;
          expect(j.attempts[0].status).toBe('pending');
          if (outcome === 'interrupted') throw Error('操作中断');
        });
        return { before: 100, after: 100 - c.amount, nativeBefore: 100, receiptOdds: outcome === 'better' ? 2.01 : 2 };
      }, { incoming: 100, baseline: 0, verifyPending: async a => ({
        ...matched([a]), oddsChecks: new Map([[a, { backend: outcome === 'worse' ? 1.99 : 2 }]]),
      }) });
      if (outcome === 'equal') {
        await expect(execute()).resolves.toMatchObject({ status: 'accepted', backendOdds: 2 });
      } else {
        await expect(execute()).rejects.toThrow(outcome === 'unknown' ? /未提交/ : outcome === 'interrupted' ? /操作中断/ : /赔率/);
        await expect(execute()).rejects.toThrow(/未决/);
      }
      const read = Journal.open(root, { ...p, mode: 'check' }, 'mock');
      expect(actions).toBe(outcome === 'unknown' ? 0 : 1);
      expect(read.attempts).toHaveLength(1);
      expect(read.attempts[0].status).toBe(outcome === 'unknown' ? 'not-submitted' : outcome === 'equal' ? 'accepted' : 'pending');
      if (outcome !== 'unknown') expect(read.attempts[0]).toMatchObject({
        oddsPolicy: isEb ? 'any' : 'latest', submissionKind: isEb ? 'slide' : 'click', amount: isEb ? 5 : 2,
      });
    }
  }
});

test('汇总查单才出现价差时可凭证据单独核实已受理单，不能连带核销其他订单', async ({ page }, info) => {
  const p = plan({ SCENARIO_VENUE_ONLY: 'OP体育' });
  const venue = 'OP体育', root = info.outputPath('late-prices');
  const j = Journal.open(root, p, 'mock');
  const read = () => Journal.open(root, { ...p, mode: 'check' }, 'mock');
  j.enter(venue);
  for (const before of [100, 90]) {
    await playOnce(p, j, { venue, page, shot: async () => {} }, async c => {
      const details = { event: '甲' + before + ' vs 乙', before, previewOdds: 1.91, oddsPolicy: 'off' as const };
      await c.submit(details, async () => {});
      return { ...details, receiptOdds: 1.91, after: before - 10, nativeBefore: before };
    }, { verifyPending: async () => ({ ...matched(j.attempts), oddsChecks: new Map(j.attempts.map(a => [a, {}])) }) });
  }
  j.reconciled(venue);
  const conflict = { backend: 1.92, issue: '后台赔率与预览不符' };
  expect(() => j.confirmOrders(venue, { ...matched(j.attempts),
    oddsChecks: new Map(j.attempts.map(a => [a, conflict])) })).toThrow(/赔率/);
  const check = read();
  const resolution = { index: 0, outcome: 'booked', ref: 'QA-112', ticket: 'TEST11' } as const;
  const candidate = check.candidate(resolution);
  const rows = { oddsChecks: new Map([[candidate, conflict]]) };
  expect(() => check.resolve(resolution, candidate, matched([candidate]))).toThrow(/核价异常/);
  expect(() => check.resolve(resolution, candidate, { ...matched([]), ...rows })).toThrow(/后台/);
  check.resolve(resolution, candidate, { ...matched([candidate]), ...rows });
  expect(() => Journal.assertHistoryClear(root, 'mock')).toThrow(/未核齐/);
  const next = read();
  expect(next.attempts.map(a => a.status)).toEqual(['booked', 'accepted']);
  expect(next.outstanding).toBeUndefined();
  expect(next.confirmOrders(venue, { ...matched(next.attempts), oddsChecks: new Map([[next.attempts[1], {}]]) })).toBe(1);
  expect(() => read().candidate({ ...resolution, index: 1, ticket: 'TEST12' })).toThrow(/已核实/);
  expect(() => Journal.assertHistoryClear(root, 'mock')).not.toThrow();
});

test('公告、支付密码、微软令牌、只读开关及钱包基线', async ({ page }) => checkWallet(page));
test('查单立即执行，再按末笔时间加 5、15、30 分钟复查，命中即停', async () => checkVerify());
test('体育、电竞仅赛前单项，受理、盘口变化和重复保护', async ({ page }) => checkSports(page));
test('EB 体育按控件识别点击或向右滑动，未知、遮挡、混合控件零提交', async ({ page }) => checkEbSubmission(page));
test('EB 体育模拟早盘面板按金额预检后单次滑动并核对回执', async ({ page }) => checkEbSlidingPanel(page));
test('真人选桌区分筛选弹层和大厅，核对 F08 及换局保护', async ({ page }) => checkLiveSelection(page));
test('定位检查仅允许四场馆，不能调用提交路径', async ({ page }, info) => {
  const p = plan({ SCENARIO_VENUE_PREPARE: '1', SCENARIO_VENUE_ONLY: 'OP体育,OP电竞,EB体育,EB真人', SCENARIO_VENUE_EB_REVIEWED: '1' });
  expect(describe(p)).toContain('禁止提交');
  expect(() => plan({ SCENARIO_VENUE_PREPARE: '1' })).toThrow('定位检查');
  const journal = Journal.open(info.outputPath('prepared'), p, 'fixture');
  await expect(playOnce(p, journal, { page, venue: 'OP体育', shot: async () => {} },
    async () => { throw Error('不应进入提交路径'); })).rejects.toThrow('非授权轮次');
  expect(journal.attempts).toEqual([]);
});
test('体育、电竞历史派彩计入期初，精确核对尾款、扣款和实收', () => checkSportsOpening());
test('转入前回收旧款与离场转回按时间区分，早于基线的记录不重复计算', () => checkSportsTransfers());
test('电竞原生尾数写入流水，延迟派彩跨轮不重算，同轮第二笔衔接且可继续下一场', async ({ page }, info) => {
  const root = info.outputPath('sports-carry');
  const venue = 'OP电竞';
  const ctx = { venue, page, shot: async () => {} } as const;
  for (const [run, opening, priorReturn, returned] of [
    ['20261216-06', 6.53, 6, 101], ['20261216-07', 12.53, 0, 107],
  ] as const) {
    const p = plan({ SCENARIO_VENUE_RUN: run, SCENARIO_VENUE_ONLY: 'OP电竞,OP体育' });
    const j = Journal.open(root, p, 'mock');
    expect(j.previousTail(venue)).toBe(priorReturn ? undefined : 0.53);
    expect(j.previousTail('OP体育')).toBeUndefined();
    j.enter(venue);
    const baseline = Math.floor(opening);
    const options = { incoming: 100, baseline, entryGame: baseline + 100 };
    for (const debit of [0, 2]) {
      const before = baseline + 100 - debit;
      await playOnce(p, j, ctx, async c => {
        await c.submit({ before: before + 0.53, event: '模拟赛事' + debit }, async () => {});
        return { nativeBefore: before + 0.53, before, after: before - c.amount };
      }, options);
    }
    const { tail } = reconcileWallet(venue, { main: 100, game: baseline, at: j.header.opened, enabled: true },
      { main: returned, game: 0, incoming: 100 + priorReturn, priorReturn, returned }, j.attempts, 100, options.entryGame);
    expect(tail).toEqual({ opening, closing: 0.53 });
    j.reconciled(venue, tail);
    j.enter('OP体育');
    j.reconciled('OP体育');
    j.confirmOrders(venue, matched(j.attempts));
    const loaded = Journal.open(root, { ...p, mode: 'check' }, 'mock');
    expect(loaded.previousTail(venue)).toBe(0.53);
    expect(loaded.attempts[0].nativeBefore).toBe(opening + 100);
    expect(loaded.outstanding).toBeUndefined();
  }
});

test('体育电竞进场小数冲突或两笔间余额变化均在点击前停止，上轮尾款变化不拦', async ({ page }, info) => {
  const venue = 'OP电竞';
  const p = plan({ SCENARIO_VENUE_ONLY: venue });
  const ctx = { venue, page, shot: async () => {} } as const;
  for (const kind of ['entry', 'second']) {
    const root = info.outputPath(kind);
    const first = Journal.open(root, { ...p, run: '20261216-05' }, 'mock');
    first.enter(venue);
    first.reconciled(venue, { opening: 0.53, closing: 0.53 });
    const journal = Journal.open(root, p, 'mock');
    journal.enter(venue);
    const options = { baseline: 0, incoming: 100, entryGame: 100.53 };
    if (kind === 'second') {
      await playOnce(p, journal, ctx, async c => {
        await c.submit({ before: 100.53, event: '模拟首笔' }, async () => {});
        return { before: 100, after: 98, nativeBefore: 100.53 };
      }, options);
    }
    let clicks = 0;
    await expect(playOnce(p, journal, ctx, async c => {
      await c.submit({ before: kind === 'second' ? 98.52 : 100.52 }, async () => { clicks++; });
      throw Error('不应到达此处');
    }, options)).rejects.toThrow(/余额/);
    expect(clicks).toBe(0);
    expect(journal.attempts.at(-1)?.status).toBe('not-submitted');
    expect(() => journal.reconciled(venue)).toThrow(/人工复核/);
    if (kind === 'second') journal.confirmOrders(venue, matched(journal.attempts.filter(needsQuery)));
    const next = Journal.open(root, { ...p, run: '20261216-07' }, 'mock');
    expect(next.previousTail(venue)).toBeUndefined();
    expect(() => first.checkSports(venue, 0, 100, 100.12)).not.toThrow();
  }
});
test('彩票首次开始、两期去重、扣款和同秒派奖', async ({ page }) => checkLottery(page));
test('电子画布、金额拒绝与单次旋转', async ({ page }) => checkSlots(page));
test('后台逐单匹配及会员输入失效，禁止跨会员', async ({ page }) => {
  checkAdmin();
  await checkAdminUI(page);
});

test('真人按当前局号识别倒计时，拒绝封盘、旧局、错误限红并核对两种桌台', async ({ page }) => {
  for (const amount of [10, 20]) {
    const wheel = amount === 10;
    const id = wheel ? 'GF08A1' : 'GH40B1';
    const body = (cash: number, r: string) => '返回\n' + cash.toFixed(2) + '\n' +
      (wheel ? '大\n35\n20\n玩法\n' : '') + '局号:' + r + '\n限红:' + amount + '~50,000\n16\n18\n局未出';
    expect(availableRound(body(100, id) + '\n开奖中', amount)).toBeUndefined();
    expect(availableRound(body(100, id + '-other'), amount)).toBeUndefined();
    expect(availableRound(body(100, id).replace('限红:' + amount, '限红:100'), amount)).toBeUndefined();
    expect(availableRound(body(100, id).replace(wheel ? '\n20\n' : '\n16\n', '\n4\n'), amount)).toBeUndefined();
    await page.setContent('<iframe style="width:370px;height:620px"></iframe>');
    const f = page.frames()[1];
    await f.setContent('<pre></pre>' + (wheel
      ? '<div class="one-chip-item"><div class="chip-item Common_PZ_ChIp10">10</div></div><li class="bet-panel-content-item id_6155">红</li>'
      : '<div class="chip-item active Common_PZ_ChIp20">20</div><div style="display:flex">' +
        [3002,3003,3001].map(n => '<li class="bet-panel-content-item bet-panel-content-item-' + n + '">选项</li>').join('') + '</div>'));
    await f.evaluate(([start, accepted, end]) => {
      const pre = document.querySelector('pre')!;
      pre.textContent = start;
      document.querySelector('li')!.onclick = () => {
        pre.textContent = accepted;
        setTimeout(() => { pre.textContent = end; }, 850);
      };
    }, [body(100,id), body(100-amount,id) + '\n下注成功', body(100-amount,id + 'A')]);
    let submitted = 0;
    const result = await playLive({
      page, amount, venue: 'EB真人', previous: wheel ? [] : [
        { venue: 'EB真人', at: Date.now(), amount: 10, status: 'accepted' },
      ], shot: async () => {}, startOnce: async () => { throw Error('真人不能开奖'); },
      submit: async (_, action) => { submitted++; await action(); },
    });
    expect(submitted).toBe(1);
    expect(result.after).toBe(100 - amount);
  }
});
