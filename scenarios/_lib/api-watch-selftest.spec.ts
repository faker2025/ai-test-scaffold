// 自测：会员接口失败要能报出来，恢复后清除。不访问测试环境。
import { expect } from '@playwright/test';
import { test } from './browser';
import { watchApi } from './api-watch';

test('会员接口失败能报出来，成功后清除，其他接口不管', async ({ page }) => {
  let mode: 'ok' | '403' | 'fail' = '403';
  await page.route('http://selftest.test/**', (r) =>
    !r.request().url().includes('/api/') || mode === 'ok' ? r.fulfill({ body: 'ok' }) : mode === '403' ? r.fulfill({ status: 403 }) : r.abort('failed'));
  const error = watchApi(page);
  await page.goto('http://selftest.test/');
  const call = (path: string) => page.evaluate((p) => fetch(p).then(() => {}, () => {}), path);

  await call('/api/website/setting');
  expect(error()).toBe('');
  await call('/api/history/list?token=x');
  await expect.poll(() => error()).toBe('/api/history/list 返回 403'); // 不带参数
  expect(error(/member/)).toBe('');
  mode = 'fail';
  await call('/api/history/list');
  await expect.poll(() => error()).toContain('请求失败');
  mode = 'ok';
  await call('/api/history/list');
  await expect.poll(() => error()).toBe('');
});
