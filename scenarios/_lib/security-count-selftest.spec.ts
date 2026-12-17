import { expect, test } from '@playwright/test';
import { countMismatch } from './security-count';

test('安全中心计数不符时返回预期和实际，相符时不报', async ({ page }) => {
  await page.setContent('<p>您有 <b>2</b> 项待优化</p><p>2/4</p><p>银行卡(0/5) 去绑定</p>');
  expect(await countMismatch(page, 'CP3-2', 2, 300)).toBeUndefined();
  expect(await countMismatch(page, 'CP3-2', 3, 300)).toBe('CP3-2：预期「您有 3 项待优化」，实际「您有 2 项待优化、2/4」');
  await page.setContent('<p>4 项安全保障中</p><p>虚拟币(1/5)</p>');
  expect(await countMismatch(page, 'CP9-3', 1, 300)).toContain('未显示计数');
});
