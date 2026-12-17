import { expect, type Page } from '@playwright/test';

/** 核对安全中心「您有 N 项待优化」。不符时返回说明而不抛错，由调用方记失败并继续后面的段 */
export async function countMismatch(page: Page, cp: string, left: number, timeout = 15_000): Promise<string | undefined> {
  const body = page.locator('body'), want = `您有 ${left} 项待优化`;
  try {
    await expect(body).toContainText(want, { timeout });
  } catch {
    const text = (await body.innerText()).replace(/\s+/g, ' ');
    const seen = [text.match(/您有 ?\d+ ?项待优化/)?.[0], text.match(/(?<![\d(/])\d\/\d(?![\d)/])/)?.[0]].filter(Boolean).join('、');
    return `${cp}：预期「${want}」，实际「${seen || '未显示计数'}」`;
  }
}
