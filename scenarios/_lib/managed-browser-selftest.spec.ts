// 事件和宿主操作全部用替身，既不启动 Chrome，也不接触真实资源。
import { EventEmitter } from 'node:events';
import { mock } from 'node:test';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connectionProblem, registerActivity, watchBrowser } from './managed-browser';

function watch(touch: (raw: string) => Promise<void> = async () => {}) {
  const browser = Object.assign(new EventEmitter(), { isConnected: (): boolean => true });
  const page = Object.assign(new EventEmitter(), { isClosed: (): boolean => false });
  const guard = watchBrowser(browser as unknown as Browser, page as unknown as Page, touch);
  return { browser, page, guard };
}

const oldRef = process.env.QA_VENUE_DIRECT_REF;
test.afterEach(() => {
  if (oldRef === undefined) delete process.env.QA_VENUE_DIRECT_REF;
  else process.env.QA_VENUE_DIRECT_REF = oldRef;
});

test('断线、关页和崩溃分别中断，退出后释放所有监听', async () => {
  for (const [event, reason] of [['disconnected', '浏览器连接已断开'], ['close', '页面已关闭'], ['crash', '页面已崩溃']]) {
    const { browser, page, guard } = watch();
    (event === 'disconnected' ? browser : page).emit(event);
    expect(guard.check).toThrow(reason);
    await expect(guard.activity()).rejects.toThrow(reason);
    guard.dispose();
    expect([...browser.eventNames(), ...page.eventNames()]).toEqual([]);
  }
});

test('错过事件时仍检查连接与页面状态，已中断的动作不续期', async () => {
  process.env.QA_VENUE_DIRECT_REF = 'fixture';
  let calls = 0;
  const { browser, page, guard } = watch(async () => { calls++; });
  page.isClosed = () => true;
  expect(guard.check).toThrow('页面已关闭');
  browser.isConnected = () => false;
  await expect(guard.activity()).rejects.toThrow('浏览器连接已断开');
  expect(calls).toBe(0);
});

test('普通模式不登记活动，直连合并并发调用，等待本身不续期', async () => {
  delete process.env.QA_VENUE_DIRECT_REF;
  const calls: string[] = [];
  const touch = async (raw: string) => { calls.push(raw); };
  await watch(touch).guard.activity();
  process.env.QA_VENUE_DIRECT_REF = 'fixture';
  const { guard } = watch(touch);
  let now = 0;
  const clock = mock.method(performance, 'now', () => now);
  try {
    guard.check();
    expect(calls).toEqual([]);
    await Promise.all([guard.activity(), guard.activity()]);
    now = 29_999;
    await guard.activity();
    now = 30_000;
    guard.check();
    expect(calls).toEqual(['fixture']);
    await guard.activity();
    expect(calls).toEqual(['fixture', 'fixture']);
  } finally {
    clock.mock.restore();
  }
});

test('登记失败只报脱敏类别，后续动作持续阻塞且不重试', async () => {
  process.env.QA_VENUE_DIRECT_REF = 'fixture';
  let calls = 0;
  const { guard } = watch(async () => { calls++; throw Error('private-detail'); });
  const reason = '受管浏览器活动登记失败';
  const outcome = (err: Error) => [connectionProblem(err), err.message];
  expect(await guard.activity().catch(outcome)).toEqual([reason, reason]);
  expect(guard.check).toThrow(reason);
  await expect(guard.activity()).rejects.toThrow(reason);
  expect(calls).toBe(1);
});

test('活动登记过程中断线，迟到的成功回执不能恢复连接', async () => {
  process.env.QA_VENUE_DIRECT_REF = 'fixture';
  let finish!: () => void;
  const { browser, guard } = watch(() => new Promise<void>(resolve => { finish = resolve; }));
  const pending = Promise.allSettled([guard.activity(), guard.activity()]);
  browser.emit('disconnected');
  finish();
  for (const result of await pending) {
    expect(result.status === 'rejected' && connectionProblem(result.reason)).toBe('浏览器连接已断开');
  }
});

test('断线错误不回显原文，普通页面或业务错误不误报断线', () => {
  expect(connectionProblem(Error('browserType.connectOverCDP: private-detail'))).toBe('受管浏览器连接失败');
  expect(connectionProblem(Error('Target page, context or browser has been closed\nprivate-detail'))).toBe('页面或浏览器已关闭');
  expect(connectionProblem(Error('locator.click: Timeout exceeded\nwaiting for text "Connection closed"'))).toBeUndefined();
  expect(connectionProblem(Error('余额不足'))).toBeUndefined();
});

test('直连登记必须收到同一实例、代次和本次操作的回执', async () => {
  const instance = { id: 'mock', generation: 'current' };
  const ref = JSON.stringify({ ...instance, actor: { teamId: 'team', userId: 'member' } });
  const result = { ...instance, lastUsedAt: Date.now() };
  await registerActivity(ref, async request => {
    expect(request).toBe(ref);
    return JSON.stringify(result);
  });
  for (const mismatch of [{ id: 'other' }, { generation: 'old' }, { lastUsedAt: 1 }, { lastUsedAt: null }]) {
    await expect(registerActivity(ref, async () => JSON.stringify({ ...result, ...mismatch })))
      .rejects.toThrow('受管浏览器活动登记失败');
  }
});
