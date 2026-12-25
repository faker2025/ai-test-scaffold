// 仅本地 Playwright 页面、模拟时钟和独立流水，不读取真实账号或访问 UAT。
import { expect, test } from '@playwright/test';
import { checkAdmin } from '../体育单关串关与资金对账/admin-checks';
import { checkFront } from '../体育单关串关与资金对账/front-checks';
import { checkLedger } from '../体育单关串关与资金对账/ledger-checks';
import { checkPlan } from '../体育单关串关与资金对账/plan-checks';
import { matchHistory } from '../体育单关串关与资金对账/history';
import { localDay, localTime } from '../娱乐场馆游戏投注与资金对账/run';

test.use({ offline: true, viewport: { width: 393, height: 730 }, isMobile: false, deviceScaleFactor: 1 });
test('预演、只读、新轮次授权与环境和整张限额', () => checkPlan());
test('逐单扣款、待核防重、人工复核与只读回放', ({}, info) => checkLedger(info.outputPath('ledger')));
test('体育 Tab 四张草稿、模拟四次扣款、变价和串关总额保护', async ({ page }, info) =>
  checkFront(page, info.outputPath('front')));
test('FB 与 OB 体育筛选、串型与逐场对账、跨日和定时复查', async ({ page }) => checkAdmin(page));

test('生产按「注单」页逐张对本金和时间，少的和多的都列出来', async () => {
  // 取当天中午，避免跨日、跨年时算错
  const at = Date.parse(localDay() + 'T12:00:00+08:00');
  const order = (kind: 'single' | 'double', time: number) => ({ provider: 'OP' as const, kind, amount: 10, legs: [], at: time });
  const row = (id: string, time: number, amount = '10.00') => `本金：${amount}\n确认：${localTime(time).slice(5)}\n单号：${id}\n`;
  const orders = [order('single', at), order('double', at + 90_000)];
  const both = row('18899614151960001', at + 91_000) + row('18899614151960002', at + 2_000);
  let reads = 0;
  expect(await matchHistory(orders, async () => reads++ ? both : '')).toEqual({
    found: ['OP 单关 注单号 18899614151960002', 'OP 2 串 1 注单号 18899614151960001'], missing: [], extra: [] });
  expect(await matchHistory(orders, async () => row('18899614151960002', at + 2_000), 0)).toMatchObject({ missing: ['OP 2 串 1'], extra: [] });
  expect((await matchHistory(orders, async () => both + row('18899614151960003', at + 60_000, '5.00'), 0)).extra).toEqual(['5 元 注单号 18899614151960003']);
});
