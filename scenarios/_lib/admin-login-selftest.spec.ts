// 后台登录离线自测：页面与表单提交全部本机拦截，不连任何环境。
import { expect, test, type Page } from '@playwright/test';
import { loginAdmin, preflightAdminOcr } from './admin-login';

const url = 'http://admin.mock.invalid/';
const vars = { TESTENV_ADMIN_URL: url, TESTENV_ACCOUNTS_ADMIN_USERNAME: 'mock', TESTENV_ACCOUNTS_ADMIN_PASSWORD: 'mock' };
const flags = ['ADMIN_MANUAL_CAPTCHA', 'ADMIN_MANUAL_WINDOW', 'CAIO_TEST_BROWSER_ENDPOINT',
  'TESTENV_NAME', 'AI_TEST_ENV', 'TESTENV_PRODUCTION', 'AI_TEST_PRODUCTION',
  'TESTENV_ACCOUNTS_ADMIN_TOTP_SECRET', 'TESTENV_ACCOUNTS_ADMIN_KEY_CODE'];
const old = { ...process.env };
test.beforeEach(async ({ page }) => {
  Object.assign(process.env, vars);
  for (const k of flags) delete process.env[k];
  process.env.TESTENV_NAME = 'uat';
  await page.route('**/*', route => route.abort());
  await page.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
    <form onsubmit="document.body.innerHTML = document.querySelector('#code').value === 'ok' ? '<p class=dl-title>后台</p>' : ''; return false">
    <input id="loginName"><input id="password"><input id="code">
    <img alt="验证码" src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='80' height='30'/>">
    <button type="submit">登录</button></form>` }));
});
test.afterEach(() => {
  for (const k of [...Object.keys(vars), ...flags]) if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k];
});

// python 指向不存在的程序，自动识别必然失败
const broken = { storageStatePath: false as const, captcha: { python: 'no-such-python' } };
const human = (page: Page, asked: string[]) => async (text: string) => {
  asked.push(text);
  await page.fill('#code', 'ok');
  await page.click('button');
};

test('自动识别没成功时转人工，人输入后登录成功', async ({ page }) => {
  const asked: string[] = [];
  await loginAdmin(page, { ...broken, manualFallback: true, manualWaitMs: 10_000, onManual: human(page, asked) });
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain('[需要人工]');
  expect(asked[0]).toContain('找不到 Python');
});

test('没有窗口时不转人工，直接报错', async ({ page }) => {
  const asked: string[] = [];
  await expect(loginAdmin(page, { ...broken, manualFallback: false, onManual: human(page, asked) })).rejects.toThrow('找不到 Python');
  expect(asked).toEqual([]);
});

test('转人工后没人输入，到时间报错', async ({ page }) => {
  await expect(loginAdmin(page, { ...broken, manualFallback: true, manualWaitMs: 1_000 })).rejects.toThrow('未检测到登录成功');
});

test('其他非生产环境仍可选择人工', async ({ page }) => {
  process.env.TESTENV_NAME = 'staging';
  process.env.ADMIN_MANUAL_CAPTCHA = '1';
  const asked: string[] = [];
  await loginAdmin(page, { ...broken, onManual: human(page, asked) });
  expect(asked).toHaveLength(1);
});

for (const name of ['uat', 'test', 'sit']) {
  test(name + ' 环境忽略遗留人工开关，识别失败后才转人工', async ({ page }) => {
    process.env.TESTENV_NAME = name;
    process.env.ADMIN_MANUAL_CAPTCHA = '1';
    const asked: string[] = [];
    await loginAdmin(page, { ...broken, manualFallback: true, onManual: human(page, asked) });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('找不到 Python');
  });
}

test('已登录直接复用，不重复识别', async ({ page }) => {
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<div class="dl-title"></div>' }));
  expect(await loginAdmin(page, broken)).toEqual({ alreadyLoggedIn: true, attempts: 0 });
});

test('试玩前预检失败，无头或受管不可接管时进场前阻塞', () => {
  expect(() => preflightAdminOcr({ ...broken, manualFallback: false })).toThrow(/预检失败.*未进场/);
  process.env.CAIO_TEST_BROWSER_ENDPOINT = 'mock';
  expect(() => preflightAdminOcr({ ...broken, manualFallback: true })).toThrow(/找不到 Python.*未进场/);
  process.env.ADMIN_MANUAL_WINDOW = '1';
  expect(() => preflightAdminOcr({ ...broken, manualFallback: true })).not.toThrow();
});

test('生产不执行 OCR 依赖预检', () => {
  process.env.TESTENV_PRODUCTION = 'true';
  expect(() => preflightAdminOcr({ ...broken, manualFallback: false })).not.toThrow();
});

test('受管浏览器未确认可接管，不能仅凭 headed 等人工', async ({ page }) => {
  process.env.CAIO_TEST_BROWSER_ENDPOINT = 'mock';
  process.env.ADMIN_MANUAL_CAPTCHA = '1';
  const asked: string[] = [];
  await expect(loginAdmin(page, { ...broken, manualFallback: true, onManual: human(page, asked) }))
    .rejects.toThrow(/找不到 Python.*没有已确认可接管/);
  expect(asked).toHaveLength(0);
});

test('受管浏览器确认可接管后允许失败转人工，无头模式仍禁止等待', async ({ page }) => {
  process.env.CAIO_TEST_BROWSER_ENDPOINT = 'mock';
  process.env.ADMIN_MANUAL_WINDOW = '1';
  const asked: string[] = [];
  await expect(loginAdmin(page, { ...broken, manualFallback: false, onManual: human(page, asked) }))
    .rejects.toThrow('未等待人工输入');
  await loginAdmin(page, { ...broken, manualFallback: true, onManual: human(page, asked) });
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain('找不到 Python');
});

test('人工接管后只出现锁定提示，登录名未清空也必须立即停', async ({ page }) => {
  const showLock = async () => {
    await page.evaluate(() => { document.body.append('已锁定 private-detail'); });
  };
  await expect(loginAdmin(page, { ...broken, manualFallback: true, manualWaitMs: 3_000, onManual: showLock }))
    .rejects.toThrow(/^\[阻塞\] 后台登录：已锁定，已停止重试$/);
});

test('保存登录态的显式人工入口不走 OCR', async ({ page }) => {
  const asked: string[] = [];
  await loginAdmin(page, { ...broken, manualCaptcha: true, onManual: human(page, asked) });
  expect(asked[0]).toContain('未调用 OCR');
});

test('生产标记优先于环境名，禁止自动识别，保留显式人工入口', async ({ page }) => {
  process.env.TESTENV_PRODUCTION = 'true';
  await expect(loginAdmin(page, { ...broken, manualCaptcha: false })).rejects.toThrow('生产后台禁止自动识别');
  expect(page.url()).toBe('about:blank');
  const asked: string[] = [];
  await loginAdmin(page, { ...broken, manualCaptcha: true, onManual: human(page, asked) });
  expect(asked[0]).toContain('未调用 OCR');
});

test('生产人工入口不可见时不进入人工等待', async ({ page }) => {
  process.env.TESTENV_NAME = 'prod';
  process.env.CAIO_TEST_BROWSER_ENDPOINT = 'mock';
  await expect(loginAdmin(page, { ...broken, manualCaptcha: true, manualFallback: true }))
    .rejects.toThrow('没有已确认可接管');
});

// 仅用本地合成数字图覆盖实际 OCR 子进程。没有安装可选依赖时，其他分支仍可独立自测。
test.describe('本地合成图', () => {
  test.skip(process.env.ADMIN_OCR_OFFLINE_TEST !== '1', '设置 ADMIN_OCR_OFFLINE_TEST=1 运行合成图验证');
  test('无头测试环境用实际 Python 做依赖预检', () => {
    expect(() => preflightAdminOcr({ manualFallback: false })).not.toThrow();
  });
  const sample = '2856';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="112" height="44">
    <rect width="100%" height="100%" fill="white"/>
    <text font-family="Arial" font-size="34" x="12" y="34" letter-spacing="3">${sample}</text></svg>`;
  const html = `<form method="post"><input id="loginName"><input id="password"><input id="code" name="code">
    <img alt="验证码" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}">
    <button type="submit">登录</button></form>`;

  for (const name of ['uat', 'test']) {
    test(name + ' 受管环境登录成功，调用真实 OCR 并只提交一次模拟表单', async ({ page }) => {
      process.env.TESTENV_NAME = name;
      process.env.ADMIN_MANUAL_CAPTCHA = '1';
      process.env.CAIO_TEST_BROWSER_ENDPOINT = 'mock';
      let posts = 0;
      await page.route(url, route => {
        const req = route.request();
        const submitted = req.method() === 'POST';
        if (submitted) posts++;
        const success = new URLSearchParams(req.postData() ?? '').get('code') === sample;
        return route.fulfill({ contentType: 'text/html; charset=utf-8',
          body: !submitted ? html : success ? '<p class="dl-title">后台</p>' : '验证码错误' });
      });
      const result = await loginAdmin(page, { storageStatePath: false, manualFallback: true });
      expect(result).toEqual({ alreadyLoggedIn: false, attempts: 1 });
      expect(posts).toBe(1);
    });
  }

  for (const error of ['密码错误', '已锁定']) {
    test(error + ' 时不重试、不转人工、不回显页面内容', async ({ page }) => {
      let posts = 0;
      await page.route(url, route => {
        if (route.request().method() === 'POST') posts++;
        return route.fulfill({ contentType: 'text/html; charset=utf-8',
          body: posts ? html + '<div>登录失败 ' + error + ' private-detail</div>' : html });
      });
      const asked: string[] = [];
      await expect(loginAdmin(page, { storageStatePath: false, manualFallback: true, onManual: human(page, asked) }))
        .rejects.toThrow(new RegExp('^\\[阻塞\\] 后台登录：' + error + '，已停止重试$'));
      expect(posts).toBe(1);
      expect(asked).toHaveLength(0);
    });
  }
});
