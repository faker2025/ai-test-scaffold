// 存取款场景 S0 / S2 / S4。入口来自录制 02、07、08；不根据充值渠道推断提现方式。
import { expect, type Page } from '@playwright/test';
import { production } from '../_lib/testenv';

export const WITHDRAW_AMOUNT = 200;
export const WITHDRAWALS = [
  { name: '银行卡', tabs: ['银行卡提现'], admin: '银行汇款' },
  { name: '支付宝', tabs: ['支付宝提现'], admin: '支付宝' },
  { name: '虚拟币', tabs: ['虚拟币提现'], admin: '虚拟币转账' },
  { name: '数字币', tabs: ['数字币提现'], admin: '数字币' },
] as const;
export type Withdrawal = typeof WITHDRAWALS[number];

export function withdrawalFor(value: string): Withdrawal | undefined {
  const text = value.trim().replace(/^数字人民币(提现)?$/, '数字币');
  return WITHDRAWALS.find((w) => w.name === text || w.tabs.some((tab) => tab === text));
}

/** 只跑指定提现。拒绝拼写错误和重复方式，避免意外改跑全流程或申请两次。 */
export function parseWithdrawOnly(raw: string | undefined): Withdrawal[] | undefined {
  if (raw === undefined) return undefined;
  const methods = raw.split(/[,，]/).map((part) => {
    const method = withdrawalFor(part);
    if (!method) throw new Error('SCENARIO_WITHDRAW_ONLY 只接受银行卡、支付宝、虚拟币、数字币（数字人民币）');
    return method;
  });
  if (new Set(methods).size !== methods.length) throw new Error('SCENARIO_WITHDRAW_ONLY 提现方式重复');
  return methods;
}

/** 余额或今日次数不够全部取款时，能取几笔取几笔。bank 为真时保留银行卡（互转需要它） */
export function affordable(methods: Withdrawal[], center: number, left: number, bank: boolean): { run: Withdrawal[]; skipped: string } {
  const n = Math.max(0, Math.min(methods.length, Math.floor(center / WITHDRAW_AMOUNT), left));
  const order = bank ? [...methods].sort((a, b) => Number(b.name === '银行卡') - Number(a.name === '银行卡')) : methods;
  const why = left < methods.length && left * WITHDRAW_AMOUNT <= center ? `今日可提现次数不足（剩 ${left} 次）` : '余额不足，请在后台给付款会员补余额';
  return { run: order.slice(0, n), skipped: n < methods.length ? `${why}，没有执行：${order.slice(n).map((m) => m.name).join('、')}` : '' };
}

export async function visibleTab(page: Page, method: Withdrawal) {
  for (const name of method.tabs) {
    const tab = page.getByText(name, { exact: true }).filter({ visible: true });
    if (await tab.count() === 1) return { name, tab };
  }
}

/** 依据 2026-12-14 UAT 查单结果核对。已有订单缺方式时保留待确认，不推断为银行卡。 */
export function checkMethod(method: Withdrawal | undefined, actual: string, admin: boolean): '匹配' | '不符' | '待确认' {
  if (!method) return '待确认';
  return actual.trim() === (admin ? method.admin : method.name) ? '匹配' : '不符';
}

// 只保留短文案，避免把收款地址、账号、金额串等带入共享执行记录。
export function withdrawalText(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/[a-zA-Z0-9@._:+-]{12,}|\d{5,}/g, '…').trim().slice(0, 80) || '未读到';
}

/** 成功返回准备状态；受限时仅返回原因。调用者只在确认金额的支付框内填一次支付密码。 */
export async function prepareWithdrawal(page: Page, method: Withdrawal, dryRun: boolean) {
  const target = await visibleTab(page, method);
  if (!target) return { blocked: '未找到唯一可见的提现入口' };
  await target.tab.click();

  // 银行卡的标题是「提现银行 (1/10)」，没有「卡」字（SIT 2026-12-18）
  const account = { 银行卡: '银行卡|银行', 数字币: '数字币|数字人民币' }[method.name as string] ?? method.name;
  // 切换标签后金额框会沿用上一种方式。必须等目标收款区可见，不能只等共用按钮。
  const title = new RegExp(`^(?:提现)?(?:${account})(?:地址|账户|钱包)?\\s*[（(]\\s*(\\d+)\\s*/\\s*\\d+\\s*[）)]`);
  const accountArea = page.getByText(title).filter({ visible: true });
  const bind = page.getByText(new RegExp(`点击绑定(?:${account})`)).filter({ visible: true });
  const ready = await accountArea.or(bind).first().waitFor({ state: 'visible', timeout: 8_000 }).then(() => true, () => false);
  if (!ready) return { blocked: '未确认已切换至目标收款区域' };
  if (await bind.count()) return { blocked: '收款账户或地址未绑定' };
  if (await accountArea.count() !== 1) return { blocked: '收款区域不唯一' };
  const count = (await accountArea.innerText()).trim().match(title);
  if (!count || !Number(count[1])) return { blocked: '收款账户或地址未绑定' };

  // 各环境、各方式的限额不同（SIT 2026-12-30：虚拟币 100 起，数字币 20 ~ 21）。切换标签后限额可能晚一点更新，不含 200 时多等一会儿
  const amount = page.getByRole('textbox', { name: /^请输入\s*[\d,.]+\s*~/ });
  let limit = '';
  const fits = async () => {
    limit = await amount.evaluate((e) => e.getAttribute('aria-label') || e.getAttribute('placeholder') || '', undefined, { timeout: 5_000 }).catch(() => '');
    const [min, max] = (limit.match(/[\d,.]+/g) ?? []).map((n) => Number(n.replace(/,/g, '')));
    return min <= WITHDRAW_AMOUNT && WITHDRAW_AMOUNT <= max;
  };
  if (!(await expect.poll(fits, { timeout: 15_000 }).toBe(true).then(() => true, () => false))) {
    return { blocked: limit ? `限额 ${limit.replace(/^请输入\s*/, '')}，不含 ${WITHDRAW_AMOUNT}` : '没有读到提现限额' };
  }
  await amount.fill(String(WITHDRAW_AMOUNT));
  const submit = page.getByRole('button', { name: '立即提现', exact: true });
  if (!(await submit.isEnabled())) return { blocked: '立即提现不可用，请核对绑定、限额及账户条件' };
  if (!(await accountArea.isVisible())) return { blocked: '目标收款区域已变化' };
  if (dryRun) return { preview: true };

  await submit.click();
  const pay = page.locator('section').filter({ hasText: /提现金额\s*¥\s*200\.00(?!\d)/ }).filter({ visible: true });
  const notice = page.getByRole('button', { name: '我知道了', exact: true });
  const risk = page.getByText(/^继续出款/).filter({ visible: true });
  await pay.or(notice).or(risk).first().waitFor({ state: 'visible' });
  if (await risk.count()) {
    // 银行卡「风险提示」：倒计时约 60 秒，结束后才能点「继续出款」（SIT 2026-12-30）
    if (production()) return { blocked: '出现银行卡风险提示，生产不继续出款' };
    const counting = page.getByText(/[（(]\s*\d+\s*s\s*[）)]/i).filter({ visible: true });
    if (!(await expect(counting).toHaveCount(0, { timeout: 90_000 }).then(() => true, () => false))) return { blocked: '风险提示倒计时没有结束，未继续出款' };
    await risk.last().click();
    await pay.or(notice).first().waitFor({ state: 'visible' });
  }
  if (await notice.isVisible()) {
    const dialog = page.locator('.global-overlay, [role="dialog"], [aria-modal="true"]').filter({ has: notice }).last();
    const text = await dialog.innerText({ timeout: 1_000 }).catch(() => '');
    const reason = withdrawalText(text.replace('我知道了', ''));
    if (method.name !== '虚拟币' || !text || /不能|不足|限制|不满足|维护|失败|禁止|请先|未绑定|无法|不可提现|次数已用完/.test(text)) {
      return { blocked: `提现受限，未输入支付密码（${reason}）` };
    }
    // 录制 08 只确认此提示一次。只等同一笔的支付框，不再点“立即提现”。
    if (await dialog.locator('input:visible,textarea:visible,select:visible').count()) {
      return { blocked: '提示中含其他输入要求，未输入支付密码' };
    }
    await dialog.getByRole('button', { name: '我知道了', exact: true }).click();
    const ready = await pay.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false);
    if (!ready) return { blocked: `关闭提示后未进入支付确认（${reason}）` };
  }
  await expect(pay).toHaveCount(1);
  return { pay };
}
