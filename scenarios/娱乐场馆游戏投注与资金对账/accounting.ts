import type { Attempt, Venue } from './model';

// 场馆账变最多四位小数。按整数运算，避免先舍入到分导致进位或少算尾款。
export const precision = 10_000;
export function units(value?: number) {
  if (typeof value !== 'number' || value < 0) throw Error('缺少有效余额或金额');
  const n = Math.round(value * precision);
  if (!Number.isSafeInteger(n) || Math.abs(n - value * precision) > 0.00001) throw Error('金额精度异常');
  return n;
}

// 仅允许完整金额或其整数部分。凡弹窗显示角分，都必须与账面一致。
export function slotDisplayMatches(display: number | undefined, expected: number) {
  const shown = units(display), exact = units(expected);
  return shown === exact || shown === exact - exact % precision;
}

export function isSports(venue: Venue): venue is 'OP体育' | 'EB体育' | 'OP电竞' {
  return venue === 'OP体育' || venue === 'EB体育' || venue === 'OP电竞';
}

// 转入之前若先转回旧款，场馆的净增加仍等于主账户净扣减。两端的平台读数可能省略尾数。
export function sportsEntryMatches(baseline: number, net: number, displayed: number) {
  const debit = units(net), opening = units(baseline), entered = units(displayed);
  return debit > 0 && (slotDisplayMatches(displayed, (opening + debit) / precision) ||
    entered >= debit && slotDisplayMatches(baseline, (entered - debit) / precision));
}

// 开关切换时若恰好回收旧款，仅接受整额或全部整数部分。优先保留可见的小数。
export function openingAfterReturn(shown: number, credit: number, left: number) {
  const opening = Math.max(units(shown), units(credit) + units(left)) / precision;
  if (!slotDisplayMatches(shown, opening) || !slotDisplayMatches(credit, opening) ||
      !slotDisplayMatches(left, (units(opening) - units(credit)) / precision)) {
    throw Error('CP2-2 转入前回收与场馆余额不符');
  }
  return opening;
}

// 上轮尾款已包含在期初余额中，只用来校验下限，不再加一次。原生读数必须完整。
export function sportsOpening(baseline: number, net: number, native?: number, prior = 0, entryGame?: number) {
  const opening = units(native) - units(net);
  if (!units(net) || opening < units(prior) || !slotDisplayMatches(baseline, opening / precision) ||
      (entryGame !== undefined && !slotDisplayMatches(entryGame, native!))) {
    throw Error('体育或电竞场馆原生余额与期初余额、净扣减或上轮尾款不符');
  }
  return opening / precision;
}

export function sportsAfter(before: number, a: Attempt) {
  const balance = units(before);
  if (!units(a.amount) || units(a.amount) > balance ||
      (a.nativeBefore !== undefined && units(a.nativeBefore) !== balance) ||
      !slotDisplayMatches(a.before, before)) throw Error('体育或电竞逐笔余额不连续');
  const after = (balance - units(a.amount) + units(a.payout ?? 0)) / precision;
  if (!slotDisplayMatches(a.after, after)) throw Error('体育或电竞扣款与场馆余额不符');
  return after;
}

export function slotOpening(incoming: number | undefined, opening: number) {
  if (!units(incoming) || units(opening) >= precision) throw Error('PP 电子转入或期初尾款异常');
  return (units(incoming) + units(opening)) / precision;
}

export function settleSlot(observed: Attempt, before: number, payout: number) {
  const left = units(before) - units(observed.amount);
  if (observed.venue !== 'PP电子' || left < 0 || !slotDisplayMatches(observed.before, before)) {
    throw Error('PP 电子旋转前余额与转入或上笔结余不符');
  }
  const after = (left + units(payout)) / precision;
  if (!slotDisplayMatches(observed.after, after)) throw Error('PP 电子弹窗余额与后台派彩不符，保留待核');
  return { before, after };
}
