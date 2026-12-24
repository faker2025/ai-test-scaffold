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
  return verifyOrders(venue, priceReview ? [priceReview] : attempts, evidence, () => {
    let frame = 0; // 每次查询都从 1 编号，同名截图只留最后一次的结果
    return queryOrders(page, venue, env('TESTENV_ACCOUNTS_CASH_USER_USERNAME'), orderDays(venue, attempts, fallback), attempts,
      masks => capture('cp-6-1-query-' + (++frame), masks));
  }, inFlight);
}

type QueryResult = Matches & { matched: number; summary: string };
type Clock = { now(): number; wait(ms: number): Promise<void> };

const minute = 60_000;
const patience = 30 * minute;
// 体育场景按末笔时间每分钟复查一次，最多 30 分钟
export const reviewTimes = (last: number) => Array.from({ length: patience / minute }, (_, i) => last + (i + 1) * minute);
export const reviewDeadline = (attempts: readonly Attempt[]) =>
  Math.max(...attempts.map(a => a.placedAt ?? a.startAt ?? a.at)) + patience;

// 只查一次。没核齐且未满 30 分钟时返回 retry，由 pollVenues 下一轮再查。
export async function verifyOrders(venue: Venue, attempts: readonly Attempt[], evidence: Pick<Evidence, 'log'>,
    query: () => Promise<QueryResult>, inFlight?: Attempt, now = Date.now): Promise<QueryResult | 'retry' | undefined> {
  const rows = await query();
  evidence.log('S6 ' + venue, '观察', rows.summary);
  if (!attempts.length) {
    evidence.log('CP6-2 ' + venue, 'SKIP', '只核对查询条件和会员归属，没有本轮待匹配流水');
    return;
  }
  if (!ordersVerified(attempts, rows, inFlight)) {
    requireSafe(now() < reviewDeadline(attempts), '复查后仍未逐笔匹配，保留原流水，不补投');
    return 'retry';
  }
  const absent = attempts.filter(a => a.status === 'not-booked').length;
  const manualPrice = attempts.some(a => a.status === 'booked' && a.previewOdds !== undefined);
  evidence.log('CP6-2 ' + venue, manualPrice ? '观察' : 'PASS', (attempts.length - absent) + ' 笔逐笔匹配' +
    (manualPrice ? '，含人工登记的注单，仅核实入账，不判赔率通过' : '') +
    (absent ? '，人工未入账 ' + absent + ' 笔未见冲突记录' : ''));
  return rows;
}

// 各场馆轮流查，没核齐的下一分钟再查。先出结果的先通过，不等前面的场馆。
export async function pollVenues<T>(jobs: readonly T[], check: (job: T) => Promise<'retry' | 'done'>,
    clock: Clock = { now: Date.now, wait: delay }) {
  while (jobs.length) {
    const started = clock.now();
    const left: T[] = [];
    for (const job of jobs) if (await check(job) === 'retry') left.push(job);
    jobs = left;
    const wait = started + minute - clock.now();
    if (jobs.length && wait > 0) await clock.wait(wait);
  }
}
