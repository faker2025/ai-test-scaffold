// 场景回归脚本：常规页面遍历。登录后逐个打开会员端 H5 页面，只浏览，不提交任何内容，不进后台。
// 生产加 AI_TEST_ENV=prod AI_TEST_PRODUCTION=prod，见 scenarios/README.md「在生产运行」
//
// 运行：python scripts/test-env.py run npx playwright test --config scenarios/playwright.config.ts "scenarios/常规页面遍历" --project=h5
// Java 转 Go 对比：分别设 AI_TEST_BACKEND=java、go 各跑一遍，再运行 python scripts/compare-backends.py --env test
import { expect } from '@playwright/test';
import { watchBackend } from '../_lib/backend';
import { test } from '../_lib/browser';
import { reportMeta, reportProblem, reportRow } from '../_lib/final-report';
import { lockRun } from '../_lib/run-lock';
import { env } from '../_lib/testenv';
import { loginMember, mine } from '../娱乐场馆游戏投注与资金对账/wallet';
import { DISCOUNTS, ITEMS, firstDiscount, judge, visit, type Visit } from './pages';

const DETAIL = { id: 'P49', name: '优惠详情（列表第一个）' };
let release: (() => void) | undefined;
test.beforeEach(async () => { release = await lockRun([env('TESTENV_ACCOUNTS_CASH_USER_USERNAME')]); });
test.afterEach(() => release?.());

test('常规页面遍历', async ({ page }, info) => {
  test.setTimeout(60 * 60_000);
  watchBackend(page, info);
  reportMeta(info, { mode: '页面遍历，只浏览', account: env('TESTENV_ACCOUNTS_CASH_USER_USERNAME'), next: '对照截图复核没通过的页面，确认后再登记缺陷' });
  reportRow(info, { id: 'LOGIN', name: '登录', expected: '「我的」页显示该用户名', match: '^(?:FAIL )?LOGIN|^CP1-2' });
  reportRow(info, { id: 'P00', name: '公共部分（页头、页脚等）', expected: '没有报错提示', match: '^P00 ' });
  for (const { id, name } of [...ITEMS, DETAIL]) reportRow(info, { id, name, expected: '正常打开，有内容，没有报错提示', match: `^${id} ` });

  await test.step('LOGIN 登录', () => loginMember(page)); // 出错时写明卡在哪一步，后面的页面记「未执行」
  const base = env('TESTENV_H5_URL'); // 登录后再读：生产入口会跳转，登录时换成实际域名
  reportRow(info, { id: 'LOGIN', status: 'PASS', actual: '与预期一致' });

  const visits: Visit[] = [];
  const todo = [...ITEMS]; // 优惠列表看完后，把第一个优惠的详情页接在最后
  let failures = 0;
  try {
    for (const item of todo) {
      const seen = await test.step(`${item.id} ${item.name}`, () => visit(page, base, item));
      const name = `${item.id} ${item.name}`;
      console.log(`[页面] ${name}：${seen.status} ${[seen.text, ...seen.tips, ...seen.notes].join('；')}`);
      // 每页都附图，按手机屏幕大小截，免得报告太大
      await page.screenshot({ scale: 'css' }).then(body => info.attach(name, { body, contentType: 'image/png' })).catch(() => {});
      if (seen.login) {
        // 分清是这一页误报，还是整个登录都掉了
        await page.goto(new URL('/zh/mine/mine_h5', base).href, { waitUntil: 'domcontentloaded' }).catch(() => {});
        if (!await mine(page).then(() => true, () => false)) {
          reportProblem(info, 'BLOCKED', `${name}：打开后登录失效，后面的页面没有测`);
          break;
        }
        seen.text += '，但登录仍有效，其他页面照常打开';
      }
      visits.push(seen);
      if (item.path === DISCOUNTS) {
        const path = await test.step('点开第一个优惠', () => firstDiscount(page, base)).catch(() => '');
        if (path) todo.push({ ...DETAIL, path });
        else reportRow(info, { id: DETAIL.id, status: '未确认', actual: '优惠列表没有优惠，或点了没有进入详情页' });
      }
    }
  } finally {
    // 超时或中途停下时，已经看过的页面也要有结论
    const { common, pages } = judge(visits);
    if (visits.length) reportRow(info, { id: 'P00', ...common });
    pages.forEach((row, i) => reportRow(info, { id: todo[i].id, ...row }));
    failures = [common, ...pages].filter(r => r.status === 'FAIL').length;
  }
  expect(failures, '失败的页面').toBe(0);
});
