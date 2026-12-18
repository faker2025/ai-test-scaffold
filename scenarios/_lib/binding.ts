// 注册场景的绑定辅助：点「添加」、从后台列表里认出验证码。
import type { Locator } from '@playwright/test';

/**
 * 点「添加」。提示超出绑定数量时等 5 秒重点，最多点 3 次，返回提示出现的次数。
 * 2026-12-18 SIT：一条都没绑却偶发该提示，疑似可绑数量还没加载完；一直提示时由后续步骤报错。
 */
export async function clickAdd(button: Locator, limited: () => Promise<boolean>, waitMs = 5_000): Promise<number> {
  const page = button.page();
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await button.click();
  let hits = 0;
  while (await limited()) {
    if (++hits >= 3) break;
    await page.waitForTimeout(waitMs);
    await button.click();
  }
  return hits;
}

const toTime = (s: string) => new Date(s.replace(' ', 'T') + '+08:00').getTime();

/** 认验证码：取「时间」不早于 since（留 60 秒时钟误差）的第 1 行。认不出时 why 只含行数，不含列表内容 */
export function pickCode(kind: 'email' | 'sms', headers: string[], rows: string[][], key: string, since: number): { code?: string; why: string } {
  const marker = kind === 'email' ? '内容' : '验证码';
  const iTime = headers.indexOf('时间'), iVal = headers.indexOf(marker);
  if (!headers.length) return { why: `没找到含「${marker}」的表头` };
  // 邮件只靠后台筛选框按邮箱过滤，不再核对行内邮箱（列表可能脱敏）
  const mine = rows.filter((c) => c.length === headers.length && (kind === 'email' || c.join(' ').includes(key)));
  if (!mine.length) return { why: `按${kind === 'email' ? '邮箱' : '手机号'}筛选后没有记录（表头 ${headers.length} 列，读到 ${rows.length} 行）` };
  const timed = mine.map((c) => ({ c, time: (iTime >= 0 ? c[iTime] : c.join(' ')).match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/)?.[0] }));
  const recent = timed.filter((r) => r.time && toTime(r.time) >= since - 60_000);
  if (!recent.length) return { why: `有 ${mine.length} 条记录，但没有一条是本次发送之后的（能认出时间的 ${timed.filter((r) => r.time).length} 条）` };
  for (const { c } of recent) {
    const raw = iVal >= 0 ? c[iVal] : c.join(' ');
    // 两种写法：「您的验证码是:1234,…」（2026-12-09）、「您的验证码为 1234，31 分钟内有效。」（SIT 2026-12-18）
    const code = kind === 'email' ? raw.match(/验证码[是为]\s*[:：]?\s*(\d{4,6})(?!\d)/)?.[1] : raw.match(/^\d{4,6}$/)?.[0];
    if (code) return { code, why: '' };
  }
  return { why: `有 ${recent.length} 条本次记录，但内容里没认出验证码` };
}

const states: [string, RegExp][] = [
  ['S3', /支付密码\s*(尚未绑定|已完成)/], ['S4', /微软安全令牌\s*(尚未绑定|已完成)/], ['S9', /安全邮箱\s*(尚未绑定|已完成)/],
  ['S5', /银行卡\s*\((\d+)\/\d+\)/], ['S6', /虚拟币\s*\((\d+)\/\d+\)/], ['S7', /数字货币\s*\((\d+)\/\d+\)/], ['S8', /支付宝\s*\((\d+)\/\d+\)/],
];

/** 从安全中心的文字认出各段是否已绑定。有一项认不出就报错，不当成未绑定 */
export function boundStates(text: string): Record<string, boolean> {
  return Object.fromEntries(states.map(([id, re]) => {
    const v = text.match(re)?.[1];
    if (v === undefined) throw Error(`安全中心没认出 ${id} 的绑定状态，未提交任何绑定`);
    return [id, v !== '尚未绑定' && v !== '0'];
  }));
}

/** 个人资料页「姓名」是否已填。还没加载出来时返回 undefined */
export function nameBound(text: string): boolean | undefined {
  const v = text.match(/姓名\s*(\S+)/)?.[1];
  return v?.startsWith('完善信息') ? false : v?.includes('*') ? true : undefined;
}
