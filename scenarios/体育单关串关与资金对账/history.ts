// 生产不登录后台，投完按平台「注单」页核对单号、本金和时间。
import { setTimeout as delay } from 'node:timers/promises';
import { matchBets, sportOrders } from '../娱乐场馆游戏投注与资金对账/ai';
import { localDay } from '../娱乐场馆游戏投注与资金对账/run';
import { labelOf, type Order } from './model';

/** 同一家场馆的注单逐张配对。对阵和串关场次页面读法没有实测过，不比对，由报告提示看截图 */
export async function matchHistory(orders: readonly Order[], read: () => Promise<string>, timeout = 60_000) {
  const bets = orders.map(o => ({ venue: o.provider + '体育', game: labelOf(o.provider, o.kind), stake: o.amount, at: o.at, seen: true }));
  const visit = { from: Math.min(...bets.map(b => b.at)), to: Math.max(...bets.map(b => b.at)), bets };
  for (const end = Date.now() + timeout; ; await delay(1000)) {
    const check = matchBets(visit, sportOrders(await read(), localDay().slice(0, 4)));
    if (!check.missing.length || Date.now() >= end) return {
      found: bets.flatMap(b => check.ids.has(b) ? [b.game + ' 注单号 ' + check.ids.get(b)] : []),
      missing: check.missing.map(b => b.game),
      extra: check.extra.map(r => r.amount + ' 元 注单号 ' + r.id),
    };
  }
}
