import { expect, type Frame, type Locator, type Page } from '@playwright/test';
import type { PlayContext, Receipt } from './model';
import { requireSafe } from './run';

const tableName = (amount: number) => amount === 10 ? /^\s*幸运轮盘\s*F08\s*$/ : /^\s*经典百家乐\s*H40\s*$/;
const prefix = (amount: number) => amount === 10 ? 'GF08' : 'GH40';
const text = (f: Frame, value: string) => f.getByText(value, { exact: true }).filter({ visible: true });
const read = (f: Frame) => f.locator('body').innerText();
const balance = (body: string) => Number(body.match(/返回\s+([\d,]+\.\d{2})\s/)?.[1].replace(/,/g, ''));
// 换桌动画可能同时显示两个局号，不能拿旧局号配新桌余额。
const round = (body: string) => body.match(/局号\s*[:：]/g)?.length === 1
  ? /局号\s*[:：]\s*([A-Z0-9]{5,})(?=\s|$)/.exec(body)?.[1] : undefined;

// 轮盘倒计时位于「大」和「玩法」之间，下注后该行会多出筹码。
// H40 取限红后的秒数。换局、停止状态、已下注或无法判读均不操作。
export function availableRound(body: string, amount: number) {
  const event = round(body);
  if (!event?.startsWith(prefix(amount)) || ![10, 20].includes(amount) ||
      /结算中|开奖中|开牌中|停止投注|下注成功|[xX×]2|视频加载中/.test(body)) return;
  const limit = /限红[:：]\s*([\d,]+)\s*~\s*[\d,]+/.exec(body);
  if (!limit || Number(limit[1].replace(/,/g, '')) !== amount) return;
  const remaining = amount === 10 ? /大\s+\d{1,2}\s+(\d{1,2})\s+玩法/.exec(body)?.[1]
    : /限红[:：]\s*20\s*~\s*[\d,]+\s+(\d{1,2})\s+\d+\s+局未出/.exec(body)?.[1];
  const before = balance(body);
  if (!remaining || Number(remaining) < 8 || Number(remaining) > 60 || !(before >= amount)) return;
  return { event, before };
}

// 虚拟列表会复用卡片。按视口内桌名判断翻页进度，不能只比较节点数或最后一个节点。
async function scrollTables(cards: Locator, name: Locator) {
  const viewport = (advance: boolean) => cards.evaluateAll((els, move) => {
    const shown = els.filter(el => {
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    });
    const labels = shown.map(el => el.textContent?.trim()).join('|');
    if (move) {
      const anchor = shown[0] ?? els[0];
      let host = anchor?.parentElement;
      while (host && !(host.scrollHeight > host.clientHeight && /auto|scroll/.test(getComputedStyle(host).overflowY))) {
        host = host.parentElement;
      }
      const list = host ?? document.scrollingElement;
      if (list && list.scrollHeight > list.clientHeight) {
        // 留一行重叠，防止略过刚渲染的桌台。
        list.scrollBy(0, Math.max(1, Math.min(list.clientHeight, innerHeight) * 0.68));
      } else els[els.length - 1]?.scrollIntoView({ block: 'center' });
    }
    return labels;
  }, advance);
  const deadline = Date.now() + 90_000;
  let stalled = 0;
  while (!await name.count() && Date.now() < deadline && stalled < 3) {
    const before = await viewport(true);
    const moved = await expect.poll(async () => !!await name.count() || await viewport(false) !== before,
      { intervals: [120, 250, 500], timeout: 2200 }).toBe(true).then(() => true, () => false);
    stalled = moved ? 0 : stalled + 1;
  }
}

async function chooseTable(f: Frame, amount: number) {
  const title = text(f, '请选择游戏');
  const cards = f.locator('.table-name:visible');
  const name = cards.filter({ hasText: tableName(amount) });
  const menu = f.locator('.selectTopRight:visible').getByText('全部游戏', { exact: true });
  const inGames = async () => !!await title.count() || !!await menu.count() || !!await f.locator('.game .table-name:visible').count();
  // 历史只用于快速找到同一桌。游戏列表已打开或筛选弹层已出现时不再切换。
  if (!await name.count() && !await inGames()) {
    const nav = f.locator('.nav > *:visible');
    await nav.filter({ hasText: /^历史$/ }).click();
    await name.first().waitFor({ timeout: 2000 }).catch(() => {});
    if (!await name.count()) await nav.filter({ hasText: /^游戏$/ }).click();
  }
  if (!await name.count()) {
    await expect.poll(inGames,
      { timeout: 10000, message: '真人游戏列表未加载' }).toBe(true);
  }
  if (!await title.count() && !await name.count() && await menu.count() === 1) {
    await menu.click();
    await title.waitFor({ timeout: 5000 });
  }
  if (await title.count()) {
    // 筛选栏和弹层都有「全部厅」「全部游戏」。只在标题与确认按钮所在的弹层内操作。
    const sheet = title.locator('xpath=ancestor::*[.//*[normalize-space(.)="确定"]][1]');
    await expect(sheet).toHaveCount(1);
    requireSafe(!await sheet.locator('.nav:visible,.table-name:visible').count(), '无法区分真人筛选弹层和大厅');
    await sheet.getByText('全部厅', { exact: true }).filter({ visible: true }).click();
    const wheel = sheet.getByText(/^(?:幸运)?轮盘(?:\s*[(（]\d+[)）])?$/).filter({ visible: true });
    const all = sheet.getByText(/^全部游戏(?:\s*[(（]\d+[)）])?$/).filter({ visible: true });
    if (amount === 10 && await wheel.count() === 1) await wheel.click();
    else await all.click();
    await sheet.getByText('确定', { exact: true }).filter({ visible: true }).click();
    await title.waitFor({ state: 'hidden' });
  }
  await cards.first().waitFor({ timeout: 10000 });
  await scrollTables(cards, name);
  requireSafe(await name.count() === 1, '真人指定桌台缺失或重复');
  await name.click({ timeout: 5000 });
}

async function table(page: Page, amount: number) {
  let frame: Frame | undefined;
  await expect.poll(async () => {
    const matches: Frame[] = [];
    for (const f of page.frames().slice(1)) {
      if (await f.locator('.nav .name-text:visible,.bet-panel-content-item:visible').count()) matches.push(f);
    }
    frame = matches.length === 1 ? matches[0] : undefined;
    return !!frame;
  }, { timeout: 15000, message: '真人大厅未加载' }).toBe(true);
  const f = frame!;
  const current = round(await read(f));
  if (!current?.startsWith(prefix(amount))) {
    if (current) await text(f, '返回').click();
    await chooseTable(f, amount);
  }
  const guide = f.locator('.slideGuid-btn:visible').filter({ hasText: /^我知道了$/ });
  const correct = async () => !!round(await read(f))?.startsWith(prefix(amount)) &&
    !!await f.locator('.bet-panel-content-item:visible').count();
  await expect.poll(async () => await guide.isVisible() || await correct(), { timeout: 15000 }).toBe(true);
  if (await guide.isVisible()) await guide.click();
  await expect.poll(correct, { timeout: 15000, message: '真人目标桌台局号或投注面板不符' }).toBe(true);
  return f;
}

// 只进指定桌台并确认局号，不选筹码、不点击投注区域。
export async function prepareF08(page: Page): Promise<Frame> {
  return table(page, 10);
}

export async function playLive(ctx: PlayContext): Promise<Receipt> {
  const { amount, previous, venue } = ctx;
  requireSafe(venue === 'EB真人' && (amount === 10 || (amount === 20 && previous.length === 1)), '桌台授权不符');
  const f = await table(ctx.page, amount);
  const wheel = amount === 10;
  const active = f.locator(wheel ? '.one-chip-item .chip-item.Common_PZ_ChIp10:visible' :
    '.chip-item.active.Common_PZ_ChIp20:visible');
  const target = wheel ? f.locator('li.bet-panel-content-item.id_6155:not(.disabled):visible').filter({ hasText: /^红$/ })
    : f.locator('li.bet-panel-content-item-3002:not(.disabled):visible');
  if (!await active.isVisible()) {
    if (wheel) {
      await f.locator('.one-chip-item:visible').click();
      await f.locator('.chips-area-content .Common_PZ_ChIp10:visible').click();
    } else await f.locator('.chip-item.Common_PZ_ChIp20:visible').click();
  }
  await expect(active).toHaveCount(1);
  async function ready() {
    const state = availableRound(await read(f), amount);
    if (!state || previous.some(a => a.event === state.event) || !await active.isVisible() ||
        await target.count() !== 1 || await f.locator('.bet-panel-content-item .chip-item:visible').count()) return;
    if (!wheel) {
      const slots = await f.locator('li.bet-panel-content-item-3002:visible,li.bet-panel-content-item-3003:visible,li.bet-panel-content-item-3001:visible')
        .evaluateAll(els => els.sort((a,b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
          .map(el => /item-(300\d)/.exec(el.className)?.[1]));
      if (slots.join(',') !== '3002,3003,3001') return;
    }
    return state;
  }
  await expect.poll(async () => !!await ready(), { timeout: 100000, message: '桌台局号、限红、筹码、倒计时或单项不满足' }).toBe(true);
  await target.click({ trial: true, timeout: 2500 });
  const state = await ready();
  requireSafe(state, '桌台条件已改变');
  await ctx.shot('cp-4-1-table');
  const now = await ready();
  requireSafe(now?.event === state.event && now.before === state.before, '已换局或余额变化，未提交');
  // 上一局可能延迟派彩。余额与上一局结算后不一致时不再投。
  const last = previous.at(-1);
  requireSafe(last?.after === undefined || last.after === state.before, '真人余额与上一局结算后不符，未提交');
  await ctx.submit({ event: state.event }, () => target.click({ timeout: 1200 }));
  await expect.poll(async () => {
    const body = await read(f);
    return round(body) === state.event && body.includes('下注成功') &&
      Math.round((state.before - balance(body)) * 100) === amount * 100;
  }, { intervals: [80, 150, 300], timeout: 6000, message: '未确认真人受理和扣款，请查原单' }).toBe(true);
  await ctx.shot('cp-4-2-debit');
  // 等到下一局再读余额。禁止在同一局重新点击，未核清派奖不进入下一笔。
  await expect.poll(async () => {
    const id = round(await read(f));
    return !!id && id !== state.event && id.startsWith(state.event.slice(0, 4));
  }, { timeout: 120000, message: '尚未观察到换局，请复核真人投注记录' }).toBe(true);
  let after = NaN;
  let stable = 0;
  await expect.poll(async () => {
    const current = balance(await read(f));
    stable = Number.isFinite(current) && current === after ? stable + 1 : 0;
    after = current;
    return stable;
  }, { intervals: [500, 900, 1300], timeout: 12000, message: '真人换局后余额未稳定' }).toBeGreaterThanOrEqual(2);
  const payout = Math.round((after - state.before + amount) * 100) / 100;
  requireSafe([0, amount, amount * 2].includes(payout), '真人结算余额有未解释的变动');
  await ctx.shot('cp-4-2-settled');
  return { ...state, after, payout };
}
