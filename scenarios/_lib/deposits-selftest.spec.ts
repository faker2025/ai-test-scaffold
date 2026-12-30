// 自测：提交充值。不访问测试环境，页面行为按 2026-12-19 SIT 实测模拟：先弹空白窗口，再发下单请求。
import { expect, type Page } from '@playwright/test';
import { test } from './browser';
import { hasTab, submitDeposit } from '../存取款/deposits';
import { installToastRecorder } from './toasts';

async function open(page: Page, opt: { notice?: boolean; status?: number; delay?: number; abort?: boolean }) {
  const orders: string[] = [];
  await installToastRecorder(page);
  await page.route('http://selftest.test/**', async (r) => {
    if (!r.request().url().includes('/api/')) {
      return r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<button id=go>立即充值</button><div id=box></div><script>
        const submit = async () => {
          const w = window.open('about:blank');
          const ok = await fetch('/api/center/deposit/online', { method: 'POST' }).then((x) => x.ok, () => false);
          if (!ok) { w.close(); const d = document.createElement('div'); d.textContent = '渠道维护中'; document.body.append(d); }
        };
        go.onclick = () => ${opt.notice ? `setTimeout(() => {
          box.innerHTML = '<label><input type=checkbox id=c>我已清楚明白注意事项</label><button id=ok>确认</button>';
          ok.onclick = () => { if (c.checked) { box.innerHTML = ''; submit(); } };
        }, 5000)` : 'submit()'};
      </script>` });
    }
    await new Promise((f) => setTimeout(f, opt.delay ?? 0));
    if (opt.abort) return r.abort('failed');
    await r.fulfill({ status: opt.status ?? 200, body: '{}' });
    orders.push('done');
  });
  await page.goto('http://selftest.test/');
  return orders;
}

test('下单接口慢时等它返回再离开，并关掉支付窗口', async ({ page }) => {
  const orders = await open(page, { delay: 4_000 });
  expect(await submitDeposit(page)).toBe('');
  expect(orders).toEqual(['done']);
  expect(page.context().pages().filter((p) => p !== page)).toHaveLength(0);
});

test('注意事项 5 秒后才弹出也能确认并下单', async ({ page }) => {
  const orders = await open(page, { notice: true });
  await submitDeposit(page);
  expect(orders).toEqual(['done']);
});

test('下单失败时带回接口状态和页面提示', async ({ page }) => {
  await open(page, { status: 500 });
  expect(await submitDeposit(page)).toBe('下单接口返回 500，页面提示「渠道维护中」');
});

test('请求失败或一直没有请求时说明原因', async ({ page }) => {
  await open(page, { abort: true });
  expect(await submitDeposit(page)).toContain('下单请求失败');
  await page.setContent('<button>立即充值</button>');
  expect(await submitDeposit(page, 4_000)).toContain('4 秒内没等到下单接口返回');
});

test('没显示的充值标签能认出来，晚出现的不会漏', async ({ page }) => {
  await page.setContent('<p>虚拟币充值</p><p hidden>数字币充值</p><script>setTimeout(() => document.querySelector("[hidden]").hidden = false, 500)</script>');
  expect(await hasTab(page, '虚拟币充值')).toBe(true);
  expect(await hasTab(page, '数字币充值')).toBe(true);
  expect(await hasTab(page, '银行卡充值', 300)).toBe(false);
});
