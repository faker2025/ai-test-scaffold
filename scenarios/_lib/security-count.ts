import type { Page } from '@playwright/test';

/** 核对安全中心「您有 N 项待优化」是否等于页面上「尚未绑定」的项数（各环境安全工具数量不同）。不符时返回说明而不抛错 */
export async function countMismatch(page: Page, cp: string, timeout = 15_000): Promise<string | undefined> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const text = await page.locator('body').innerText();
    const left = text.match(/尚未绑定/g)?.length ?? 0;
    const shown = text.match(/您有\s*(\d+)\s*项待优化/)?.[1];
    // 全部绑定后页面不再显示待优化（待确认 #19），改为「N 项安全保障中」
    if (shown === undefined ? left === 0 && /项安全保障中/.test(text) : Number(shown) === left) return;
    if (Date.now() >= deadline) return `${cp}：页面有 ${left} 项「尚未绑定」，但显示「${shown === undefined ? '无待优化计数' : `您有 ${shown} 项待优化`}」`;
    await page.waitForTimeout(200);
  }
}
