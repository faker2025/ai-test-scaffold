// 用本机 Chrome 模拟受管浏览器：脚本连上去、用完断开，Chrome 必须还在，原有窗口不受影响。
import { chromium, expect, test } from '@playwright/test';
import { openBrowser } from './browser';
import { production } from './testenv';

const language = () => production() ? 'zh-CN' : 'en-US';

test('有连接地址时接入受管 Chrome，前后台隔离，结束后不关闭它', async ({ headless }, info) => {
  const port = 20000 + Math.floor(Math.random() * 10000);
  const managed = await chromium.launchPersistentContext(info.outputPath('profile'), {
    channel: 'chrome', headless, args: ['--remote-debugging-port=' + port],
  });
  const old = process.env.CAIO_TEST_BROWSER_ENDPOINT;
  process.env.CAIO_TEST_BROWSER_ENDPOINT = 'http://127.0.0.1:' + port;
  try {
    await managed.pages()[0].setContent('<title>原有窗口</title>');
    const pc = await openBrowser({}), mobile = await openBrowser({});
    const admin = await pc.newPage({ viewport: { width: 1560, height: 970 } });
    const h5 = await mobile.newPage({ viewport: { width: 393, height: 659 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    await admin.context().addCookies([{ name: 'who', value: 'admin', url: 'https://mock.invalid' }]);
    expect(await h5.context().cookies('https://mock.invalid')).toEqual([]);
    expect(await managed.cookies('https://mock.invalid')).toEqual([]);
    await h5.setContent('<meta name="viewport" content="width=device-width">');
    expect(await h5.evaluate(() => [innerWidth, navigator.maxTouchPoints > 0])).toEqual([393, true]);
    expect(await h5.evaluate(() => navigator.language)).toBe(language());
    expect(await admin.evaluate(() => innerWidth)).toBe(1560);
    await mobile.close();
    expect(await admin.evaluate(() => innerWidth)).toBe(1560);
    await pc.close();
    expect(await managed.pages()[0].title()).toBe('原有窗口');
    const again = await openBrowser({});
    expect(again.contexts()).toHaveLength(1);
    await again.close();
  } finally {
    if (old === undefined) delete process.env.CAIO_TEST_BROWSER_ENDPOINT; else process.env.CAIO_TEST_BROWSER_ENDPOINT = old;
    await managed.close();
  }
});

test('生产用中文浏览器，SIT、UAT 保持原样，自己新开的窗口也一样', async ({ page }) => {
  expect(await page.evaluate(() => navigator.language)).toBe(language());
  const own = await openBrowser({ channel: 'chrome', headless: true });
  try {
    const h5 = await own.newPage({ viewport: { width: 393, height: 659 }, isMobile: true, hasTouch: true });
    expect(await h5.evaluate(() => navigator.language)).toBe(language());
  } finally {
    await own.close();
  }
});
