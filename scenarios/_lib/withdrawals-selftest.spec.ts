// 只使用本地 DOM，不读账号或访问环境。
import { test, expect, type Page } from '@playwright/test';
import { WITHDRAWALS, affordable, checkMethod, parseWithdrawOnly, prepareWithdrawal, visibleTab, withdrawalFor, withdrawalText } from '../存取款/withdrawals';

async function fixture(page: Page, modal = '', bound = true) {
  await page.setContent(`
    ${WITHDRAWALS.map((w) => '<button onclick="document.title=this.innerText;document.querySelector(&quot;#account&quot;).textContent=this.innerText.slice(0,-2)+&quot;地址 (1/5)&quot;">' + w.tabs[0] + '</button>').join('')}
    <div id="account" ${bound ? '' : 'hidden'}></div>
    ${bound ? '<input placeholder="请输入 200.00 ~ 50000" aria-label="请输入 200.00 ~ 50000">' : '<span>点击绑定虚拟币地址</span>'}
    <button id="apply" data-count="0">立即提现</button>
    <section hidden id="payment"><span>提现金额¥200.00</span><input></section>
    <div hidden role="dialog" id="notice">${modal}<button onclick="notice.hidden=true;payment.hidden=false">我知道了</button></div>
    <script>
      apply.onclick=()=>{apply.dataset.count++;(${modal ? 'notice' : 'payment'}).hidden=false};
    </script>`);
}

test('四种入口可单独定向，数字人民币按本场景约定映射到数字币标签', () => {
  expect(parseWithdrawOnly('虚拟币,数字人民币')).toEqual(WITHDRAWALS.slice(2));
  expect(parseWithdrawOnly('数字币提现')).toEqual([WITHDRAWALS[3]]);
  for (const raw of ['', '数字币,数字人民币', '虚拟币,未知', '虚拟币,']) expect(() => parseWithdrawOnly(raw)).toThrow();
  expect(parseWithdrawOnly(undefined)).toBeUndefined();
  expect(withdrawalFor('未知')).toBeUndefined();
});

test('余额或次数不够时能取几笔取几笔，互转需要时先保留银行卡', () => {
  const [bank, alipay, crypto] = WITHDRAWALS;
  expect(affordable([alipay, bank], 400, Infinity, false)).toEqual({ run: [alipay, bank], skipped: '' });
  expect(affordable([alipay, bank], 399, 5, true)).toMatchObject({ run: [bank], skipped: expect.stringMatching(/余额不足.*支付宝/) });
  expect(affordable([alipay, bank, crypto], 9999, 1, false)).toMatchObject({ run: [alipay], skipped: expect.stringMatching(/剩 1 次.*银行卡、虚拟币/) });
  expect(affordable([bank], 199, 5, true).run).toEqual([]);
  expect(affordable([bank], 9999, 0, true)).toMatchObject({ run: [], skipped: expect.stringContaining('剩 0 次') });
});

test('四种对账映射不以银行卡兜底', () => {
  const [bank, alipay, crypto, digital] = WITHDRAWALS;
  expect(checkMethod(bank, '银行汇款', true)).toBe('匹配');
  expect(checkMethod(alipay, '支付宝', true)).toBe('匹配');
  expect(checkMethod(crypto, '银行卡', false)).toBe('不符');
  expect(checkMethod(digital, '银行汇款', true)).toBe('不符');
  expect(checkMethod(crypto, '数字币', false)).toBe('不符');
  expect(checkMethod(undefined, '银行汇款', true)).toBe('待确认');
  expect(checkMethod(crypto, '虚拟币', false)).toBe('匹配');
  expect(checkMethod(crypto, '虚拟币转账', true)).toBe('匹配');
  expect(checkMethod(digital, '数字币', false)).toBe('匹配');
  expect(checkMethod(digital, '数字币', true)).toBe('匹配');
  expect(checkMethod(digital, '未确认的方式', true)).toBe('不符');
  expect(withdrawalText('收款地址 abcdefghijklmnopqrstuvwxyz')).not.toContain('abcdefghijkl');
});

for (const method of WITHDRAWALS) {
  test(`${method.name}预演填 200，不提交`, async ({ page }) => {
    await fixture(page);
    expect((await prepareWithdrawal(page, method, true)).preview).toBe(true);
    expect(await page.title()).toBe(method.tabs[0]);
    await expect(page.getByRole('textbox')).toHaveValue('200');
    await expect(page.locator('#apply')).toHaveAttribute('data-count', '0');
  });
}

test('虚拟币缺地址和隐藏标签不提交', async ({ page }) => {
  await fixture(page, '', false);
  const crypto = WITHDRAWALS[2];
  expect((await prepareWithdrawal(page, crypto, false)).blocked).toContain('未绑定');
  await expect(page.locator('#apply')).toHaveAttribute('data-count', '0');
  await page.getByText('虚拟币提现').evaluate((element) => (element as HTMLElement).hidden = true);
  expect(await visibleTab(page, crypto)).toBeUndefined();
});

for (const method of WITHDRAWALS.slice(2)) {
  test(`${method.name}只打开一次支付确认，虚拟币先关闭提示`, async ({ page }) => {
    await fixture(page, method.name === '虚拟币' ? '请核对本次提现信息' : '');
    expect((await prepareWithdrawal(page, method, false)).pay).toBeDefined();
    await expect(page.locator('#payment')).toBeVisible();
    await expect(page.locator('#apply')).toHaveAttribute('data-count', '1');
    await expect(page.locator('#payment input')).toHaveValue('');
  });
}

test('提现限制只记录，停止该笔', async ({ page }) => {
  await fixture(page, '余额不足');
  expect((await prepareWithdrawal(page, WITHDRAWALS[2], false)).blocked).toContain('余额不足');
  await expect(page.locator('#payment')).toBeHidden();
  await expect(page.locator('#apply')).toHaveAttribute('data-count', '1');
});

test('目标标签点击未生效，保留银行卡区域时不得请求虚拟币提现', async ({ page }) => {
  await fixture(page);
  await page.getByText('虚拟币提现').evaluate((el) => el.removeAttribute('onclick'));
  await page.locator('#account').evaluate((el) => el.textContent = '提现银行卡 (1/5)');
  const result = await prepareWithdrawal(page, WITHDRAWALS[2], false);
  expect(result.blocked).toContain('未确认已切换');
  await expect(page.locator('#apply')).toHaveAttribute('data-count', '0');
});

test('数字币地址加载延迟，必须等到正确收款区域再填金额', async ({ page }) => {
  await fixture(page);
  await page.locator('#account').evaluate((el) => el.textContent = '提现银行卡 (1/5)');
  await page.getByText('数字币提现').evaluate((el) => {
    (el as HTMLElement).onclick = () => setTimeout(() => {
      document.querySelector('#account')!.textContent = '数字币地址（1/5）';
    }, 400);
  });
  expect((await prepareWithdrawal(page, WITHDRAWALS[3], true)).preview).toBe(true);
  await expect(page.locator('#account')).toHaveText('数字币地址（1/5）');
  await expect(page.locator('#apply')).toHaveAttribute('data-count', '0');
});

test('银行卡收款区域标题为「提现银行」时也能识别，0 张卡时拦住', async ({ page }) => {
  const html = (n: number) => `<button>银行卡提现</button><p>提现银行 (${n}/10)</p><p>工商银行 (1234)</p><input aria-label="请输入 200.00 ~ 49999.00"><button>立即提现</button>`;
  await page.setContent(html(1));
  expect(await prepareWithdrawal(page, WITHDRAWALS[0], true)).toEqual({ preview: true });
  await page.setContent(html(0));
  expect((await prepareWithdrawal(page, WITHDRAWALS[0], true)).blocked).toContain('未绑定');
});

const setLimit = (page: Page, text: string) => page.getByRole('textbox').evaluate((el, t) => { el.setAttribute('aria-label', t); el.setAttribute('placeholder', t); }, text);

test('限额含 200 就能填，不含时写明限额，不提交', async ({ page }) => {
  await fixture(page);
  await setLimit(page, '请输入 100.00 ~ 199,999.00');
  expect((await prepareWithdrawal(page, WITHDRAWALS[2], true)).preview).toBe(true);
  await setLimit(page, '请输入 20.00 ~ 21.00');
  expect(await prepareWithdrawal(page, WITHDRAWALS[3], false)).toEqual({ blocked: '限额 20.00 ~ 21.00，不含 200' });
  await expect(page.locator('#apply')).toHaveAttribute('data-count', '0');
});

for (const live of [false, true]) {
  test(`银行卡风险提示${live ? '在生产不继续' : '等倒计时结束后只点一次'}`, async ({ page }) => {
    await fixture(page);
    await page.locator('#account').evaluate((el) => {
      const risk = document.createElement('div');
      risk.innerHTML = '<p>风险提示</p><button>选择其他银行卡(0)</button><button id="go" data-count="0" data-early="0"><span>继续出款</span> <i>(2s)</i></button>';
      (document.querySelector('#apply') as HTMLElement).onclick = () => {
        el.after(risk);
        const go = document.querySelector('#go') as HTMLElement;
        go.onclick = () => {
          if (go.querySelector('i')) return void (go.dataset.early = '1');
          go.dataset.count = String(Number(go.dataset.count) + 1);
          risk.hidden = true;
          (document.querySelector('#payment') as HTMLElement).hidden = false;
        };
        setTimeout(() => go.querySelector('i')!.remove(), 1500);
      };
    });
    const old = process.env.TESTENV_PRODUCTION;
    process.env.TESTENV_PRODUCTION = String(live);
    try {
      const result = await prepareWithdrawal(page, WITHDRAWALS[0], false);
      if (live) expect(result.blocked).toContain('生产不继续');
      else expect(result.pay).toBeDefined();
    } finally {
      if (old === undefined) delete process.env.TESTENV_PRODUCTION; else process.env.TESTENV_PRODUCTION = old;
    }
    await expect(page.locator('#go')).toHaveAttribute('data-early', '0');
    await expect(page.locator('#go')).toHaveAttribute('data-count', live ? '0' : '1');
  });
}
