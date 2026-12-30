// 自测：提交充值。不访问测试环境，页面行为按 2026-12-19 SIT 实测模拟：先弹空白窗口，再发下单请求。
import { expect, type Page } from '@playwright/test';
import { test } from './browser';
import { chooseAmount, findTab, parseDepositOnly, readNewChannels, submitDeposit } from '../存取款/deposits';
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
  expect(await findTab(page, ['虚拟币充值'])).toBe('虚拟币充值');
  expect(await findTab(page, ['银行卡充值', '数字币充值'])).toBe('数字币充值');
  expect(await findTab(page, ['银行卡充值', '人民币充值'], 300)).toBe('');
});

// 结构照 SIT 前端代码（2026-12-30）：选中渠道后限额写进金额框，提交先弹「充值前请确认」，再发 /v3/pay/deposit/save
test('新版充值页：读限额、填金额、确认后只下一次单', async ({ page }) => {
  const orders: string[] = [];
  await installToastRecorder(page);
  await page.route('http://selftest.test/**', (r) => {
    const { pathname } = new URL(r.request().url());
    if (pathname !== '/') { orders.push(pathname); return r.fulfill({ body: '{}' }); }
    return r.fulfill({ contentType: 'text/html; charset=utf-8', body: `
      <div><span>充值方式</span><button>网址</button></div>
      <div class="swiper"><div class="swiper-wrapper">
        <div class="swiper-slide"><button data-l="100.00~5,000.00"><div><span>KDPAY</span><em>加送1%</em></div></button><button data-l="200.00~500.00"><div><span>CBPAY</span></div></button></div>
        <div class="swiper-slide"><button data-l="1.00~9.00"><div><span>锁定渠道</span></div><div><span>锁定中</span></div></button><button data-l="50.00~100.00"><div><span>ToPay</span></div></button></div>
      </div></div>
      <button>￥100</button><input id=amount placeholder="单笔限额 100.00~5,000.00"><button id=go disabled>立即充值</button><div id=box></div>
      <script>
        document.querySelectorAll('[data-l]').forEach((b) => b.onclick = () => { if (b.textContent.includes('锁定中')) document.title = '误点'; amount.placeholder = '单笔限额 ' + b.dataset.l; });
        amount.oninput = () => { go.disabled = !amount.value; };
        go.onclick = () => setTimeout(() => {
          box.innerHTML = '<button>返回修改</button><button id=ok>我已知晓，继续充值</button>';
          ok.onclick = () => { box.innerHTML = ''; window.open('about:blank'); fetch('/v3/pay/deposit/save', { method: 'POST' }); };
        }, 500);
      </script>` });
  });
  await page.goto('http://selftest.test/');
  expect(await readNewChannels(page)).toEqual([
    { name: 'KDPAY', min: 100, max: 5000, pageIndex: 0 },
    { name: 'CBPAY', min: 200, max: 500, pageIndex: 0 },
    { name: 'ToPay', min: 50, max: 100, pageIndex: 1 },
  ]);
  expect(await page.title()).toBe('');
  await chooseAmount(page, 100);
  await expect(page.locator('#amount')).toHaveValue('100');
  expect(orders).toEqual([]);
  expect(await submitDeposit(page, 10_000)).toBe('');
  expect(orders).toEqual(['/v3/pay/deposit/save']);
  expect(page.context().pages()).toHaveLength(1);
});

test('旧版充值页仍点快捷金额', async ({ page }) => {
  await page.setContent('<div onclick="document.title=1">¥ 100</div><div>¥ 1000</div>');
  await chooseAmount(page, 100);
  expect(await page.title()).toBe('1');
});

test('只存款写错或与其他单项混用时停下，不当成完整流程', () => {
  expect(parseDepositOnly({})).toBe(false);
  expect(parseDepositOnly({ SCENARIO_DEPOSIT_ONLY: '1', SCENARIO_DRY_RUN: '1' })).toBe(true);
  for (const bad of ['', '0', 'true']) expect(() => parseDepositOnly({ SCENARIO_DEPOSIT_ONLY: bad })).toThrow('只接受 1');
  for (const mix of [{ SCENARIO_WITHDRAW_ONLY: '银行卡' }, { SCENARIO_TRANSFER_ONLY: '1' }, { SCENARIO_ORDERS: 'D:1' }, { SCENARIO_VERIFY_ONLY: '1,0' }]) {
    expect(() => parseDepositOnly({ SCENARIO_DEPOSIT_ONLY: '1', ...mix })).toThrow('混用');
  }
});
