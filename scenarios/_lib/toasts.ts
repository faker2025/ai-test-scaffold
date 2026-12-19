import type { Page } from '@playwright/test';

/** 记录页面上新出现的短文字（toast 几秒就消失，事后查这个列表） */
export async function installToastRecorder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __toasts: string[] };
    w.__toasts = [];
    const start = () =>
      new MutationObserver((ms) =>
        ms.forEach((m) =>
          m.addedNodes.forEach((n) => {
            const t = ((n as HTMLElement).innerText ?? n.textContent ?? '').trim();
            if (t && t.length < 80) w.__toasts.push(t);
          }),
        ),
      ).observe(document.documentElement, { childList: true, subtree: true });
    if (document.documentElement) start();
    else document.addEventListener('DOMContentLoaded', start);
  });
}

export async function clearToasts(page: Page): Promise<void> {
  await page.evaluate(() => ((window as unknown as { __toasts: string[] }).__toasts = [])).catch(() => {});
}

export async function readToasts(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __toasts?: string[] }).__toasts ?? []).catch(() => []);
}
