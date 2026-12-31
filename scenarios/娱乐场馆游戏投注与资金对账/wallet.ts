// OP7 UAT 前台 S1/S2/S3/S5。金额单位为元，账变用分比较。这里没有手动转账或游戏提交操作。
import { expect, test, type Locator, type Page } from '@playwright/test';
import { env, totp } from '../_lib/testenv';
import { dismissPopups, installPopupGuard, openHomeAuth } from '../_lib/popups';
import { solveSliderIfVisible } from '../_lib/slider-captcha';
import { clearToasts, installToastRecorder, readToasts } from '../_lib/toasts';
import { LoginFailed, privateText, safeReason, scrub } from './evidence';
import type { Attempt, Shot, Venue } from './model';
import { isSports, openingAfterReturn, precision, slotDisplayMatches, sportsAfter, sportsEntryMatches,
  sportsOpening, units } from './accounting';
import { localDay } from './run';
import { slotLoaded } from './slots';
import { decode } from './vision';

export type Wallet = { main: number; game: number; at: number; enabled: boolean; priorReturn?: number };
const recoveryGap = 6_000;
const base = () => env('TESTENV_H5_URL').replace(/\/?$/, '/');
const text = (page: Page, label: string) => page.getByText(label, { exact: true }).filter({ visible: true });
const body = (page: Page) => page.locator('body').innerText();
const cents = (amount: number) => Math.round(amount * 100);

function requireSite(page: Page) {
  if (new URL(page.url()).origin !== new URL(base()).origin) throw Error('H5 站点不匹配');
}

export async function mine(page: Page, role = 'CASH_USER') {
  requireSite(page);
  if (!(await text(page, '中心钱包').isVisible())) {
    await page.goto(base() + 'zh/mine/mine_h5', { waitUntil: 'domcontentloaded' });
  }
  await text(page, '中心钱包').waitFor({ timeout: 75_000 });
  await dismissPopups(page);
  requireSite(page);
  const member = env(`TESTENV_ACCOUNTS_${role}_USERNAME`);
  await expect.poll(async () => (await body(page)).split('\n').some(s => s.trim() === member),
    { timeout: 15_000, message: 'CP1-2 我的页会员与授权账号不符' }).toBe(true);
}

export async function loginMember(page: Page, role = 'CASH_USER'): Promise<void> {
  let at = '打开登录页';
  try {
    await installToastRecorder(page);
    await installPopupGuard(page);
    await openHomeAuth(page, base() + 'zh/', '登录');
    requireSite(page);
    const form = page.getByRole('textbox', { name: '请输入用户名', exact: true });
    const payment = page.getByPlaceholder('请输入支付密码');
    const identity = text(page, '请选择一种已绑定的安全方式完成验证');
    const code = page.getByRole('textbox', { name: '请输入验证码' }).last();
    at = '用户名和密码';
    await form.fill(env(`TESTENV_ACCOUNTS_${role}_USERNAME`));
    await page.getByRole('textbox', { name: '请输入密码', exact: true }).fill(env(`TESTENV_ACCOUNTS_${role}_PASSWORD`));
    await clearToasts(page);
    await page.getByRole('button', { name: '登录', exact: true }).nth(1).click();
    const loginDone = async () => await payment.isVisible() || await identity.isVisible() || !(await form.isVisible());
    const loginBy = Date.now() + 120_000;
    while (Date.now() < loginBy) {
      if (await loginDone()) break;
      at = '登录滑块验证';
      if (await solveSliderIfVisible(page, { isDone: loginDone, onProgress: (m) => console.log(m) })) {
        at = '用户名和密码';
        continue;
      }
      at = '用户名和密码';
      await page.waitForTimeout(250);
    }
    if (!(await loginDone())) throw new Error('登录提交后 120 秒没有返回');
    if (await payment.isVisible()) {
      at = '支付密码';
      requireSite(page);
      await payment.fill(env(`TESTENV_ACCOUNTS_${role}_PAY_PASSWORD`));
      await page.getByRole('button', { name: '验证并继续', exact: true }).click();
      await expect(payment).toBeHidden({ timeout: 120_000 });
      at = '支付密码验证之后';
    }
    await expect.poll(async () => await identity.isVisible() || !await form.isVisible(), { timeout: 120_000 }).toBe(true);
    if (await identity.isVisible()) {
      at = '微软安全令牌';
      requireSite(page);
      await page.getByRole('button', { name: '微软安全令牌', exact: true }).click();
      await code.waitFor({ timeout: 30_000 });
      await code.fill(await totp(`TESTENV_ACCOUNTS_${role}_TOTP_SECRET`));
      await page.getByRole('button', { name: /^(提交|验证并继续|确认|下一步)$/ }).last().click();
      await expect(code).toBeHidden({ timeout: 120_000 });
    }
    await expect(form).toBeHidden({ timeout: 120_000 });
    at = '「我的」页核对会员';
    await dismissPopups(page);
    await mine(page, role);
  } catch (e) {
    throw await loginFailed(page, at, role, e);
  }
}

/** 写明卡在哪一步和页面提示，清空输入框后截图。不带输入值和原始报错 */
export async function loginFailed(page: Page, at: string, role: string, e: unknown): Promise<LoginFailed> {
  const missing = ({ 支付密码: 'PAY_PASSWORD', 微软安全令牌: 'TOTP_SECRET' } as Record<string, string>)[at];
  const waiting = await page.getByRole('button', { name: '登录中...' }).isVisible().catch(() => false);
  const tip = (await readToasts(page)).flatMap(t => t.split('\n')).map(t => t.trim())
    .filter(t => /错误|失败|不正确|不存在|锁定|冻结|禁用|停用|频繁|过期|超时|维护|网络|稍后/.test(t)).at(-1);
  const member = process.env[`TESTENV_ACCOUNTS_${role}_USERNAME`];
  const why = missing && !process.env[`TESTENV_ACCOUNTS_${role}_${missing}`] ? '账号文件里没有配置'
    : /^登录滑块/.test(at) ? safeReason(e)
    : tip ? '页面提示「' + scrub(member ? tip.replaceAll(member, '***') : tip).slice(0, 60) + '」'
    : waiting ? '按钮一直是「登录中...」，登录接口没有返回'
    : /^(打开|「我的」)/.test(at) ? safeReason(e) : '页面没有给出提示';
  const message = 'CP1-2 H5 会员登录未完成，未重试。卡在「' + at.replace(/[「」]/g, '') + '」：' + why;
  const name = 'CP1-2 会员登录未完成.png';
  try {
    const inputs = page.locator('input:visible:not([type=checkbox]):not([type=radio])');
    for (const input of await inputs.all()) await input.fill('', { timeout: 1000 }).catch(() => {});
    // 有清不掉的输入值就不截图
    if (await inputs.evaluateAll(list => list.some(i => (i as HTMLInputElement).value))) return new LoginFailed(message);
    const mask = page.frames().flatMap(f => [f.locator('input'), f.getByText(/@/), ...privateText(f), ...(member ? [f.getByText(member)] : [])]);
    const file = test.info().outputPath(name);
    await page.screenshot({ path: file, mask, scale: 'css', timeout: 8500 });
    await test.info().attach(name, { path: file, contentType: 'image/png' });
    return new LoginFailed(message, name);
  } catch {
    return new LoginFailed(message);
  }
}

function amount(value?: string): number | undefined {
  if (!value || !/^(?:\d+|\d{1,3}(?:,\d{3})+)\.\d{2}$/.test(value)) return;
  const n = Number(value.replaceAll(',', ''));
  if (Number.isSafeInteger(cents(n))) return n;
}

function readPair(source: string, mainLabel: string, gameLabel: string) {
  const values = source.replace(/余额[：:]/g, '余额\n').split('\n').map(s => s.trim()).filter(Boolean);
  const read = (label: string) => {
    const idx = values.indexOf(label);
    if (idx >= 0 && idx === values.lastIndexOf(label)) return amount(values[idx + 1]);
  };
  const main = read(mainLabel), game = read(gameLabel);
  return main === undefined || game === undefined ? null : { main, game };
}

type ExitCheck = { shot: Shot; expectedUnits?: number; timeout: number };

async function transferPage(page: Page, venue: Venue, exit?: ExitCheck) {
  requireSite(page);
  const label = text(page, '自动转账');
  // 从交易记录返回时只等原页恢复，不再经「我的」打开一次转账页。
  if (exit?.expectedUnits === undefined && !await label.isVisible()) {
    await mine(page);
    await text(page, '转账').click();
  }
  await label.waitFor({ timeout: exit?.timeout ?? 75_000 });
  // 同页「隐藏无余额场馆」也是 switch，只允许操作自动转账标签最近一层内的唯一开关。
  const toggle = label.locator('xpath=ancestor::*[.//*[@role="switch"]][1]').getByRole('switch');
  await expect(toggle).toHaveCount(1);
  let captured = false;
  const snapshot = async () => {
    requireSite(page);
    const source = await body(page);
    if (exit && /处理中|操作(?:太|过于)?频繁|[5５五]\s*秒(?:内|后)|请勿重复点击/.test(source)) {
      if (!captured) {
        await exit.shot(exit.expectedUnits === undefined ? 'cp-5-2-busy' : 'cp-5-2-return-busy');
        captured = true;
      }
      return null;
    }
    const balance = readPair(source, '余额', venue);
    if (exit?.expectedUnits !== undefined && (!balance || units(balance.main) !== exit.expectedUnits)) return null;
    const flag = await toggle.getAttribute('aria-checked');
    return balance && (flag === 'true' || flag === 'false') ? { ...balance, enabled: flag === 'true' } : null;
  };
  const reading: { last: Awaited<ReturnType<typeof snapshot>> } = { last: null };
  await expect.poll(async () => {
    const prior = reading.last;
    const now = await snapshot();
    const stable = now !== null && now.enabled === prior?.enabled && now.main === prior.main && now.game === prior.game;
    reading.last = now;
    return stable;
  }, {
    message: exit ? 'CP5-2 仍在处理、钱包未稳定或主账户实收不符，停止并人工核对'
      : 'CP2-2 等待开关、中心和场馆余额稳定，缺失金额不按零处理',
    intervals: [600], timeout: exit?.timeout ?? 75_000,
  }).toBe(true);
  const balance = reading.last;
  if (!balance) throw Error('钱包余额或开关未加载');
  return { ...balance, toggle };
}

export async function baseline(page: Page, venue: Venue, shot: Shot, enable = false): Promise<Wallet> {
  const { toggle, enabled, main, game } = await transferPage(page, venue);
  const at = Date.now();
  await text(page, venue).scrollIntoViewIfNeeded();
  await shot('cp-2-2-wallet');
  await toggle.scrollIntoViewIfNeeded();
  if (!enabled && enable) {
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.click();
  }
  if (enable) await expect(toggle, 'CP2-1 自动转账未开启').toHaveAttribute('aria-checked', 'true', { timeout: 10_000 });
  await shot('cp-2-1-switch');
  const current = await toggle.getAttribute('aria-checked');
  if (current !== 'true' && current !== 'false') throw Error('CP2-1 自动转账状态不可读');
  const refreshed = readPair(await body(page), '余额', venue);
  // 记录切换开关期间的独立回收，离场时还须找到对应已完成的转出。
  if (enable && isSports(venue) && refreshed && refreshed.main > main) {
    const priorReturn = (units(refreshed.main) - units(main)) / precision;
    const opening = openingAfterReturn(game, priorReturn, refreshed.game);
    return { main, game: opening, at, enabled: current === 'true', priorReturn };
  }
  expect(refreshed, 'CP2-2 离开钱包前余额发生变动').toEqual({ main, game });
  return { main, game, at: isSports(venue) ? at : Date.now(), enabled: current === 'true' };
}

// 返回、记录和关闭没有文字，按按钮名称或图标文件名定位，不唯一时停止。
async function icon(target: Locator) {
  await expect(target, '导航图标未能唯一确认，停止点击').toHaveCount(1);
  await target.click();
}
const openHistory = (page: Page) =>
  icon(page.locator('[style*="/images/common/record_withdrawl_1.svg"]').filter({ visible: true }));

async function closeBalance(page: Page) {
  if (!(await text(page, '当前游戏余额').isVisible())) return;
  await icon(text(page, '当前游戏余额').locator('xpath=ancestor::*[.//button[@aria-label="关闭"]][1]')
    .getByRole('button', { name: '关闭', exact: true }));
  await expect(text(page, '当前游戏余额')).toBeHidden();
}

async function inspectBalance(page: Page, before?: Wallet, venue?: Venue) {
  requireSite(page);
  await text(page, '全屏').waitFor();
  if (!(await text(page, '当前游戏余额').isVisible())) await text(page, '转账').click();
  const read = async () => readPair(await body(page), '主账户余额', '当前游戏余额');
  const valid = (pair: Awaited<ReturnType<typeof read>>) => {
    if (!pair) return false;
    if (!before) return true;
    const debit = cents(before.main) - cents(pair.main);
    if (venue === 'PP电子') {
      // 平台可能不显示不到 1 元的尾款，两处任一处看得见都算正常
      const tail = cents(pair.game) - debit - cents(Math.floor(before.game));
      return debit > 0 && tail >= 0 && tail < 100;
    }
    if (venue && isSports(venue)) return debit > 0 && sportsEntryMatches(before.game, debit / 100, pair.game);
    return debit > 0 && debit === cents(pair.game) - cents(before.game);
  };
  // 弹窗可能在自动转账完成前取一次快照。仅当两项仍是进场前的旧值时重开一次。
  let unchangedSince: number | undefined;
  let reopened = false;
  await expect.poll(async () => {
    const pair = await read();
    if (valid(pair)) return true;
    if (!before || !venue || reopened || !pair || pair.main !== before.main || pair.game !== before.game) {
      unchangedSince = undefined;
      return false;
    }
    unchangedSince ??= Date.now();
    if (Date.now() - unchangedSince < 3000) return false;
    reopened = true;
    const title = venue === 'PP电子' ? '小丑珠宝' : venue;
    await checkVenueFrame(page, title);
    await closeBalance(page);
    await checkVenueFrame(page, title);
    await text(page, '转账').click();
    await text(page, '当前游戏余额').waitFor();
    return false;
  }, {
    message: 'CP3-1 未取得主账户扣减与游戏余额等额增加证据', timeout: 45_000,
  }).toBe(true);
  const pair = await read();
  if (!pair || !valid(pair)) throw Error('进场钱包数据变化，停止操作');
  return pair;
}

export async function readGameBalance(page: Page): Promise<number> {
  const { game } = await inspectBalance(page);
  await closeBalance(page);
  return game;
}

async function openKind(page: Page, kind: string) {
  await mine(page);
  await text(page, '娱乐').click();
  await text(page, '大厅').first().waitFor();
  // 首次进娱乐，分组先渲染，指引稍后才出现。仅在分类页处理一次。
  const skip = text(page, '跳过');
  await skip.waitFor({ timeout: 1800 }).catch(error => {
    if (error.name !== 'TimeoutError') throw error;
  });
  if (await skip.isVisible()) await skip.click();
  // 「体育」在底部导航也存在，定位到与大厅、彩票同组的分类。
  const menu = text(page, '大厅').first().locator('xpath=ancestor::*[.//*[normalize-space(.)="彩票"]][1]');
  await menu.getByText(kind, { exact: true }).click();
}

// 体育、电竞的卡片是没有文字的图片，只能按图片文件名区分（2026-12-20 UAT 页面核对）
const cardFiles: Record<string, string> = {
  OP体育: 'sports/op_', EB体育: 'sports/eb_', CME体育: 'sports/cme_', IM体育: 'sports/im_', AI体育: 'sports/ai_',
  OP电竞: 'esports/op.', CME电竞: 'esports/cme.', 实况电竞: 'esports/sk.',
};

// 打开没登记的场馆：电子在「全部场馆」下拉菜单里选，停在游戏列表；真人、彩票点有文字的卡片；体育、电竞点图片
export async function openCard(page: Page, kind: string, name: string, img?: string) {
  await openKind(page, kind);
  await clickCard(page, kind, name, img);
}

export async function clickCard(page: Page, kind: string, name: string, img?: string) {
  const file = cardFiles[name] ? '/images/common/menu/' + cardFiles[name] : img;
  // 同一名称在卡片、游戏列表和下拉菜单都会出现，各类型只认一处
  const label = page.getByText(name, { exact: true });
  const entry = (kind === '电子' ? page.locator('.adm-popover-inner button').filter({ has: label })
    : file ? page.locator(`img[src*=${JSON.stringify(file)}]`) : page.locator('li').filter({ has: label })).filter({ visible: true });
  if (kind === '电子') await text(page, '全部场馆').click({ timeout: 15_000 });
  await expect(entry, '没有唯一找到场馆入口').toHaveCount(1, { timeout: 15_000 });
  await entry.click();
  if (kind === '电子') await text(page, '请输入游戏名称').waitFor({ timeout: 15_000 });
}

// 打开场馆。PP 电子停在它自己的游戏列表，其余直接进入场馆
export async function openVenue(page: Page, venue: Venue) {
  const group = venue.slice(-2);
  await openKind(page, group);
  if (venue === 'PP电子') {
    await text(page, '全部场馆').click();
    await text(page, 'PP电子').click();
    const search = text(page, '请输入游戏名称');
    await search.waitFor();
    await search.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  } else if (venue === 'OP体育' || venue === 'EB体育' || venue === 'OP电竞') {
    await text(page, group === '体育' ? '体育赛事' : '电子竞技').first().waitFor();
    await card(page, venue);
  } else {
    await text(page, venue).click();
  }
}

async function selectGame(page: Page, venue: Venue) {
  await openVenue(page, venue);
  if (venue !== 'PP电子') return;
  await card(page, '小丑珠宝');
  await text(page, '游戏详情').waitFor();
  await expect(text(page, '小丑珠宝').first()).toBeVisible();
  await expect(text(page, 'PP电子').first()).toBeVisible();
  await text(page, '真钱游戏').click();
}

async function card(page: Page, name: 'OP体育' | 'EB体育' | 'OP电竞' | '小丑珠宝') {
  const entry = (name === '小丑珠宝' ? page.getByRole('img', { name, exact: true })
    : page.locator(`img[src*="/images/common/menu/${cardFiles[name]}"]`)).filter({ visible: true });
  await expect(entry, '未能唯一识别目标场馆或游戏卡片').toHaveCount(1, { timeout: 15_000 });
  await entry.click();
}

async function gameReady(page: Page, venue: Venue, incoming?: number) {
  const markers: Record<Venue, RegExp> = {
    'OP体育': /早盘/, 'EB体育': /早盘/, 'OP电竞': /早盘/, '双赢棋牌': /二人麻将|3017/,
    'EB真人': /已经将您的CNY|全部桌台|限红/, 'OP彩票': /经典彩票[\s\S]*即开彩/, 'PP电子': /小丑珠宝/,
  };
  await expect.poll(async () => {
    const frames = page.frames().filter(f => f !== page.mainFrame());
    const texts = await Promise.all(frames.map(f => f.locator('body').innerText({ timeout: 1000 }).catch(() => '')));
    if (texts.some(t => /访问受?限制|登录限制|access restricted|^\s*(403|416)\b/i.test(t))) throw Error('场馆访问受限');
    // 浏览器自带的错误页，等下去也不会好
    if (texts.some(t => /找不到.*服务器\s*IP|无法访问此网站|ERR_[A-Z_]+/.test(t))) throw Error('场馆网址打不开，请检查执行机器的网络或 DNS');
    if (venue === 'PP电子') {
      return frames.length > 0 && slotLoaded(decode(await page.screenshot({ scale: 'css' })));
    }
    const index = texts.findIndex(t => markers[venue].test(t));
    if (index === -1) return false;
    if (incoming !== undefined && venue === 'EB真人' && texts[index].includes('已经将您的CNY')) {
      const conversion = /已经将您的CNY([\d,.]+)转换为游戏币([\d,.]+)兑换比例[:：]1CNY=1游戏币/.exec(texts[index].replace(/\s/g, ''));
      if (!conversion || amount(conversion[1]) !== incoming || amount(conversion[2]) !== incoming) throw Error('场馆转换提示不匹配');
      const ok = frames[index].getByText('确定', { exact: true });
      await ok.click();
      await expect(ok).toBeHidden();
    }
    return true;
  }, { message: 'CP3-2 场馆内容尚未就绪', timeout: 60_000 }).toBe(true);
}

async function checkVenueFrame(page: Page, title: string) {
  requireSite(page);
  await expect.poll(async () => (await body(page)).trimStart().startsWith(title + '\n') &&
    await text(page, '全屏').isVisible(), { timeout: 45_000, message: '场馆外框与预选场馆不一致' }).toBe(true);
}

export async function enterVenue(page: Page, venue: Venue, before: Wallet, shot: Shot) {
  if (!before.enabled) throw Error('自动转账未开启，禁止进场');
  await selectGame(page, venue);
  const title = venue === 'PP电子' ? '小丑珠宝' : venue;
  await checkVenueFrame(page, title);
  // 先等场馆出现。真人兑换确认必须留到下方取得实际转入额之后。
  if (isSports(venue) || venue === 'EB真人') await gameReady(page, venue);
  const pair = await inspectBalance(page, before, venue);
  await checkVenueFrame(page, title);
  const incoming = (cents(before.main) - cents(pair.main)) / 100;
  await shot('cp-3-1-in');
  await closeBalance(page);
  await gameReady(page, venue, incoming);
  await shot('cp-3-2-game', page.frames().slice(1).flatMap(f =>
    [f.getByText(env('TESTENV_ACCOUNTS_CASH_USER_USERNAME')), f.getByText(/PLAYER[0-9]+/i)]));
  return { netDebit: incoming, game: pair.game };
}

async function exitGame(page: Page) {
  requireSite(page);
  await closeBalance(page);
  if (!await text(page, '全屏').isVisible()) return;
  await text(page, '全屏').scrollIntoViewIfNeeded();
  // 底层页面也有同样的返回图标，只取「全屏」所在页头（不含游戏画面的一层）内的
  if (!await text(page, '离开').isVisible()) {
    await icon(text(page, '全屏').locator('xpath=ancestor::*[not(.//iframe)][.//*[contains(@style,"/images/common/back.svg")]][1]')
      .locator('[style*="/images/common/back.svg"]'));
  }
  await expect(page.getByText(/确定离开游戏吗/)).toBeVisible();
  await text(page, '离开').click();
  await expect(text(page, '全屏')).toBeHidden();
  // 离场会触发自动回收，避开页面提示的 5 秒操作限制。
  await page.waitForTimeout(recoveryGap);
}

// 历史派彩可能先回主账户。按时间而非列表位置拆开转入前回收和离场转回。
export function transferAmounts(source: string, venue: Venue, at: number):
    { incoming: number; returned: number | null; priorReturn?: number } | null {
  const rows = source.split('\n').map(s => s.trim()).filter(Boolean);
  let incoming: number | undefined, inAt = 0;
  const credits: { time: number; value: number }[] = [];
  for (const [i, label] of rows.entries()) {
    const entry = label === '主账号->' + venue;
    if (!entry && label !== venue + '->主账号') continue;
    const time = Date.parse(rows[i + 1]?.replace(' ', 'T') + '+08:00');
    if (!Number.isFinite(time)) throw Error('CP5-1 转账时间无法解析');
    if (time < Math.floor(at / 1000) * 1000) continue;
    const value = rows[i + 2];
    const number = value && amount(entry ? value.replace(/^-/, '') : value);
    if (!number || entry !== value.startsWith('-') || rows[i + 3] !== '已完成') return null;
    if (entry) {
      if (incoming !== undefined) throw Error('CP5-1 有多笔转入，无法唯一核对');
      incoming = number;
      inAt = time;
    } else {
      credits.push({ time, value: number });
    }
  }
  if (incoming === undefined) return null;
  const prior = credits.filter(c => c.time < inAt);
  const exit = credits.filter(c => c.time >= inAt);
  if (prior.length > 1 || exit.length > 1) throw Error('CP5-2 有多笔转出，无法唯一核对');
  if (prior.length && !isSports(venue)) return null;
  if (isSports(venue) && exit[0]?.time === inAt) throw Error('CP5-2 转入和转出同秒，无法确认先后');
  const returned = exit.length ? exit[0].value : null;
  return prior.length ? { incoming, returned, priorReturn: prior[0].value } : { incoming, returned };
}

// 转账页可能同时显示两个 0。只读复核时另取当日转账列表和「我的」两个钱包，不点击回收。
export async function reviewZeroWallet(page: Page, shot: Shot) {
  requireSite(page);
  await openHistory(page);
  await text(page, '交易记录').waitFor();
  await expect.poll(async () => /已完成|暂无记录|暂无数据/.test(await body(page)),
    { timeout: 15000, message: '未读到当日转账记录' }).toBe(true);
  await shot('cp-2-2-review-history');
  await mine(page);
  const read = async () => {
    const content = await body(page);
    const center = amount(/([\d,]+\.\d{2})\s*\n\s*中心钱包/.exec(content)?.[1]);
    const locked = amount(/([\d,]+\.\d{2})\s*\n\s*锁定钱包/.exec(content)?.[1]);
    if (center !== undefined && locked !== undefined) return { center, locked };
  };
  await expect.poll(read, {message:'我的页中心或锁定余额尚未加载', timeout: 25000}).toBeDefined();
  const result = await read();
  if (!result) throw Error('中心或锁定余额不稳定');
  return result;
}

type Returns = { incoming: number; returned: number | null; last: number; count: number };

// 事后核对按总额算：本轮停下后会员可能又手动进出过场馆，每次都会自动转入。首笔转入之前的转回属于旧款，不计。
export function returnTotals(source: string, venue: Venue, at: number): Returns | null {
  const rows = source.split('\n').map(s => s.trim()).filter(Boolean);
  const moves: { time: number; entry: boolean; value: number }[] = [];
  for (const [i, label] of rows.entries()) {
    const entry = label === '主账号->' + venue;
    if (!entry && label !== venue + '->主账号') continue;
    const time = Date.parse(rows[i + 1]?.replace(' ', 'T') + '+08:00');
    if (!Number.isFinite(time)) throw Error('CP5-1 转账时间无法解析');
    if (time < Math.floor(at / 1000) * 1000) continue;
    const shown = rows[i + 2] ?? '';
    const value = amount(entry ? shown.replace(/^-/, '') : shown);
    if (!value || entry !== shown.startsWith('-') || rows[i + 3] !== '已完成') return null;
    moves.push({ time, entry, value });
  }
  const entries = moves.filter(m => m.entry).map(m => m.time);
  if (!entries.length) return null;
  const sum = (list: typeof moves) => list.reduce((total, m) => total + units(m.value), 0) / precision;
  const credits = moves.filter(m => !m.entry && m.time >= Math.min(...entries));
  return { incoming: sum(moves.filter(m => m.entry)), returned: credits.length ? sum(credits) : null,
    last: sum(credits.filter(m => m.time >= Math.max(...entries))), count: entries.length };
}

// 中断轮次的事后核对。没有进场前余额，只按转账记录、逐笔派彩和当前场馆余额判断，场馆只转整数，合计容许不到 1 元的尾款。
export function returnCleared(result: Returns, now: { main: number; game: number }, attempts: readonly Attempt[]): string {
  if (attempts.some(a => !['accepted', 'not-submitted', 'not-booked'].includes(a.status) ||
      a.status === 'accepted' && a.payout === undefined)) throw Error('存在未决或派彩不明的投注，先查单核对');
  if (result.returned === null) throw Error('转账记录中未见离场转回');
  if (now.game >= 1) throw Error('钱还在场馆，需人工核对');
  const stakes = attempts.filter(a => a.status === 'accepted');
  const expected = stakes.reduce((sum, a) => sum - units(a.amount) + units(a.payout), units(result.incoming));
  const yuan = (n: number) => n.toLocaleString('en-US');
  const detail = '转入 ' + result.count + ' 笔共 ' + yuan(result.incoming) + '，转回共 ' + yuan(result.returned) + '，投注 ' + stakes.length + ' 笔';
  const gap = units(result.returned) - expected;
  if (Math.abs(gap) >= precision) {
    throw Error('转回比应有金额' + (gap < 0 ? '少 ' : '多 ') + yuan(Math.abs(gap) / precision) + '（' + detail + '），请查是否手动下过注');
  }
  if (now.main < result.last) {
    throw Error('主账户余额 ' + yuan(now.main) + ' 少于转回的 ' + yuan(result.last) + '，请查之后有无提现、互转或后台扣款');
  }
  return detail + '，金额相符';
}

// 记录页默认只显示当天，隔天改选 90 天（平台上限）。列表最新在前，每次加载 10 条，往下滚到进场之前的记录为止。
export async function findReturn(page: Page, venue: Venue, at: number) {
  if (localDay(at) !== localDay()) {
    await text(page, '今天').click();
    await text(page, '90天').click();
    await expect(text(page, '今天')).toBeHidden();
  }
  const start = Math.floor(at / 1000) * 1000;
  let seen = -1, still = 0;
  await expect.poll(async () => {
    const source = await body(page);
    const times = [...source.matchAll(/(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)/g)].map(m => Date.parse(m[1] + 'T' + m[2] + '+08:00'));
    // 按总额核对不能漏行。连续 3 次没有新记录才算到底，避免加载慢时少算。
    still = times.length === seen ? still + 1 : 0;
    seen = times.length;
    if ((times.some(t => t < start) || still >= 3) && returnTotals(source, venue, at)?.returned != null) return true;
    await page.mouse.move(196, 400);
    await page.mouse.wheel(0, 8000);
    return false;
  }, { message: '转账记录（最近 90 天）中未找到本轮已完成的转入和转回，需人工核对', intervals: [2000], timeout: 60_000 }).toBe(true);
  return returnTotals(await body(page), venue, at)!;
}

// 打开转账页可能触发自动回收，回收限 30 秒一次。等过限制仍有余额时只点一次「一键回收」，返回是否已全部收回。
export async function recoverOpen(page: Page, wait = 35_000): Promise<boolean> {
  const empty = () => expect.poll(async () => {
    const left = ((await body(page)).split('隐藏无余额场馆')[1] ?? '').split('\n').map(s => amount(s.trim())).filter(n => n !== undefined);
    return left.length > 0 && left.every(n => n < 1);
  }, { timeout: wait }).toBe(true).then(() => true, () => false);
  if (await empty()) return true;
  requireSite(page);
  await page.getByRole('button', { name: '一键回收', exact: true }).filter({ visible: true }).click();
  const done = await empty();
  // 转账记录可能晚于余额更新
  await page.waitForTimeout(recoveryGap);
  return done;
}

// 打开平台「注单」页的 OP 或 EB 未结算列表，返回读取页面文字的办法。首次进入的引导里是示例注单，先跳过
export async function betHistory(page: Page, tab: 'OP' | 'EB') {
  await page.goto(base() + 'zh/bet_history_h5', { waitUntil: 'domcontentloaded' });
  requireSite(page);
  const skip = text(page, '跳过');
  await skip.waitFor({ timeout: 8000 }).then(() => skip.click(), () => {});
  await text(page, tab).first().click({ timeout: 15_000 });
  return () => body(page);
}

// 收回所有场馆的余额。先重新打开「我的」，卡在游戏页时也能用，结束后停在「我的」。
export async function recoverAll(page: Page, venue: Venue): Promise<boolean> {
  const home = () => page.goto(base() + 'zh/mine/mine_h5', { waitUntil: 'domcontentloaded' });
  await home();
  await transferPage(page, venue);
  const done = await recoverOpen(page);
  await home();
  return done;
}

export async function reviewReturn(page: Page, venue: Venue, at: number, attempts: readonly Attempt[], shot: Shot) {
  const { main, game } = await transferPage(page, venue);
  await shot('cp-2-2-wallet');
  await openHistory(page);
  await text(page, '交易记录').waitFor();
  const result = await findReturn(page, venue, at);
  await shot('cp-5-1-history');
  return returnCleared(result, { main, game }, attempts);
}

export async function leaveVenue(page: Page, venue: Venue, before: Wallet, shot: Shot, timeout = 30_000) {
  await exitGame(page);
  try {
    await transferPage(page, venue, { shot, timeout });
    const earliestReturn = Date.now() + recoveryGap;
    await shot('cp-5-2-initial');
    await openHistory(page);
    const history = text(page, '交易记录');
    await history.waitFor();
    const read = async () => transferAmounts(await body(page), venue, before.at);
    await expect.poll(async () => (await read())?.returned != null, {
      message: 'CP5-1 无法确认本轮自动转入和离场转回，保留原始记录核对', timeout,
    }).toBe(true);
    await shot('cp-5-1-history');
    // 交易记录可能先于钱包更新。仅从记录页返回一次，避免短时间再次触发回收。
    const wait = earliestReturn - Date.now();
    if (wait > 0) await page.waitForTimeout(wait);
    requireSite(page);
    const result = await read();
    if (result?.returned == null) throw Error('CP5-1 转账记录变化，需人工核实');
    const expectedUnits = units(before.main) + units(result.priorReturn ?? 0) - units(result.incoming) + units(result.returned);
    await icon(history.locator('xpath=ancestor::*[.//button[@aria-label="返回"]][1]')
      .getByRole('button', { name: '返回', exact: true }));
    await expect(history).toBeHidden();
    const { main, game } = await transferPage(page, venue, { shot, timeout, expectedUnits });
    await text(page, venue).scrollIntoViewIfNeeded();
    await shot('cp-5-2-after');
    return { main, game, ...result };
  } catch (error) {
    await shot('cp-5-review');
    throw error;
  }
}

// 彩票以场馆原生账变为准，PP 以转入、上轮尾款和逐笔后台派彩核算。其他场馆不适用。
export function venueTail(venue: 'OP彩票', attempts: readonly Attempt[], incoming: number, returned: number) {
  if (!attempts.length || units(incoming) === 0) throw Error('CP5-2 缺少转入或逐笔账变');
  let balance = units(attempts[0].before);
  const opening = balance - units(incoming);
  if (opening < 0 || opening >= precision) throw Error('CP5-2 期初余额与本轮转入不符');
  for (const a of attempts) {
    if (a.venue !== venue || a.status !== 'accepted' || units(a.before) !== balance ||
        units(a.amount) === 0 || units(a.amount) > balance) {
      throw Error('CP5-2 逐笔账变不连续或存在未决提交');
    }
    balance += units(a.payout) - units(a.amount);
    if (units(a.after) !== balance) throw Error('CP5-2 扣款、派奖与场馆余额不符');
  }
  const whole = balance - balance % precision;
  const credit = units(returned);
  // 允许全额回收，或仅转出整数部分。任意少转几分不能当成尾款。
  if (credit !== balance && credit !== whole) throw Error('CP5-2 转回金额与场馆末笔余额不符');
  return { opening: opening / precision, closing: (balance - credit) / precision };
}

// 期初已包含到账派彩。转入前回收只减一次，未知派彩不可用于补差。
function reconcileSports(before: Wallet, net: number, prior: number, returned: number, game: number,
    attempts: readonly Attempt[], entryGame?: number) {
  // 未点击或旧版流水没有原生读数时，只使用明确可见的金额，不从转回差额倒推期初。
  const exact = [entryGame, attempts[0]?.before].find(value => value !== undefined && !Number.isInteger(value));
  const first = attempts[0]?.nativeBefore ?? exact ?? (units(before.game) + units(net)) / precision;
  const opening = sportsOpening(before.game, net, first, 0, entryGame);
  if (prior && !slotDisplayMatches(prior, opening)) throw Error('CP5-2 转入前回收与期初余额不符');
  let balance = (units(opening) + units(net)) / precision;
  for (const a of attempts) balance = sportsAfter(balance, a);
  const remaining = units(balance) - units(returned);
  // 兼容场馆保留原有余额的路径。必须看见未回收的原余额，不能放过任意整数差额。
  const retained = remaining === units(opening) - units(prior) && remaining === units(game);
  if (!retained && (!slotDisplayMatches(returned, balance) || !slotDisplayMatches(game, remaining / precision))) {
    throw Error('CP5-2 存在未解释的回收差额，先查单核对');
  }
  const closing = (remaining % precision) / precision;
  const detail = closing && !game ? '（按进场余额及转回金额推算，平台未显示，去向待复核）' : '';
  return { note: '进出账已核对，场馆期初 ' + opening + '，期末余额 ' + remaining / precision +
    '，期末尾款 ' + closing + detail, tail: { opening, closing } };
}

export function reconcileWallet(venue: Venue, before: Wallet, result: Awaited<ReturnType<typeof leaveVenue>>,
    attempts: readonly Attempt[], netDebit?: number, entryGame?: number): { note: string; tail?: ReturnType<typeof venueTail> } {
  if (attempts.some(a => a.venue !== venue || a.status !== 'accepted')) {
    throw Error('CP5-2 存在未决提交或场馆不符，先查单核对');
  }
  const prior = result.priorReturn ?? 0;
  const net = units(result.incoming) - units(prior);
  if ((prior && !isSports(venue)) || (before.priorReturn !== undefined && before.priorReturn !== prior) ||
      (netDebit !== undefined && net !== units(netDebit))) {
    throw Error('CP5-2 本轮转入和前置转回与主账户净扣减不符');
  }
  if (result.returned === null || net <= 0 || units(result.returned) === 0 ||
      units(before.main) < net || units(before.main) - net + units(result.returned) !== units(result.main)) {
    throw Error('CP5-2 转入、转回与主账户实收不符');
  }
  if (isSports(venue)) {
    return reconcileSports(before, net / precision, prior, result.returned, result.game, attempts, entryGame);
  }
  if (venue === 'OP彩票' && attempts.length) {
    const tail = venueTail(venue, attempts, result.incoming, result.returned);
    const { opening, closing } = tail;
    if ((before.game !== 0 && before.game !== opening) || (result.game !== 0 && result.game !== closing)) {
      throw Error('CP5-2 平台场馆余额与账变不符');
    }
    const detail = closing && !result.game ? '（按场馆账变及转回金额推算，平台未显示，去向待复核）' : '';
    return { note: '进出账已核对，' + venue + '期初尾款 ' + opening + '，期末尾款 ' + closing + detail, tail };
  }
  const expected = attempts.reduce((sum, a) => sum - units(a.amount) + units(a.payout ?? 0), units(result.incoming));
  if (expected !== units(result.returned) || units(before.game) !== units(result.game)) {
    throw Error('CP5-2 存在未解释的回收差额，先查单核对');
  }
  return { note: '进出账已核对' };
}
