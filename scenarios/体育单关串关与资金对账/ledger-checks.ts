import { strict as assert } from 'node:assert';
import { appendFileSync, constants, copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gapNote, SportsLedger } from './ledger';
import type { Slip } from './model';

// 仅写入本次离线测试的独立输出目录。测试数据不进入真实 UAT 流水目录。
export async function checkLedger(root: string) {
  const member = 'mock-private-member', run = '20261216-01', next = '20261216-02';
  const a = { home: '模拟甲队', away: '模拟乙队', odds: '1.85' };
  const b = { home: '模拟丙队', away: '模拟丁队', odds: '1.85' };
  const single: Slip = { provider: 'OP', kind: 'single', amount: 10, legs: [a] };
  const double: Slip = { provider: 'OP', kind: 'double', amount: 5.25, legs: [a, b] };
  const create = (id: string) => SportsLedger.create(root, id, member);
  const read = (id = run) => SportsLedger.read(root, id, member);
  assert.throws(() => create('../invalid'), /轮次/);
  assert.throws(() => create('20260230-01'), /轮次/);
  assert.throws(() => create('20261216-00'), /轮次/);
  const ledger = create(run);
  for (const amount of [-1, 0, 10.01, NaN, Infinity, 0.00001]) {
    assert.throws(() => ledger.begin({ ...single, amount }, 100));
  }
  assert.throws(() => ledger.begin(single, 9.99), /余额/);
  assert.throws(() => ledger.begin({ ...single, legs: [a, b] }, 100), /项数/);
  assert.throws(() => ledger.begin({ ...double, legs: [a] }, 100), /项数/);
  assert.throws(() => ledger.begin({ ...double, legs: [a, { ...a, home: a.away, away: a.home + ' ' }] }, 100), /不同比赛/);
  assert.equal(ledger.orders.length, 0);
  assert.throws(() => read(), /无注单，未执行查单/);
  assert.throws(() => SportsLedger.read(root, run, member, 'reviewed'), /无注单，未执行查单/);
  assert.deepEqual(SportsLedger.unsettled(root, member), []);
  assert.throws(() => create(run), /已使用/);
  ledger.begin(single, 100.53);
  const pending = read();
  assert.ok(pending.pending);
  assert.equal(pending.orders[0].amount, 10);
  assert.throws(() => pending.begin(double, 90.53), /复查/);
  assert.throws(() => pending.accept(90.53), /重复确认/);
  assert.throws(() => ledger.begin(double, 90.53), /待核/);
  assert.throws(() => pending.markVerified(), /尚未全部核实/);
  assert.deepEqual(SportsLedger.unsettled(root, member), [run]);
  assert.throws(() => SportsLedger.read(root, run, 'someone-else'), /会员/);
  ledger.accept(90.53, 'OP0001');
  assert.throws(() => ledger.accept(90.53), /重复确认/);
  assert.throws(() => ledger.begin(single, 90.53), /重投/);
  assert.throws(() => ledger.begin(double, 90.52), /不连续/);
  ledger.begin(double, 90.53);
  ledger.accept(85.28, 'OP0002');
  assert.throws(() => ledger.begin({ ...single, provider: 'EB' }, 55), /不连续/);
  assert.equal(read().orders.length, 2);
  ledger.begin({ ...single, provider: 'EB' }, 85.28);
  ledger.accept(75.28, 'EB0001');
  ledger.begin({ ...double, provider: 'EB' }, 75.28);
  ledger.accept(70.03, 'EB0002');
  assert.ok(ledger.complete && !ledger.verified && !ledger.pending);
  assert.deepEqual(SportsLedger.unsettled(root, member), [run]);
  const check = read();
  const copy = check.orders;
  copy[0].legs[0].home = '改动副本';
  assert.deepEqual(check.orders, ledger.orders);
  check.markVerified();
  assert.ok(read().verified);
  assert.throws(() => ledger.markVerified(), /已变化/);
  assert.ok(!readFileSync(join(root, run + '.jsonl'), 'utf8').includes(member));

  assert.deepEqual(SportsLedger.unsettled(root, member), []);
  create(next); // 点击前中断的空轮次不算未核清。
  const interrupted = '20261216-03', later = '20261216-04';
  const partial = create(interrupted);
  partial.begin(double, 50);
  assert.throws(() => partial.accept(39.5), /整张金额/); // 不得按两场扣两次。
  assert.throws(() => partial.accept(44.75), /重复确认/);
  assert.ok(read(interrupted).pending);
  assert.deepEqual(SportsLedger.unsettled(root, member), [interrupted]);
  const duplicate = create(later); // 上一轮没核清不拦新轮次
  assert.throws(() => partial.closeReviewed('QA-123'), /原轮次/);
  const review = read(interrupted);
  assert.throws(() => review.closeReviewed('非证据编号'), /编号/);
  const now = Date.now;
  try {
    const deadline = review.orders[0].at + 30 * 60_000;
    Date.now = () => deadline - 1;
    assert.throws(() => review.closeReviewed('QA-123'), /30 分钟/);
    Date.now = () => deadline;
    review.closeReviewed('QA-123');
  } finally {
    Date.now = now;
  }
  const closed = read(interrupted);
  assert.ok(closed.reviewed && !closed.verified && closed.pending);
  assert.deepEqual(closed.orders, partial.orders);
  assert.throws(() => closed.markVerified(), /结案/);
  duplicate.begin(single, 100);
  duplicate.accept(90, 'T001');
  duplicate.begin(double, 90);
  assert.throws(() => duplicate.accept(84.75, 'T001'), /尾号/);
  assert.ok(read(later).pending);
  const local = join(root, 'resume');
  const prefix = SportsLedger.create(local, run, member);
  const resume = (amount = 10) => SportsLedger.resume(local, run, member, amount,
    async orders => { assert.deepEqual(orders, prefix.orders); });
  await assert.rejects(resume(), /无注单/);
  prefix.begin(single, 40);
  await assert.rejects(resume(), /未完成/);
  prefix.accept(30);
  await assert.rejects(resume(8), /同金额/);
  await assert.rejects(SportsLedger.resume(local, run, member, 10, async () => { throw Error('后台未核实'); }), /后台未核实/);
  const continued = await resume();
  assert.throws(() => continued.begin(single, 30), /重投/);
  assert.throws(() => continued.begin({ ...double, amount: 10 }, 29.99), /不连续/);
  continued.begin({ ...double, amount: 10 }, 48.5); // 续跑前旧单派彩 18.50 到账。
  continued.accept(38.5);
  const second = await SportsLedger.resume(local, run, member, 10, async () => {});
  assert.deepEqual(second.changes.map(i => i.adjustment), [0, 18.5]);
  second.begin({ ...single, provider: 'EB' }, 39.63);
  second.accept(29.63);
  const gains = [0, 18.5, 1.13];
  assert.deepEqual(SportsLedger.read(local, run, member).changes.map(i => i.adjustment), gains);
  assert.deepEqual((await SportsLedger.resume(local, run, member, 10, async () => {})).changes.map(i => i.adjustment), gains);
  assert.deepEqual(SportsLedger.unsettled(local, member), [run]);
  assert.deepEqual(SportsLedger.unsettled(local, member, run), []);
  assert.deepEqual(SportsLedger.unsettled(local, 'someone-else'), []);
  assert.deepEqual(SportsLedger.unsettled(join(root, 'missing'), member), []);
  // 模拟从另一台设备迁回的同会员未核轮次，不拦续跑，损坏时才停止。
  const siblingDir = join(root, 'sibling');
  const sibling = SportsLedger.create(siblingDir, next, member);
  sibling.begin(single, 100);
  copyFileSync(join(siblingDir, next + '.jsonl'), join(local, next + '.jsonl'), constants.COPYFILE_EXCL);
  assert.deepEqual(SportsLedger.unsettled(local, member), [run, next]);
  await SportsLedger.resume(local, run, member, 10, async () => {});
  appendFileSync(join(local, next + '.jsonl'), '损坏');
  await assert.rejects(SportsLedger.resume(local, run, member, 10, async () => assert.fail('不得启动续跑')), /流水缺失或损坏/);
  assert.throws(() => SportsLedger.create(local, later, member), /流水缺失或损坏/);
  // 模拟旧版允许 80 → 50 的跨馆流水，覆盖中断、四张已扣和曾被误判为 verified 三种状态。
  for (const state of ['partial', 'complete', 'verified']) {
    const dir = join(root, 'legacy-' + state), file = join(dir, run + '.jsonl');
    const old = SportsLedger.create(dir, run, member);
    old.begin(single, 100);
    old.accept(90);
    old.begin({ ...double, amount: 10 }, 90);
    old.accept(80);
    const legacyItem = (slip: Slip, before: number) => {
      const order = { ...slip, provider: 'EB', amount: 10, at: Date.now() };
      appendFileSync(file, JSON.stringify({ action: 'begin', before, order }) + '\n' +
        JSON.stringify({ action: 'accept', after: before - 10 }) + '\n');
    };
    legacyItem(single, 50);
    if (state !== 'partial') legacyItem(double, 40);
    if (state === 'verified') appendFileSync(file, JSON.stringify({ action: 'verified', at: Date.now() }) + '\n');
    const original = readFileSync(file, 'utf8');
    assert.throws(() => SportsLedger.read(dir, run, member), /余额不连续/);
    await assert.rejects(SportsLedger.resume(dir, run, member, 10, async () => assert.fail('不得启动续跑')), /余额不连续/);
    assert.deepEqual(SportsLedger.unsettled(dir, member), [run]);
    assert.deepEqual(SportsLedger.unsettled(dir, 'someone-else'), []);
    const inspection = SportsLedger.read(dir, run, member, 'reviewed');
    assert.equal(inspection.verified, false);
    assert.equal(inspection.changes[2].adjustment, -30);
    assert.throws(() => inspection.markVerified(), /余额不连续/);
    assert.equal(readFileSync(file, 'utf8'), original);
    inspection.closeReviewed('QA-321');
    assert.throws(() => inspection.closeReviewed('QA-322'), /结案/);
    assert.ok(readFileSync(file, 'utf8').startsWith(original));
    assert.ok(SportsLedger.read(dir, run, member, 'reviewed').reviewed);
    assert.deepEqual(SportsLedger.unsettled(dir, member), []);
    SportsLedger.create(dir, next, member);
  }
  // 上下分只转整数：切换场馆少不到 1 元可继续，少 1 元或同场馆少一分都拦截
  const tailDir = join(root, 'tail');
  const tail = SportsLedger.create(tailDir, run, member);
  tail.begin(single, 100.53);
  tail.accept(90.53);
  assert.throws(() => tail.begin({ ...double, amount: 10 }, 90), /不连续/);
  tail.begin({ ...double, amount: 10 }, 90.53);
  tail.accept(80.53);
  assert.throws(() => tail.begin({ ...single, provider: 'EB' }, 79.53), /不连续/);
  tail.begin({ ...single, provider: 'EB' }, 80);
  tail.accept(70);
  tail.begin({ ...double, provider: 'EB', amount: 10 }, 70);
  tail.accept(60);
  tail.markVerified();
  assert.equal(SportsLedger.read(tailDir, run, member).changes[2].adjustment, -0.53);
  const rows = SportsLedger.read(tailDir, run, member).changes;
  assert.equal(gapNote(rows[2], rows[1]), '余额减少 0.53，切换场馆的小数尾款，属正常');
  assert.match(gapNote(rows[2], { ...rows[1], order: rows[2].order }), /需人工复核/); // 同场馆内减少不算尾款
  assert.match(gapNote({ ...rows[2], before: rows[1].after! - 1, adjustment: -1 }, rows[1]), /需人工复核/); // 满 1 元不算尾款
  assert.deepEqual([gapNote(rows[0]), gapNote(rows[1], rows[0])], ['—', '未变']);
  assert.deepEqual(SportsLedger.unsettled(tailDir, member), []);
  // 只投一家：两张就算完整，范围写进流水，重读和续跑都沿用
  const onlyDir = join(root, 'only');
  const eb = SportsLedger.create(onlyDir, run, member, 'EB');
  assert.throws(() => eb.begin(single, 100), /不在本轮范围/);
  eb.begin({ ...single, provider: 'EB' }, 100);
  eb.accept(90);
  assert.ok(!eb.complete);
  assert.throws(() => eb.markVerified(), /尚未全部核实/);
  const rest = await SportsLedger.resume(onlyDir, run, member, 10, async () => {});
  assert.deepEqual(rest.scope, ['EB']);
  rest.begin({ ...double, provider: 'EB', amount: 10 }, 90);
  rest.accept(80);
  assert.ok(rest.complete);
  rest.markVerified();
  assert.deepEqual(SportsLedger.unsettled(onlyDir, member), []);
  assert.deepEqual(SportsLedger.read(root, run, member).scope, ['OP', 'EB']);
  const bad = join(root, 'damaged');
  SportsLedger.create(bad, run, member);
  appendFileSync(join(bad, run + '.jsonl'), '{"action":"beg');
  assert.throws(() => SportsLedger.create(bad, next, member), /损坏/);
}
