// 存取款场景 S1：提交充值。
import type { Page } from '@playwright/test';
import { clearToasts, readToasts } from '../_lib/toasts';
import { withdrawalText } from './withdrawals';

/** 只存款：SCENARIO_DEPOSIT_ONLY=1。写错时直接停下，避免当成完整流程去取款、互转 */
export function parseDepositOnly(e: NodeJS.ProcessEnv): boolean {
  const raw = e.SCENARIO_DEPOSIT_ONLY;
  if (raw === undefined) return false;
  if (raw !== '1') throw new Error('SCENARIO_DEPOSIT_ONLY 只接受 1');
  if (e.SCENARIO_WITHDRAW_ONLY !== undefined || e.SCENARIO_TRANSFER_ONLY === '1' || e.SCENARIO_ORDERS || e.SCENARIO_VERIFY_ONLY) throw new Error('只存款不能与只取款、只互转或只查订单混用');
  return true;
}

/** 返回页面上显示的那个充值标签，都没有时为空。各环境开放的标签不同，新旧版叫法也不同 */
export async function findTab(page: Page, names: readonly string[], timeout = 15_000): Promise<string> {
  const tab = page.getByText(new RegExp(`^(?:${names.join('|')})$`)).first();
  return tab.waitFor({ timeout }).then(async () => (await tab.innerText()).trim(), () => '');
}

// 新版充值页（SIT 2026-12-30）：渠道上不写限额，选中后写在金额框的占位文字里，如「单笔限额 100.00~5,000.00」
const newAmount = (page: Page) => page.getByPlaceholder(/^单笔限额/);
export const isNewDeposit = (page: Page): Promise<boolean> => newAmount(page).isVisible();

/** 新版充值页：逐个选中当前标签的渠道读限额，不提交。锁定中和要先实名的渠道点了会弹窗，跳过 */
export function readNewChannels(page: Page): Promise<{ name: string; min: number; max: number; pageIndex: number }[]> {
  return page.evaluate(async () => {
    const title = [...document.querySelectorAll('span')].find((e) => e.textContent?.trim() === '充值方式');
    const found = [];
    for (const tile of title?.parentElement?.nextElementSibling?.querySelectorAll('button') ?? []) {
      const name = tile.querySelector('span')?.textContent?.trim();
      if (!name || /锁定中|实名认证/.test(tile.textContent ?? '')) continue;
      tile.click();
      await new Promise((r) => setTimeout(r, 50));
      const limit = document.querySelector('input[placeholder^="单笔限额"]')?.getAttribute('placeholder')?.match(/([\d,.]+)\s*~\s*([\d,.]+)/);
      if (!limit) continue;
      const slide = tile.closest('.swiper-slide');
      const [min, max] = limit.slice(1).map((n) => Number(n.replace(/,/g, '')));
      found.push({ name, min, max, pageIndex: slide ? [...slide.parentElement!.children].indexOf(slide) : 0 });
    }
    return found;
  });
}

/** 填充值金额：新版直接填，旧版点快捷金额 */
export async function chooseAmount(page: Page, amount: number): Promise<void> {
  if (await isNewDeposit(page)) await newAmount(page).fill(String(amount));
  else await page.getByText(new RegExp(`^¥\\s*${amount}$`)).first().click();
}

/**
 * 点「立即充值」，等下单接口返回后关掉第三方支付窗口（不操作），返回页面提示，没有时为空。
 * 网站先弹出空白窗口、再发下单请求：窗口一弹出就离开充值页会打断请求，订单可能没有生成（2026-12-19 SIT 拦截请求验证）。
 */
export async function submitDeposit(page: Page, waitMs = 75_000): Promise<string> {
  const isOrder = (url: string, method: string) => method === 'POST' && /^\/api\/center\/deposit\/|^\/v3\/pay\/deposit\/save$/.test(new URL(url).pathname);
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
    const newNotice = page.getByRole('button', { name: '我已知晓，继续充值', exact: true }); // 新版「充值前请确认」
    const shown = await Promise.race([notice.or(newNotice).first().waitFor({ timeout: waitMs }).then(() => true, () => false), sent]);
    if (shown && (await newNotice.isVisible())) {
      await clearToasts(page);
      await newNotice.click();
    } else if (shown) {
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
