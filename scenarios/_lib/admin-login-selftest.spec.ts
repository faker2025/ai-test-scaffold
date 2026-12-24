// 后台登录转人工的离线自测：假登录页，不连任何环境。
import { expect, test, type Page } from '@playwright/test';
import { loginAdmin } from './admin-login';

const url = 'http://admin.mock.invalid/';
const vars = { TESTENV_ADMIN_URL: url, TESTENV_ACCOUNTS_ADMIN_USERNAME: 'mock', TESTENV_ACCOUNTS_ADMIN_PASSWORD: 'mock' };
const old = { ...process.env };
test.beforeEach(async ({ page }) => {
  Object.assign(process.env, vars);
  delete process.env.ADMIN_MANUAL_CAPTCHA;
  await page.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
    <form onsubmit="document.body.innerHTML = document.querySelector('#code').value === 'ok' ? '<p class=dl-title>后台</p>' : ''; return false">
    <input id="loginName"><input id="password"><input id="code">
    <img alt="验证码" src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='80' height='30'/>">
    <button type="submit">登录</button></form>` }));
});
test.afterEach(() => {
  for (const k of [...Object.keys(vars), 'ADMIN_MANUAL_CAPTCHA']) if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k];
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
});

test('没有窗口时不转人工，直接报错', async ({ page }) => {
  const asked: string[] = [];
  await expect(loginAdmin(page, { ...broken, manualFallback: false, onManual: human(page, asked) })).rejects.toThrow('找不到 Python');
  expect(asked).toEqual([]);
});

test('转人工后没人输入，到时间报错', async ({ page }) => {
  await expect(loginAdmin(page, { ...broken, manualFallback: true, manualWaitMs: 1_000 })).rejects.toThrow('未检测到登录成功');
});

test('ADMIN_MANUAL_CAPTCHA=1 直接走人工，不先自动识别', async ({ page }) => {
  process.env.ADMIN_MANUAL_CAPTCHA = '1';
  const asked: string[] = [];
  await loginAdmin(page, { ...broken, onManual: human(page, asked) });
  expect(asked).toHaveLength(1);
});
