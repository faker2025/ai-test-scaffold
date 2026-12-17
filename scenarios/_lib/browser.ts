// 公司机器人的机器只允许用受管 Chrome，连接地址由 caio-test-resources run 注入。没有地址时照旧自己启动。
import { chromium, test as base, type Browser, type LaunchOptions } from '@playwright/test';

/** 连接受管 Chrome 后，close() 只销毁本次创建的隔离窗口并断开连接，不关闭 Chrome。不要使用 contexts()[0]，那是共用的默认窗口 */
export function openBrowser(options: LaunchOptions): Promise<Browser> {
  const endpoint = process.env.CAIO_TEST_BROWSER_ENDPOINT;
  return endpoint ? chromium.connectOverCDP(endpoint) : chromium.launch(options);
}

// 使用 page / browser 夹具的场景从这里导入 test
export const test = process.env.CAIO_TEST_BROWSER_ENDPOINT
  ? base.extend<object, { browser: Browser }>({
      browser: [async ({}, use) => {
        const browser = await openBrowser({});
        await use(browser);
        await browser.close();
      }, { scope: 'worker' }],
    })
  : base;
