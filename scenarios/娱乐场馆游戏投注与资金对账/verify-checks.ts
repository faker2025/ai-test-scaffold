import { strict as assert } from 'node:assert';
import type { Attempt } from './model';
import { verifyOrders } from './verify';

// 复用实际复查循环。只替换查询与时钟，不登录、不读环境、不真实等待。
export async function checkVerify() {
  const minute = 60_000, at = Date.parse('2026-12-15T23:58:00+08:00');
  const accepted: Attempt = { at, venue: 'EB真人', amount: 10, status: 'accepted' };
  const pp: Attempt = { at, venue: 'PP电子', amount: 4, status: 'pending' };
  const run = (visible: number, start = 0, attempts: Attempt[] = [accepted], spinning?: Attempt) => {
    const times: number[] = [], statuses: string[] = [];
    let time = start;
    const result = verifyOrders(attempts[0]?.venue ?? 'EB真人', attempts, {
      log: (_, status) => { statuses.push(status); },
    }, async () => {
      times.push(time);
      const hits = time >= visible ? attempts : [];
      return { summary: '模拟查询', matched: hits.length, matchedAttempts: hits, possibleAttempts: hits,
        slotPayouts: new Map(spinning && hits.includes(spinning) ? [[spinning, 1.6]] : []) };
    }, undefined, { now: () => at + time, wait: async ms => { assert.ok(ms > 0); time += ms; } });
    return { result, times, statuses };
  };

  for (const [visible, expected] of [
    [0, [0]], [5, [0, 5]], [6, [0, 5, 15]], [15, [0, 5, 15]], [30, [0, 5, 15, 30]],
  ] as const) {
    const check = run(visible * minute);
    await check.result;
    assert.deepEqual(check.times, expected.map(n => n * minute));
    assert.equal(check.statuses.at(-1), 'PASS');
  }
  for (const [start, expected] of [
    [5 * minute - 1, [5 * minute - 1, 5 * minute, 15 * minute]],
    [5 * minute, [5 * minute, 15 * minute]],
    [7 * minute, [7 * minute, 15 * minute]],
  ] as const) {
    const check = run(15 * minute, start);
    await check.result;
    assert.deepEqual(check.times, expected);
  }
  const absent = run(Infinity);
  await assert.rejects(absent.result, /不补投/);
  assert.deepEqual(absent.times, [0, 5 * minute, 15 * minute, 30 * minute]);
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
  assert.deepEqual(slots.times, [0, 5 * minute]);
  const pending = run(0, 0, [pp]);
  await assert.rejects(pending.result, /人工核实/);
  assert.deepEqual(pending.times, [0]);
  const placed = run(5 * minute, 0, [{ ...accepted, at: at - 10_000, placedAt: at }]);
  await placed.result;
  assert.deepEqual(placed.times, [0, 5 * minute]);
  const failed = verifyOrders('EB真人', [accepted], { log() {} }, async () => {
    throw Error('模拟筛选条件失效');
  }, undefined, { now: () => at, wait: async () => assert.fail('查询失败不能当作空表重试') });
  await assert.rejects(failed, /筛选条件失效/);
}
