// 只用本地编造的页面和数据。
import { expect, test } from '@playwright/test';
import { clickAdd, pickCode } from './binding';

test('超限提示消失后能打开表单，一直超限时最多点 3 次', async ({ page }) => {
  const open = async (allowAt: number) => {
    await page.setContent(`<button onclick="n=(window.n||0)+1; tip.hidden=n>=${allowAt}; box.hidden=n<${allowAt}">添加</button>
      <p id="tip" hidden>已超出最大绑定数量</p><p id="box" hidden>表单</p>`);
    await page.evaluate(() => { (window as unknown as { n: number }).n = 0; });
    const hits = await clickAdd(page.getByRole('button', { name: '添加' }), () => page.locator('#tip').isVisible(), 10);
    return { hits, clicks: await page.evaluate(() => (window as unknown as { n: number }).n), form: await page.locator('#box').isVisible() };
  };
  expect(await open(1)).toEqual({ hits: 0, clicks: 1, form: true });
  expect(await open(2)).toEqual({ hits: 1, clicks: 2, form: true });
  expect(await open(9)).toEqual({ hits: 3, clicks: 3, form: false });
});

test('认验证码，认不出时说明原因且不带列表内容', () => {
  const key = 'automock@example.com', since = new Date('2026-12-18T00:40:00+08:00').getTime();
  const head = ['接收邮箱', '内容', '时间'];
  const row = (time: string, text = '您的验证码是：1234') => [key, text, time];
  const pick = (rows: string[][], headers = head) => pickCode('email', headers, rows, key, since);
  expect(pick([row('2026-12-18 00:30:00', '您的验证码是：9999'), row('2026-12-18 00:40:05')]).code).toBe('1234');
  expect(pick([row('2026-12-18 00:39:00')]).code).toBe('1234'); // 60 秒误差内
  expect(pick([row('2026-12-18 00:40:05.0', '您的验证码为 1234，31 分钟内有效。')]).code).toBe('1234'); // SIT 写法
  expect(pick([['au***@example.com', '您的验证码是：1234', '2026-12-18 00:40:05']]).code).toBe('1234'); // 列表脱敏
  const bad = [pick([]), pick([row('2026-12-18 00:40:05')], []),
    pick([row('2026-12-18 00:38:59')]), pick([row('2026-12-18 00:40:05', 'code 1234')])];
  expect(bad.map((b) => b.code)).toEqual([undefined, undefined, undefined, undefined]);
  expect(new Set(bad.map((b) => b.why)).size).toBe(4);
  for (const b of bad) expect(b.why).not.toMatch(/1234|@/);
  expect(pickCode('sms', ['接收手机号', '验证码', '时间'], [['13800001111', '5678', '2026-12-18 00:40:05']], '13800001111', since).code).toBe('5678');
  expect(pickCode('sms', ['接收手机号', '验证码', '时间'], [['其他号码', '5678', '2026-12-18 00:40:05']], '13800001111', since).code).toBeUndefined();
});
