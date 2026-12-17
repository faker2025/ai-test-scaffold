import { expect, test } from '@playwright/test';
import { countMismatch } from './security-count';

test('待优化数量与页面未绑定项数一致才通过，不限工具总数', async ({ page }) => {
  const check = async (html: string) => {
    await page.setContent(html);
    return countMismatch(page, 'CP3-2', 300);
  };
  const four = '<p>微软安全令牌尚未绑定</p><p>安全邮箱<span>尚未绑定</span></p><p>银行卡(0/5) 去绑定</p>';
  expect(await check(`<p>您有 <b>2</b> 项待优化</p><p>2/4</p>${four}`)).toBeUndefined();
  expect(await check(`<p>您有 3 项待优化</p>${four}<p>安全手机号尚未绑定</p>`)).toBeUndefined();
  expect(await check('<p>4 项安全保障中</p><p>4/4</p>')).toBeUndefined();
  expect(await check('<p>您有 0 项待优化</p>')).toBeUndefined();
  expect(await check(`<p>您有 3 项待优化</p>${four}`)).toBe('CP3-2：页面有 2 项「尚未绑定」，但显示「您有 3 项待优化」');
  expect(await check(four)).toContain('无待优化计数');
  expect(await check('<p>加载中</p>')).toContain('无待优化计数');
});
