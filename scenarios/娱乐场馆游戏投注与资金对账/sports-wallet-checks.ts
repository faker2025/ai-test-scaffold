import { strict as assert } from 'node:assert';
import { openingAfterReturn, sportsEntryMatches } from './accounting';
import type { Attempt } from './model';
import { reconcileWallet, transferAmounts } from './wallet';

const at = Date.parse('2026-12-15T12:00:00+08:00');
const base = { main: 100, game: 12, enabled: true, at };

export function checkSportsOpening() {
  // 往轮已到账 12。离场时一起转回，或原封不动留在场馆，两种都要核实去向。
  for (const venue of ['OP体育', 'EB体育'] as const) {
    const amount = venue === 'OP体育' ? 10 : 5;
    const receipt: Attempt = { venue, status: 'accepted', at, amount, before: 112, nativeBefore: 112, after: 112 - amount };
    const verify = (returned: number, game = 0, row = receipt) =>
      reconcileWallet(venue, base, { incoming: 100, returned, main: returned, game }, [row], 100);
    assert.deepEqual(verify(112 - amount).tail, { opening: 12, closing: 0 });
    assert.deepEqual(verify(100 - amount, 12).tail, { opening: 12, closing: 0 });
    assert.throws(() => verify(100 - amount), /回收差额/);
    assert.throws(() => verify(112 - amount - 0.01), /回收差额/);
    assert.throws(() => verify(112 - amount + 1), /回收差额/);
    assert.throws(() => verify(112 - amount, 0, { ...receipt, status: 'pending' }), /未决/);
    assert.throws(() => verify(112 - amount, 0, { ...receipt, after: 111 - amount }), /扣款/);
    assert.throws(() => verify(112 - amount, 0, { ...receipt, nativeBefore: 113 }), /期初/);
  }
  assert.ok(sportsEntryMatches(6, 100, 106.53));
  assert.ok(sportsEntryMatches(6.53, 100, 106));
  assert.ok(!sportsEntryMatches(6.53, 100, 106.52));
  assert.ok(!sportsEntryMatches(6, 100, 107));
  assert.equal(openingAfterReturn(6.53, 6, 0), 6.53);
  assert.equal(openingAfterReturn(6, 6, 0.53), 6.53);
  assert.throws(() => openingAfterReturn(6.53, 5, 1.53), /回收/);
  assert.throws(() => openingAfterReturn(6.53, 6, 0.52), /回收/);
  const before = { ...base, game: 6 };
  const row: Attempt = { venue: 'OP电竞', status: 'accepted', at, amount: 2, nativeBefore: 106.53, before: 106, after: 104 };
  const verify = (returned: number, game = 0) => reconcileWallet('OP电竞', before,
    { incoming: 100, returned, game, main: returned }, [row], 100);
  assert.deepEqual(verify(104).tail, { opening: 6.53, closing: 0.53 });
  assert.match(verify(104).note, /推算/);
  assert.doesNotMatch(verify(104, 0.53).note, /推算/);
  assert.equal(verify(104.53).tail?.closing, 0);
  assert.throws(() => verify(104.52), /回收差额/);
  assert.throws(() => verify(104, 0.52), /回收差额/);
  assert.throws(() => verify(103), /回收差额/);
  assert.throws(() => verify(110), /回收差额/);
  assert.throws(() => reconcileWallet('EB真人', base, { incoming: 100, returned: 112, main: 112, game: 0 }, []), /回收差额/);
  // 原生余额保留三位。平台隐藏尾款时只有转回整数部分合法，少转一分一律阻塞。
  for (let mills = 0; mills < 1000; mills++) {
    const stake = { ...row, nativeBefore: (106000 + mills) / 1000 };
    const reconcile = (returned: number) => reconcileWallet('OP电竞', before,
      { incoming: 100, returned, game: 0, main: returned }, [stake], 100, 106);
    assert.equal(reconcile(104).tail?.closing, mills / 1000);
    assert.throws(() => reconcile(103.99), /回收差额/);
  }
}

export function checkSportsTransfers() {
  // 沿用历史时间顺序，金额缩小为离线样例。倒序列表中旧款转回不属于本轮离场。
  const prior = 'OP电竞->主账号\n2026-12-15 12:02:09\n6.00\n已完成';
  const into = '主账号->OP电竞\n2026-12-15 12:09:56\n-106.00\n已完成';
  const exit = 'OP电竞->主账号\n2026-12-15 12:10:30\n104.00\n已完成';
  const parse = (...rows: string[]) => transferAmounts(rows.join('\n'), 'OP电竞', at);
  const result = { incoming: 106, returned: 104, priorReturn: 6 };
  assert.deepEqual(parse(exit, into, prior), result);
  assert.deepEqual(parse(prior, into, exit), result);
  assert.deepEqual(parse(into, prior), { ...result, returned: null });
  assert.equal(parse(prior, into, exit.replace('已完成', '处理中')), null);
  assert.throws(() => parse(exit, into, prior, prior), /多笔转出/);
  assert.throws(() => parse(exit, into, exit), /多笔转出/);
  assert.throws(() => parse(exit.replace('12:10:30', '12:09:56'), into), /同秒/);
  const row: Attempt = { venue: 'OP电竞', status: 'accepted', at, amount: 2, nativeBefore: 106.53, before: 106, after: 104 };
  const before = { ...base, game: 6.53, priorReturn: 6 };
  const after = { ...result, main: 104, game: 0 };
  assert.deepEqual(reconcileWallet('OP电竞', before, after, [row], 100).tail, { opening: 6.53, closing: 0.53 });
  assert.throws(() => reconcileWallet('OP电竞', before, after, [row], 106), /净扣减/);
  assert.throws(() => reconcileWallet('OP电竞', before, { ...after, main: 110 }, [row]), /实收/);
  assert.throws(() => reconcileWallet('OP电竞', before, { ...after, returned: null }, [row]), /实收/);
  assert.throws(() => reconcileWallet('OP电竞', before, { ...after, priorReturn: 5, incoming: 105 }, [row]), /净扣减/);
  assert.throws(() => reconcileWallet('OP电竞', { ...base, game: 6 }, { ...after, priorReturn: 7, incoming: 107 }, [row]), /期初/);
  // 旧款在基线前已经进主账户，不再扣除，场馆仅余 0.53。
  const later = transferAmounts([exit, into, prior].join('\n'), 'OP电竞', at + 180_000);
  assert.deepEqual(later, { incoming: 106, returned: 104 });
  assert.deepEqual(reconcileWallet('OP电竞', { ...base, game: 0, main: 106 }, { ...later!, main: 104, game: 0 },
    [row], 106).tail, { opening: 0.53, closing: 0.53 });
}
