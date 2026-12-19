// S4 · OP 彩票（竞速秒秒彩）。场馆页在 iframe 内，定位依据见 scenario.md。
// 一次调用只允许产生一条尝试。开奖弹窗的首次「开始」归属同一次尝试。
import { expect, type FrameLocator } from '@playwright/test';
import type { PlayContext, Receipt } from './model';

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error('OP 彩票 · ' + reason);
}

const compact = (text: string) => text.replace(/\s+/g, '');
const units = (value: number) => Math.round(value * 10000);
const ticketButton = '.quick-bet.confirm:not(.disabled):visible';

async function balance(game: FrameLocator) {
  const text = compact(await game.locator('.balance:visible').innerText());
  const amount = /^余额[￥¥](\d+(?:,\d{3})*(?:\.\d{1,4})?)$/.exec(text);
  check(amount, '无法识别场馆余额');
  return Number(amount[1].replace(/,/g, ''));
}

async function openBoard(game: FrameLocator) {
  // 上一笔在「资金记录」结束，使用场馆内返回键，不能再次从平台进场。
  if (await game.locator('.page-gamerecord:visible').isVisible()) {
    await game.locator('.nav-back:visible').click();
  }
  const board = game.locator('.quick-bet.confirm:visible');
  // 页面里另有隐藏的同名文字
  const home = game.getByText('经典彩票', { exact: true }).filter({ visible: true });
  await home.or(board).first().waitFor({ state: 'visible' });
  if (await home.count()) {
    await game.getByText('即开彩', { exact: true }).filter({ visible: true }).click();
    // 推荐区还会重复同一彩种，录制取即开彩首个同名条目，进入后再核对玩法。
    await game.locator('p.name:visible').filter({ hasText: /^竞速秒秒彩$/ }).first().click();
  }
  await game.locator('.name.da:visible').waitFor();
  if (await game.getByText('单期盈利上限', { exact: true }).isVisible()) {
    await game.locator('div.btn:visible').filter({ hasText: /^知道了$/ }).click();
  }
  await board.waitFor();
  check(await game.locator('.slotMachine:visible,.bet-item.selected:visible,.bet-ordermodal:visible').count() === 0,
    '存在旧选择或开奖弹窗，停止操作');
  check(await game.locator('.quick-bet.confirm.disabled:visible').count() === 1, '无法确认初始未选注状态');
}

// 转场、动画及异步赔率更新时均重新读取页面，不能只检查默认筹码。
async function checkPreview(game: FrameLocator, side: string, amount: number, before: number, starting: boolean) {
  const text = compact(await game.locator('body').innerText());
  const totals = [...text.matchAll(/(\d+)注[,，](\d+(?:\.\d+)?)元/g)];
  check(text.includes('竞速秒秒彩投注即开动画开启') && text.includes('双面盘') &&
    !/再来一次|追号中|连续开奖中/.test(text), '彩种、单次模式或开奖方式不符');
  check(totals.length === 1 && totals[0][1] === '1' && Number(totals[0][2]) === amount, '注数或总额不符');
  const selected = game.locator('.bet-item.selected:visible');
  check(await selected.count() === 1 && await selected.getByText(side, { exact: true }).count() === 1 &&
    (await game.locator('.checkbox.active:visible').innerText()).trim() === '第一球', '必须仅选第一球的一个单项');
  check(Number(await game.locator('.money-item-wrap.active:visible').innerText()) === amount &&
    await balance(game) === before, '筹码或余额已变化');
  check(await game.locator('.slotMachine:visible').count() === Number(starting), '开奖弹窗状态已变化');
}

interface Settled {
  fullIssue: string;
  payout: number;
}

async function settledOrder(game: FrameLocator, issue: string, side: string, amount: number): Promise<Settled> {
  await game.locator('.quick-btn.recently-bill:visible').click();
  const modal = game.locator('.bet-ordermodal:visible');
  await modal.locator('.ordermodal-title').filter({ hasText: /^已结注单$/ }).click();
  const rows = modal.locator('.ordermodal-ul li');
  // 轮播区域有屏外副本。只接受内容一致的当期注单，后续按唯一的详情记录和账变再核对。
  await expect.poll(async () => (await rows.allInnerTexts()).some(row => compact(row).includes('-' + issue + '期')),
    { timeout: 15000, message: '未找到当前期已结注单' }).toBe(true);
  const matches = [...new Set((await rows.allInnerTexts()).map(compact).filter(row => row.includes('-' + issue + '期')))];
  check(matches.length === 1, '当期注单不唯一');
  const row = /^竞速秒秒彩第(\d{8}-\d+)期第一球大小-([大小])投注金额(\d+(?:\.\d+)?)(?:未中奖|中奖(\d+(?:\.\d+)?)元)$/.exec(matches[0]);
  check(row && row[2] === side && Number(row[3]) === amount, '已结注单的玩法、金额或结果不符');
  return { fullIssue: row[1], payout: Number(row[4] ?? 0) };
}

async function detail(game: FrameLocator, order: Settled, side: string, amount: number, started: number) {
  await game.locator('.ordermodal-gobet:visible').filter({ hasText: /^投注记录$/ }).click();
  const issue = '第' + order.fullIssue + '期';
  await game.locator('.record-list span:visible').filter({ hasText: new RegExp('^' + issue + '$') }).click();
  await game.getByText('投注详情', { exact: true }).waitFor();
  // 页面先渲染空模板。等明细加载完成，订单号在页面内只截取尾号，无原始明细截图。
  const body = game.locator('body');
  await expect.poll(() => body.evaluate(el => /状态[:：]\s*(?:已|未)中奖/.test((el as HTMLElement).innerText)),
    { timeout: 10000, message: '投注详情未完成结算' }).toBe(true);
  const text = await body.evaluate(el => (el as HTMLElement).innerText.replace(/\s+/g, '')
    .replace(/订单编号[:：]\d+(\d{6})复制/, '订单编号：$1复制'));
  const ticket = /订单编号[:：](\d{6})复制/.exec(text)?.[1];
  const stamp = /投注时间[:：](\d{4}-\d{2}-\d{2})(\d\d:\d\d:\d\d)\(GMT\+8\)/.exec(text);
  const stake = /投注金额[:：](\d+(?:\.\d+)?)元/.exec(text);
  const bonus = /奖金[:：](?:\/|(\d+(?:\.\d+)?)元)状态[:：](已中奖|未中奖)/.exec(text);
  check(stamp && ticket && text.includes('竞速秒秒彩' + issue) && text.includes('是否追号：否') &&
    text.includes('玩法：第一球大小投注内容：' + side) && Number(stake?.[1]) === amount &&
    bonus && Number(bonus[1] ?? 0) === order.payout && (bonus[2] === '已中奖') === (order.payout > 0),
    '当期明细、受理结果、未追号状态或奖金不符');
  const placedAt = Date.parse(stamp[1] + 'T' + stamp[2] + '+08:00');
  check(placedAt >= started - 5000 && placedAt <= Date.now() + 5000, '投注时间不属于本次操作');
  await game.locator('.van-nav-bar__left:visible').click();
  return { ticket, placedAt };
}

function ledgerMatches(text: string, receipt: Receipt, amount: number) {
  const entries = [...text.matchAll(/(\d{4}-\d\d-\d\d)\s+(\d\d:\d\d:\d\d)\s*竞速秒秒彩\s*(派奖|投注扣款)\s*([+-]\d+(?:\.\d+)?)元\s*账变后金额[:：]\s*([\d,]+(?:\.\d+)?)/g)]
    .map(m => ({ at: Date.parse(m[1] + 'T' + m[2] + '+08:00'), type: m[3],
      delta: Number(m[4]), balance: Number(m[5].replace(/,/g, '')) }))
    .filter(e => e.at === receipt.placedAt);
  const debit = entries.filter(e => e.type === '投注扣款');
  const won = entries.filter(e => e.type === '派奖');
  return debit.length === 1 && debit[0].delta === -amount &&
    units(debit[0].balance) === units(receipt.before) - units(amount) &&
    (receipt.payout ? won.length === 1 && won[0].delta === receipt.payout &&
      units(won[0].balance) === units(receipt.after) : !won.length) &&
    units(receipt.after) === units(receipt.before) - units(amount) + units(receipt.payout ?? 0);
}

export async function playLottery(ctx: PlayContext): Promise<Receipt> {
  const { page, venue, amount, previous, shot } = ctx;
  check(venue === 'OP彩票' && amount === 1, '仅支持已核实的竞速秒秒彩单注 1 元');
  check(!previous.some(a => a.status === 'pending'), '上笔仍待核');
  const game = page.frameLocator('iframe.game:visible');
  await openBoard(game);
  const before = await balance(game);
  check(before >= amount, '余额不足');
  const issueText = game.locator('h6.info-text:visible');
  const lastIssue = (await issueText.allInnerTexts()).join('').trim();
  const side = previous.length % 2 ? '小' : '大';
  await game.locator(side === '小' ? '.name.xiao:visible' : '.name.da:visible')
    .filter({ hasText: new RegExp('^' + side + '$') }).click();
  const confirm = game.locator(ticketButton).filter({ hasText: /^立即投注$/ });
  await confirm.waitFor();
  await checkPreview(game, side, amount, before, false);
  await shot('cp-4-1-preview');
  const event = '竞速秒秒彩';
  await checkPreview(game, side, amount, before, false);
  await ctx.submit({ event, before }, () => confirm.click());

  const firstStart = game.locator('.slotMachine.no-lkCombo:visible .new-btn-start:visible');
  await firstStart.waitFor({ timeout: 8000 });
  await checkPreview(game, side, amount, before, true);
  await shot('cp-4-1-start');
  await checkPreview(game, side, amount, before, true);
  const started = Date.now();
  await ctx.startOnce(() => firstStart.click());

  // 期号可能比余额晚更新，必须同时看到新期号和选择清空，避免拿上一期结果。
  await expect.poll(async () => {
    const issue = (await issueText.allInnerTexts()).join('').trim();
    return /^\d+期$/.test(issue) && issue !== lastIssue &&
      await game.locator('.bet-item.selected:visible,.new-btn-start:visible').count() === 0;
  }, { timeout: 20000, message: '本次开奖状态未确认，请仅查单' }).toBe(true);
  const issue = (await issueText.innerText()).trim().slice(0, -1);
  check(!previous.some(a => a.issue === issue), '重复期号');
  const close = game.locator('.slotMachine.no-lkCombo:visible .close-btn:visible');
  if (await close.isVisible()) await close.click();
  const order = await settledOrder(game, issue, side, amount);
  const after = await balance(game);
  await shot('cp-4-1-settled');
  const { ticket, placedAt } = await detail(game, order, side, amount, started);
  check(!previous.some(a => a.ticket === ticket), '重复订单尾号，待核对');
  const receipt = { before, after, payout: order.payout, issue, ticket, placedAt, event };
  await game.getByRole('tab', { name: '资金记录', exact: true }).click();
  await expect.poll(async () => ledgerMatches(await game.locator('body').innerText(), receipt, amount),
    { timeout: 12000, message: '未能逐笔核对场馆扣款、同秒派奖和余额' }).toBe(true);
  await shot('cp-4-2-ledger');
  return receipt;
}
