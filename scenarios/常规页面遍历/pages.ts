// 常规页面遍历的页面清单和单页检查。只打开网址，不点页面上的业务按钮。
import type { Page, Request, Response } from '@playwright/test';
import { dismissPopups } from '../_lib/popups';
import { production } from '../_lib/testenv';
import { readToasts } from '../_lib/toasts';

export type Item = { id: string; name: string; path: string };
type Status = 'PASS' | 'FAIL' | '未确认' | 'BLOCKED';
/** text 是这一页自己的结论；tips 是页面上的报错文字，notes 是失败的接口和脚本报错 */
export type Visit = { status: Status; text: string; login?: boolean; tips: string[]; notes: string[] };

/** 来自 SIT 会员端 H5 前端路由表（2026-12-31）。没有收录的页面和原因见 scenario.md「没有覆盖的页面」 */
const PAGES: [name: string, path: string][] = [
  ['首页', '/'],
  ['发现-热门', '/promotion/hotEventApp'],
  ['发现-赞助', '/promotion/sponsor'],
  ['发现-优惠', '/promotion/discount'],
  ['发现-社群', '/promotion/momentsPublic'],
  ['发现-官方社群', '/promotion/momentsOfficial'],
  ['发现-挑战', '/promotion/challenger'],
  ['发现-转会', '/promotion/transferImpact'],
  ['娱乐首页', '/entertainment/home'],
  ['游戏厂商', '/vendors'],
  ['体育', '/sports'],
  ['体育注单', '/bet_history_h5'],
  ['投注记录', '/all_betting_record'],
  ['素材库', '/material_library'],
  ['VIP 中心', '/vip_center'],
  ['VIP 详情', '/vip_center/detail'],
  ['我的', '/mine/mine_h5'],
  ['个人资料', '/mine/profile'],
  ['安全中心', '/mine/security'],
  ['福利中心', '/mine/welfare_center'],
  ['充值', '/mine/deposit'],
  ['提现', '/mine/withdrawal'],
  ['转账', '/mine/transfer'],
  ['会员互转', '/mine/memberTransfer'],
  ['场馆余额', '/mine/gameBalance'],
  ['交易记录-充值', '/mine/transaction_record?type=deposit'],
  ['交易记录-提现', '/mine/transaction_record?type=withdraw'],
  ['交易记录-会员互转', '/mine/transaction_record?type=memberTransferWithdraw'],
  ['实时返水', '/mine/realtime_rebate'],
  ['返水记录', '/mine/realtime_rebate_record'],
  ['联盟推广', '/mine/partnership'],
  ['呼朋唤友', '/mine/invite_friends'],
  ['呼朋唤友-邀请', '/mine/invite_friends/invite'],
  ['呼朋唤友-奖金报表', '/mine/invite_friends/bonus_report'],
  ['呼朋唤友-邀请报表', '/mine/invite_friends/invitation_report'],
  ['呼朋唤友-返利报表', '/mine/invite_friends/rebate_report'],
  ['呼朋唤友-历史报表', '/mine/invite_friends/history_report'],
  ['系统设置', '/mine/system_settings'],
  ['帮助中心', '/help_center'],
  ['帮助中心搜索', '/help_center/search'],
  ['虚拟币教程', '/VituralCoins'],
  ['条款与条件', '/terms&conditions'],
  ['负责任博彩', '/responsible-gaming'],
  ['隐私政策', '/privacy-policy'],
  ['反洗钱政策', '/aml-policy'],
  ['投诉政策', '/complaints-policy'],
  ['在线投诉', '/complaints'],
  ['加密货币风险', '/crypto'],
];
export const ITEMS: Item[] = PAGES.map(([name, path], i) => ({ id: `P${String(i + 1).padStart(2, '0')}`, name, path }));

const ERROR_TIP = /网络异常|系统繁忙|请求失败|加载失败|读取失败|服务器(?:异常|错误|开小差)|接口异常|page not found/i;
/** 测试环境的 404 是没有接入或没有开放，记阻塞；生产都已开放，404 算失败 */
const on404 = (): Status => production() ? 'FAIL' : 'BLOCKED';
const MIN_TEXT = 6; // 去掉底部导航后不到这么多字，又没有大图、内嵌页，算白屏。4 个字的标题加骨架屏不算有内容
const route = (url: string) => new URL(url).pathname.replace(/^\/[a-z]{2}(?:-[a-z]{2})?(?=\/|$)/i, '').replace(/\/+$/, '') || '/';
const uniq = (list: string[]) => [...new Set(list)];

export const DISCOUNTS = '/promotion/discount';
const DETAIL = '/discountDetail/';
/** 点开优惠列表的第一个优惠，返回详情页路径。编号会随上下架变化，所以不写死。不点「立即申请」 */
export async function firstDiscount(page: Page, base: string, wait = 30_000): Promise<string> {
  await page.goto(`${new URL(base).origin}/zh${DISCOUNTS}`, { waitUntil: 'domcontentloaded' });
  const card = page.getByText(/^截止时间/).filter({ visible: true }).first();
  await card.waitFor({ timeout: wait });
  await dismissPopups(page);
  await card.click({ timeout: wait });
  await page.waitForURL(url => route(url.href).startsWith(DETAIL), { timeout: wait });
  return route(page.url());
}

/** 打开一页并检查。没通过时重新打开一次，第二次正常也写明第一次的问题 */
export async function visit(page: Page, base: string, item: Item, wait = 45_000, quiet = 2_000): Promise<Visit> {
  const first = await check(page, base, item, wait, quiet);
  if (first.status === 'PASS' || first.login) return first;
  const again = await check(page, base, item, wait, quiet);
  return again.status === 'PASS' ? { ...again, text: `${again.text}，但第一次打开不正常：${first.text}` } : again;
}

async function check(page: Page, base: string, item: Item, wait: number, quiet: number): Promise<Visit> {
  const site = new URL(base);
  const pending = new Set<Request>();
  const failed: string[] = [];
  let last = Date.now();
  const mine = (r: Request) => { const u = new URL(r.url()); return u.host === site.host && u.pathname.startsWith('/api/'); };
  const label = (r: Request) => `${r.method()} ${new URL(r.url()).pathname.replace(/\d{4,}/g, '…')}`;
  const onRequest = (r: Request) => { if (mine(r)) { pending.add(r); last = Date.now(); } };
  const onDone = (r: Request) => { if (pending.delete(r)) last = Date.now(); };
  const onResponse = (r: Response) => { if (pending.has(r.request()) && r.status() >= 400) failed.push(`接口 ${label(r.request())} 返回 ${r.status()}`); };
  const onFailed = (r: Request) => {
    const reason = r.failure()?.errorText ?? '';
    if (pending.has(r) && reason !== 'net::ERR_ABORTED') failed.push(`接口 ${label(r)} 请求失败 ${reason}`);
    onDone(r);
  };
  const onCrash = (e: Error) => { failed.push(`页面脚本报错「${e.message.split('\n')[0].slice(0, 80)}」`); };
  page.on('request', onRequest).on('requestfinished', onDone).on('requestfailed', onFailed).on('response', onResponse).on('pageerror', onCrash);
  let tips: string[] = [];
  const result = (status: Status, text: string, login = false): Visit => ({ status, text, login, tips, notes: uniq(failed) });
  try {
    try {
      const response = await page.goto(`${site.origin}/zh${item.path}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      if (response && response.status() >= 400) return result(response.status() === 404 ? on404() : 'FAIL', `页面返回 ${response.status()}`);
    } catch (e) {
      const reason = (e as Error).message.match(/net::\w+/)?.[0];
      return reason ? result('FAIL', `页面打不开：${reason}`) : result('未确认', '60 秒没有打开');
    }
    const until = Date.now() + wait;
    let filled = false;
    for (;;) {
      filled = await hasContent(page) && (!item.path.startsWith(DETAIL) || await frameFilled(page));
      if (filled && !pending.size && Date.now() - last >= quiet || Date.now() >= until) break;
      await page.waitForTimeout(300);
    }
    tips = uniq((await readToasts(page)).filter(t => ERROR_TIP.test(t)).map(t => t.replace(/\s+/g, ' ').slice(0, 40)));
    if (await page.getByRole('textbox', { name: '请输入用户名', exact: true }).isVisible() || await page.getByText('登录已过期').first().isVisible()) {
      return result('FAIL', '页面要求重新登录', true);
    }
    const at = route(page.url());
    if (at === '/not-found') return result(on404(), '跳到了「页面不存在」');
    if (at !== route(`${site.origin}/zh${item.path}`)) return result('未确认', `自动跳到了 ${at}，没有看到这个页面`);
    if (!filled) return result('FAIL', `白屏，${Math.round(wait / 1000)} 秒没有内容`);
    if (pending.size) return result('未确认', `${Math.round(wait / 1000)} 秒后还有接口没返回：${uniq([...pending].map(label)).join('、')}`);
    await dismissPopups(page); // 只为截图能看清页面
    return result('PASS', '正常打开');
  } finally {
    page.off('request', onRequest).off('requestfinished', onDone).off('requestfailed', onFailed).off('response', onResponse).off('pageerror', onCrash);
  }
}

/** 优惠详情的正文在内嵌页里，外层只有标题。有内嵌页时，里面也要有文字或图片 */
const frameFilled = async (page: Page) => {
  for (const frame of await page.locator('iframe').filter({ visible: true }).all()) {
    const inner = await (await frame.elementHandle())?.contentFrame();
    const ok = await inner?.evaluate(() => !!document.body && (document.body.innerText.trim().length > 0 || [...document.images].some(i => i.naturalWidth > 1))).catch(() => false);
    if (!ok) return false;
  }
  return true;
};

/** 页面主体有没有内容：文字、输入框，或看得见的大图、内嵌页。跳转途中读不到时按没有内容 */
const hasContent = (page: Page) => page.evaluate((min) => {
  const nav = document.querySelector<HTMLElement>('nav[data-desc$="-bottom-menu"]');
  const shown = (e: Element) => { const r = e.getBoundingClientRect(); return r.width >= 100 && r.height >= 100 && getComputedStyle(e).visibility !== 'hidden'; };
  const size = (s = '') => s.replace(/\s|TOP/g, '').length; // TOP 是「回到顶部」按钮
  // 导航隐藏时不在 body 的 innerText 里，不能再减
  const text = size(document.body?.innerText) - (nav?.getClientRects().length ? size(nav.innerText) : 0);
  return text >= min || [...document.querySelectorAll('img, iframe, canvas')].some(e => !nav?.contains(e) && shown(e));
}, MIN_TEXT).catch(() => false);

/**
 * 页头、页脚每页都有，它们的问题会让每页都失败。半数以上页面都出现的（至少 5 页）归到「公共部分」，只报一次；
 * 剩下的才算这一页自己的问题。
 * 公共的 404 只算到「公共部分」，不掩盖单页的问题。
 */
export function judge(visits: Visit[]): { common: { status: Status; actual: string }; pages: { status: Status; actual: string }[] } {
  const shared = (key: 'tips' | 'notes') => uniq(visits.flatMap(v => v[key])).filter(x => {
    const hits = visits.filter(v => v[key].includes(x)).length;
    return hits >= 5 && hits * 2 > visits.length;
  });
  const tips = shared('tips'), notes = shared('notes');
  const has404 = (list: string[]) => list.some(x => x.endsWith('返回 404'));
  const say = (text: string, t: string[], n: string[]) => [text, t.length && `页面提示「${t.join('」「')}」`, ...n].filter(Boolean).join('；');
  return {
    common: { status: has404(notes) ? on404() : tips.length ? 'FAIL' : 'PASS', actual: say(tips.length || notes.length ? '多数页面都出现' : '没有公共问题', tips, notes) },
    pages: visits.map(v => {
      const own = v.tips.filter(x => !tips.includes(x));
      const rest = v.notes.filter(x => !notes.includes(x));
      return { status: v.login ? v.status : has404(rest) ? on404() : own.length ? 'FAIL' : v.status, actual: say(v.text, own, rest) };
    }),
  };
}
