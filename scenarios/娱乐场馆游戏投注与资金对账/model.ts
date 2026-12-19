import type { Locator, Page } from '@playwright/test';

export const venues = ['OP体育', 'EB体育', 'OP电竞', 'EB真人', 'PP电子', 'OP彩票', '双赢棋牌'] as const;
export type Venue = typeof venues[number];
// AI 随机试玩按类型抽场馆，名单以页面为准
export const kinds = ['体育', '电竞', '彩票', '真人', '电子'];
export type OddsPolicy = 'off' | 'better' | 'latest' | 'any' | 'unknown' | 'not-shown';
export type SubmissionKind = 'click' | 'slide';
export const oddsLabels: Record<OddsPolicy, string> = {
  off: '关闭', better: '接受更优赔率', latest: '接受最新赔率', any: '接受任何赔率变动',
  unknown: '状态不明', 'not-shown': '未展示',
};

// 仅限本场景的 UAT 盘口。用于定位检查、正式提交及流水回读，不更改用户设置。
export function policyAllowed(venue: Venue, policy?: OddsPolicy) {
  if (policy === 'off' || policy === 'better') return true;
  if (venue === 'OP体育') return policy === 'not-shown';
  return (venue === 'OP电竞' || venue === 'EB体育') && (policy === 'latest' || policy === 'any');
}
export type Shot = (label: string, masks?: Locator[]) => Promise<void>;

export interface Receipt {
  before: number;
  after: number;
  // 体育和电竞在提交前读取的场馆原生余额。平台弹窗可能只显示整数。
  nativeBefore?: number;
  previewOdds?: number;
  oddsPolicy?: OddsPolicy;
  submissionKind?: SubmissionKind;
  receiptOdds?: number;
  backendOdds?: number;
  payout?: number;
  ticket?: string;
  issue?: string;
  event?: string;
  placedAt?: number;
}

export interface Attempt extends Partial<Receipt> {
  venue: Venue;
  amount: number;
  // PP 的 before/after 始终保留平台原始显示。按后台派彩核算的金额单独存放。
  slotBalance?: { before: number; after: number };
  at: number;
  startAt?: number;
  status: 'pending' | 'accepted' | 'not-submitted' | 'booked' | 'not-booked';
  review?: { at: number; ref: string };
}

export interface PlayContext {
  page: Page;
  venue: Venue;
  amount: number;
  previous: readonly Attempt[];
  previousSlotAt?: number;
  shot: Shot;
  // 提交前完成预检，每次只允许一次点击或一次滑动。
  submit: (details: Partial<Pick<Receipt, 'event' | 'before' | 'previewOdds' | 'oddsPolicy' | 'submissionKind'>>,
    execute: () => Promise<void>) => Promise<void>;
  startOnce: (click: () => Promise<void>) => Promise<void>;
}
