import type { Page } from '@playwright/test';
import { setTimeout as delay } from 'node:timers/promises';
import { env } from '../_lib/testenv';
import { orderDays, queryOrders } from './admin';
import type { Evidence } from './evidence';
import type { Attempt, Venue } from './model';
import { ordersVerified, type Matches } from './review';
import { requireSafe } from './run';

export async function verify(page: Page, venue: Venue, fallback: string, attempts: Attempt[], evidence: Evidence,
    inFlight?: Attempt, priceReview?: Attempt) {
  const capture = evidence.shot(page, venue, true);
  if (priceReview) requireSafe(attempts.includes(priceReview) && priceReview.review && priceReview.status === 'booked' &&
    priceReview.previewOdds !== undefined && !inFlight, '单笔核价复核范围不符');
  // 仍用同场全部流水排除重复匹配。人工复核只对当前一笔出结论，其余未核项不能连带解锁。
  // 等待可能跨过午夜，每次都重算查询日期、重填筛选条件并留证。
  return verifyOrders(venue, priceReview ? [priceReview] : attempts, evidence, () => queryOrders(page, venue,
    env('TESTENV_ACCOUNTS_CASH_USER_USERNAME'), orderDays(venue, attempts, fallback), attempts,
    masks => capture('cp-6-1-query', masks)), inFlight);
}

type QueryResult = Matches & { matched: number; summary: string };
type Clock = { now(): number; wait(ms: number): Promise<void> };

export const reviewTimes = (last: number) => [5, 15, 30].map(minutes => last + minutes * 60_000);

// 首查立即执行。后续按末笔实际时间计算绝对节点，查单用时和已错过的节点都不再追加等待。
export async function verifyOrders(venue: Venue, attempts: readonly Attempt[], evidence: Pick<Evidence, 'log'>,
    query: () => Promise<QueryResult>, inFlight?: Attempt, clock: Clock = { now: Date.now, wait: delay }) {
  const last = Math.max(...attempts.map(a => a.placedAt ?? a.startAt ?? a.at));
  const deadlines = reviewTimes(last);
  for (;;) {
    const rows = await query();
    evidence.log('S6 ' + venue, '观察', rows.summary);
    if (!attempts.length) {
      evidence.log('CP6-2 ' + venue, 'SKIP', '只核对查询条件和会员归属，没有本轮待匹配流水');
      return;
    }
    if (ordersVerified(attempts, rows, inFlight)) {
      const absent = attempts.filter(a => a.status === 'not-booked').length;
      const manualPrice = attempts.some(a => a.status === 'booked' && a.previewOdds !== undefined);
      evidence.log('CP6-2 ' + venue, manualPrice ? '观察' : 'PASS', (attempts.length - absent) + ' 笔逐笔匹配' +
        (manualPrice ? '，含人工登记的注单，仅核实入账，不判赔率通过' : '') +
        (absent ? '，人工未入账 ' + absent + ' 笔未见冲突记录' : ''));
      return rows;
    }
    const now = clock.now();
    while (deadlines.length && deadlines[0] <= now) deadlines.shift();
    const next = deadlines.shift();
    requireSafe(next !== undefined, '复查后仍未逐笔匹配，保留原流水，不补投');
    await clock.wait(next - now);
  }
}
