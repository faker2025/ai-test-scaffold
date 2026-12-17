// 图形验证码 OCR 自检（默认跳过，改了环境 / 换了识别库版本后跑一次复核）。
//
//   CAPTCHA_SELFTEST=1 python scripts/test-env.py run npx playwright test --config scenarios/playwright.config.ts "scenarios/_lib/captcha-selftest.spec.ts" --project=pc
//
// 会真实请求后台并登录一次（测试环境、测试账号）。断言只看长度 / 置信度 / 登录结果，
// 不打印、不 attach 识别出的验证码字符。不要连续反复跑：后台对失败登录有 IP 限制，
// 万一识别或密码出问题，连跑几次可能把环境锁住。
import { expect, test } from '@playwright/test';
import { ADMIN_SELECTORS, isAdminLoggedIn, loginAdmin } from './admin-login';
import { readCaptcha } from './captcha';
import { env } from './testenv';

const enabled = process.env.CAPTCHA_SELFTEST === '1';

test.describe('图形验证码 OCR', () => {
  test.beforeEach(() => {
    test.skip(!enabled, '默认跳过：设 CAPTCHA_SELFTEST=1 才运行（会真实登录后台）');
  });

  test('能识别登录页上当前显示的验证码', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'pc', '管理后台只在 pc 项目跑');
    await page.goto(env('TESTENV_ADMIN_URL'), { waitUntil: 'domcontentloaded' });

    const read = await test.step('截图当前验证码并识别', async () =>
      readCaptcha(page.locator(ADMIN_SELECTORS.captchaImage).first(), { length: 5 }),
    );

    await test.step('识别结果是 5 位数字且置信度达标', async () => {
      expect(read.text).toMatch(/^\d{5}$/);
      expect(read.confidence).toBeGreaterThan(0.5);
    });
  });

  test('自动登录后台（账号密码 + 图片验证码）', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'pc', '管理后台只在 pc 项目跑');

    const result = await test.step('登录', async () => loginAdmin(page, { storageStatePath: false }));

    await test.step('进入后台首页', async () => {
      expect(result.alreadyLoggedIn).toBe(false);
      expect(result.attempts).toBeGreaterThanOrEqual(1);
      expect(result.attempts).toBeLessThanOrEqual(3);
      expect(await isAdminLoggedIn(page)).toBe(true);
      await expect(page.locator(ADMIN_SELECTORS.dashboard).first()).toBeVisible();
    });
  });

  // 不在这里测「登录失败 → 重试」：后台对失败登录按 IP 限制，连续失败会返回
  // 「登录失败次数过多」并把环境锁约 1 小时，跑一次就影响所有人。
  // 要验证这条路径，用本机模拟页面（page.route 拦截 + 表单 POST）跑，别打真实后台。
});
