import { strict as assert } from 'node:assert';
import type { Attempt } from './model';
import { frontSummary } from './evidence';
import { pollVenues, verifyOrders } from './verify';

// 复用实际复查循环。只替换查询与时钟，不登录、不读环境、不真实等待。
export async function checkVerify() {
  const minute = 60_000, at = Date.parse('2026-12-15T23:58:00+08:00');
  const accepted: Attempt = { at, venue: 'EB真人', amount: 10, status: 'accepted' };
  const pp: Attempt = { at, venue: 'PP电子', amount: 4, status: 'pending' };
  const run = (visible: number, start = 0, attempts: Attempt[] = [accepted], spinning?: Attempt) => {
    const times: number[] = [], statuses: string[] = [];
    let time = start;
    const clock = { now: () => at + time, wait: async (ms: number) => { assert.ok(ms > 0); time += ms; } };
    let last: Awaited<ReturnType<typeof verifyOrders>>;
    const result = pollVenues([0], async () => (last = await verifyOrders(attempts[0]?.venue ?? 'EB真人', attempts, {
      log: (_, status) => { statuses.push(status); },
    }, async () => {
      times.push(time);
      const hits = time >= visible ? attempts : [];
      return { summary: '模拟查询', matched: hits.length, matchedAttempts: hits, possibleAttempts: hits,
        slotPayouts: new Map(spinning && hits.includes(spinning) ? [[spinning, 1.6]] : []) };
    }, undefined, clock.now)) === 'retry' ? 'retry' : 'done', clock).then(() => last === 'retry' ? undefined : last);
    return { result, times, statuses };
  };

  const each = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => (from + i) * minute);
  for (const visible of [0, 1, 6, 30]) {
    const check = run(visible * minute);
    await check.result;
    assert.deepEqual(check.times, each(0, visible));
    assert.equal(check.statuses.at(-1), 'PASS');
  }
  const absent = run(Infinity);
  await assert.rejects(absent.result, /不补投/);
  assert.deepEqual(absent.times, each(0, 30));
  const expired = run(Infinity, 31 * minute);
  await assert.rejects(expired.result, /不补投/);
  assert.deepEqual(expired.times, [31 * minute]);
  const empty = run(Infinity, 0, []);
  assert.equal(await empty.result, undefined);
  assert.deepEqual(empty.times, [0]);
  assert.deepEqual(empty.statuses, ['观察', 'SKIP']);

  // 两转一起核对，按末笔的时刻排程。查到派彩才算核齐。
  const spin = { ...pp, status: 'accepted' as const, payout: undefined };
  const prior = { ...spin, at: at - 125_000, payout: 0 };
  const slots = run(5 * minute, 0, [spin, prior], spin);
  assert.equal((await slots.result)?.slotPayouts.get(spin), 1.6);
  assert.deepEqual(slots.times, each(0, 5));
  const pending = run(0, 0, [pp]);
  await assert.rejects(pending.result, /人工核实/);
  assert.deepEqual(pending.times, [0]);
  const placed = run(5 * minute, 0, [{ ...accepted, at: at - 10_000, placedAt: at }]);
  await placed.result;
  assert.deepEqual(placed.times, each(0, 5));
  const failed = verifyOrders('EB真人', [accepted], { log() {} }, async () => {
    throw Error('模拟筛选条件失效');
  }, undefined, () => at);
  await assert.rejects(failed, /筛选条件失效/);

  // 轮流查：后面的场馆先出注单就先通过，查询耗时计入一分钟间隔，超过一分钟时不再等
  let time = 0;
  const seen: string[] = [];
  const ready: Record<string, number> = { 甲: 2 * minute, 乙: 0, 丙: 1 * minute };
  await pollVenues(Object.keys(ready), async venue => {
    seen.push(venue + time / 1000);
    const ok = time >= ready[venue];
    time += 5_000;
    return ok ? 'done' : 'retry';
  }, { now: () => time, wait: async ms => { time += ms; } });
  assert.deepEqual(seen, ['甲0', '乙5', '丙10', '甲60', '丙65', '甲120']);

  assert.equal(frontSummary(['OP体育', 'OP电竞', 'PP电子'], 2, [
    { at, venue: 'OP体育', amount: 10, status: 'accepted' }, { at, venue: 'OP体育', amount: 10, status: 'not-submitted' },
    { at, venue: 'OP电竞', amount: 2, status: 'accepted' }, { at, venue: 'OP电竞', amount: 3, status: 'pending' },
  ], ['2026-12-15 23:58:00 | S4 OP体育 逐笔受理和扣款 | BLOCKED | 金额不符']),
  'OP体育 受理 1/2 笔共 10 元；OP电竞 受理 1/2 笔共 2 元，待核 1 笔；PP电子 受理 0/2 笔共 0 元。问题：S4 OP体育 逐笔受理和扣款 金额不符');
}
