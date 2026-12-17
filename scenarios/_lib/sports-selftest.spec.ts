// 仅本地 Playwright 页面、模拟时钟和独立流水，不读取真实账号或访问 UAT。
import { test } from '@playwright/test';
import { checkAdmin } from '../体育单关串关与资金对账/admin-checks';
import { checkFront } from '../体育单关串关与资金对账/front-checks';
import { checkLedger } from '../体育单关串关与资金对账/ledger-checks';
import { checkPlan } from '../体育单关串关与资金对账/plan-checks';

test.use({ offline: true, viewport: { width: 393, height: 730 }, isMobile: false, deviceScaleFactor: 1 });
test('预演、只读、新轮次授权与环境和整张限额', () => checkPlan());
test('逐单扣款、待核防重、人工复核与只读回放', ({}, info) => checkLedger(info.outputPath('ledger')));
test('体育 Tab 四张草稿、模拟四次扣款、变价和串关总额保护', async ({ page }, info) =>
  checkFront(page, info.outputPath('front')));
test('FB 与 OB 体育筛选、串型与逐场对账、跨日和定时复查', async ({ page }) => checkAdmin(page));
