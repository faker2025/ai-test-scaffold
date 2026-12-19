import type { Page } from '@playwright/test';

/**
 * 记下会员接口当前的失败原因。接口失败时页面照样显示「暂无数据」、空余额、没有取款入口，
 * 和真的没有数据分不出来（2026-12-19 SIT 用 403、429、断网模拟过）。同一接口之后成功就清除。
 */
export function watchApi(page: Page): (part?: RegExp) => string {
  const errors = new Map<string, string>();
  const note = (url: string, reason: string) => {
    const path = new URL(url).pathname;
    if (!/^\/api\/(history|member|game)\//.test(path)) return;
    if (!reason) return void errors.delete(path);
    if (errors.get(path) !== reason) console.log(`[接口] ${path} ${reason}`);
    errors.set(path, reason);
  };
  page.on('response', (r) => note(r.url(), r.status() >= 400 ? `返回 ${r.status()}` : ''));
  page.on('requestfailed', (r) => {
    const reason = r.failure()?.errorText ?? '';
    if (reason !== 'net::ERR_ABORTED') note(r.url(), `请求失败 ${reason}`); // 换页时浏览器会取消没完成的请求，不算失败
  });
  return (part = /./) => [...errors].filter(([path]) => part.test(path)).map((e) => e.join(' ')).join('、');
}
