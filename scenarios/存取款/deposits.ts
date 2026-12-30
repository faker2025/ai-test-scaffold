// 存取款场景 S1：提交充值。
import type { Page } from '@playwright/test';
import { clearToasts, readToasts } from '../_lib/toasts';
import { withdrawalText } from './withdrawals';

/** 充值标签有没有显示。各环境开放的标签不同，没有的跳过，不影响其他标签 */
export const hasTab = (page: Page, tab: string, timeout = 15_000): Promise<boolean> =>
  page.getByText(tab, { exact: true }).first().waitFor({ timeout }).then(() => true, () => false);

/**
 * 点「立即充值」，等下单接口返回后关掉第三方支付窗口（不操作），返回页面提示，没有时为空。
 * 网站先弹出空白窗口、再发下单请求：窗口一弹出就离开充值页会打断请求，订单可能没有生成（2026-12-19 SIT 拦截请求验证）。
 */
export async function submitDeposit(page: Page, waitMs = 75_000): Promise<string> {
  const isOrder = (url: string, method: string) => method === 'POST' && new URL(url).pathname.startsWith('/api/center/deposit/');
  const order = Promise.race([
    page.waitForResponse((r) => isOrder(r.url(), r.request().method()), { timeout: waitMs })
      .then((r) => (r.status() >= 400 ? `下单接口返回 ${r.status()}` : ''), () => `${waitMs / 1000} 秒内没等到下单接口返回`),
    page.waitForEvent('requestfailed', { predicate: (r) => isOrder(r.url(), r.method()), timeout: waitMs })
      .then((r) => `下单请求失败 ${r.failure()?.errorText ?? ''}`, () => new Promise<string>(() => {})),
  ]);
  const sent = page.waitForEvent('request', { predicate: (r) => isOrder(r.url(), r.method()), timeout: waitMs }).then(() => false, () => false);
  const windows: Page[] = [];
  const onPopup = (p: Page) => void windows.push(p);
  page.on('popup', onPopup);
  try {
    await clearToasts(page);
    await page.getByRole('button', { name: /^立即充值/ }).first().click();

    // 有的渠道先弹注意事项，确认后才下单；勾过「24小时内不再提醒」就不再弹。
    // 弹窗首次使用时才加载，可能超过 3 秒（2026-12-19 UAT），所以等到弹窗出现或下单请求发出，不固定秒数
    const notice = page.getByText('我已清楚明白注意事项');
    if (await Promise.race([notice.waitFor({ timeout: waitMs }).then(() => true, () => false), sent])) {
      const boxes = page.getByRole('checkbox');
      for (let k = 0; k < (await boxes.count()); k++) {
        const b = boxes.nth(k);
        if ((await b.isVisible()) && !(await b.isChecked().catch(() => true))) await b.check().catch(() => b.click());
      }
      await clearToasts(page);
      await page.getByRole('button', { name: '确认', exact: true }).click();
    }
    const problem = await order;
    await page.waitForTimeout(2_000); // 等页面提示出现
    const tips = (await readToasts(page)).slice(-3).map(withdrawalText).join(' / ');
    return [problem, tips && `页面提示「${tips}」`].filter(Boolean).join('，');
  } finally {
    page.off('popup', onPopup);
    for (const p of windows) await p.close().catch(() => {});
  }
}
