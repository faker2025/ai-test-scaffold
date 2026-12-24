import { expect, type Page } from '@playwright/test';
import { setTimeout as delay } from 'node:timers/promises';
import { units } from '../娱乐场馆游戏投注与资金对账/accounting';
import { localDay, requireSafe } from '../娱乐场馆游戏投注与资金对账/run';
import type { Kind, Leg, Provider, Slip } from './model';
import type { SportsLedger } from './ledger';

const tabs = (p: Page) => p.locator('[data-guide=bet-tabs]:visible');
const actions = (p: Page) => p.locator('[data-guide=bet-actions]:visible');
const providerTab = (p: Page, provider: Provider) => p.getByRole('tab', { name: provider, exact: true });
const overlay = (p: Page) => p.locator('body > div[draggable=false]:visible').filter({ hasText: /^\d+$/ });
const early = (p: Page) => p.getByText('早盘', { exact: true }).filter({ visible: true });
const upgrading = (p: Page) => p.getByText(/^OP7\s*场馆升级中$/).filter({ visible: true });
const lines = (s: string) => s.split('\n').map(v => v.trim()).filter(Boolean);
const compact = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');
const money = (s: string) => {
  requireSafe(/^(?:\d+|\d{1,3}(?:,\d{3})+)\.\d\d$/.test(s.trim()), '体育余额格式不明确');
  return Number(s.trim().replace(/,/g, ''));
};

export async function enterSports(page: Page) {
  for (const [title, action] of [['新手指引', '跳过'], ['更详细的体育投注介绍', '不需要']]) {
    const dlg = page.getByRole('dialog', { name: title, exact: true });
    await page.addLocatorHandler(dlg, async () => dlg.getByRole('button', { name: action, exact: true }).click());
  }
  const bottom = page.locator('button[data-id="sports"][data-guide="bottom-tab-sports"]');
  await expect(bottom).toHaveText('体育');
  await bottom.click();
  try {
    await expect(early(page)).toBeVisible({ timeout: 45000 });
  } catch (err) {
    if (await upgrading(page).count() === 1) throw Error('体育入口显示场馆升级中，未加载早盘');
    throw err;
  }
}

// 仅用于预检的独立观察。默认 OP 未就绪时不推断 EB 的状态，不走任何选赛或提交逻辑。
export async function inspectEbDuringUpgrade(page: Page) {
  if (await upgrading(page).count() !== 1 || await early(page).count() ||
      await tabs(page).count() || await overlay(page).count() ||
      await providerTab(page, 'OP').getAttribute('aria-selected') !== 'true') return;
  const eb = providerTab(page, 'EB');
  await eb.click();
  await expect(eb).toHaveAttribute('aria-selected', 'true');
  // 切换后可先显示余额 0 和占位行。等实际盘口和余额稳定，不能把首屏骨架当作可投注。
  let last: number | undefined;
  let loaded = false;
  const deadline = Date.now() + 20_000;
  while (!loaded && Date.now() < deadline) {
    await delay(750);
    if (await early(page).count() !== 1 || !await choices(page).count()) {
      last = undefined;
      continue;
    }
    const current = await topBalance(page);
    loaded = current > 0 && current === last;
    last = current;
  }
  await expect(eb).toHaveAttribute('aria-selected', 'true');
  if (loaded) return 'EB 已选中，早盘入口可见，有可选盘口，余额 ' + last + '，未试填或提交';
  if (await early(page).count() === 1) return 'EB 已选中，早盘入口可见，盘口或余额未核实';
  return await upgrading(page).count() === 1 ? 'EB 已选中，仍显示场馆升级中，未加载早盘' :
    'EB 已选中，未看到早盘，原因待核';
}

async function topBalance(page: Page) {
  const header = providerTab(page, 'OP').locator('xpath=ancestor::section[1]/..');
  return money(await header.getByRole('button', { name: /^[\d,]+\.\d\d$/ }).innerText({ timeout: 4000 }));
}

// 只在「大小」标题的同一列找选项。半场大小、角球和不可用的盘不参与选择。
function choices(page: Page) {
  return page.getByText('大小', { exact: true }).filter({ visible: true }).locator('..')
    .locator('button[aria-pressed=false][aria-label^="大 "]:visible:not([disabled])');
}

/** floor 为允许的最低余额。切换场馆后低于它时继续等待，到时仍偏低就返回实际值，由调用方停止 */
export async function openProvider(page: Page, provider: Provider, amount: number, floor = 0, waitMs = 30_000) {
  const tab = providerTab(page, provider);
  if (await tab.getAttribute('aria-selected') !== 'true') {
    // 进体育页会先往当前场馆自动转入，没转完就切走，另一家的余额会停在 0。等不到也照常切换，由下面的余额检查把关
    let prior = -1;
    await expect.poll(async () => {
      const value = await topBalance(page), steady = value >= amount && value === prior;
      prior = value;
      return steady;
    }, { timeout: waitMs }).toBe(true).catch(() => {});
    await tab.click();
  }
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await early(page).click();
  const football = page.getByText('足球', { exact: true }).filter({ visible: true });
  await expect(football, '早盘里没有找到「足球」').toHaveCount(1);
  await football.click();
  await expect(choices(page).first(), '等了 45 秒，' + provider + ' 早盘足球没有出现可选的「大小」盘口').toBeVisible({ timeout: 45000 });
  await choices(page).first().click({ trial: true });
  requireSafe(!await tabs(page).count() && !await overlay(page).count(), '发现已有选择，不清空未知草稿');
  requireSafe(!/一键投注|快速投注|极速投注/.test(await page.locator('body').innerText()), '需先复核快捷投注模式');
  // 首屏曾短暂显示 0.00，等待连续两次稳定读数，不触碰「一键转入」。
  let last = -1;
  await expect.poll(async () => {
    const value = await topBalance(page);
    const ready = value >= Math.max(amount, floor) && last === value;
    last = value;
    return ready;
  }, { timeout: waitMs, message: '体育余额未稳定或不足' }).toBe(true).catch(err => {
    requireSafe(last < 0 || last >= amount, '体育余额 ' + last + ' 元，不够投注 ' + amount + ' 元');
    if (last < amount || last >= floor) throw err;
  });
  return last;
}

function pairKey(leg: Leg) { return [compact(leg.home), compact(leg.away)].sort().join('|'); }

async function choose(page: Page, used: Leg[]) {
  const choicesNow = choices(page);
  for (let i = 0; i < Math.min(10, await choicesNow.count()); i++) {
    const button = choicesNow.nth(i);
    const market = await button.evaluate(el => {
      for (let node = el.parentElement; node && node.tagName !== 'BODY'; node = node.parentElement) {
        const parts = node.innerText.trim().split('\n').map(v => v.trim()).filter(Boolean);
        // 早盘的左侧为开赛日期、可选玩法数量、主客队。滚球展示半场或计时，不接受。
        if (/^\d\d-\d\d \d\d:\d\d$/.test(parts[0]) && /^\d+$/.test(parts[1]) && parts[4] === '让球') {
          return { home: parts[2], away: parts[3], label: el.getAttribute('aria-label') };
        }
      }
    });
    const parsed = /^(大 \d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)?) (\d+\.\d+)$/.exec(market?.label ?? '');
    if (!market || !parsed || Number(parsed[2]) <= 1) continue;
    const leg = { home: market.home, away: market.away, pick: parsed[1], odds: parsed[2] };
    if (!leg.home || !leg.away || leg.home === leg.away || used.some(a => pairKey(a) === pairKey(leg))) continue;
    await expect(button).toHaveAttribute('aria-label', market.label!);
    await button.click({ timeout: 5000 });
    return leg;
  }
  throw Error('早盘没有足够的独立赛事或比赛结构发生变化，未提交');
}

async function openSlip(page: Page, count: number) {
  const badge = overlay(page).filter({ hasText: new RegExp('^' + count + '$') });
  await expect(tabs(page).or(badge).first()).toBeVisible({ timeout: 10000 });
  if (!await tabs(page).isVisible()) await badge.click();
  await expect(tabs(page)).toBeVisible();
}

const panel = (page: Page, kind: Kind) => page.locator(kind === 'single' ?
  '[data-desc="h5单关投注面板"]:visible' : '[data-desc="h5串关投注面板"]:visible');

const autoAccept = /自动\s*接受[^。\n]{0,12}(?:赔率|变价)/;

async function checkAutoAccept(page: Page, kind: Kind) {
  // 底栏可能独立于选项面板。仅检查本张草稿，不能用「设置为默认金额」的开关推断赔率设置。
  const footer = actions(page).locator('xpath=parent::*[not(self::body) and not(self::html)]');
  const scope = panel(page, kind).or(footer).or(actions(page));
  const settings = scope.getByText(autoAccept)
    .or(scope.getByRole('checkbox', { name: autoAccept }))
    .or(scope.getByRole('switch', { name: autoAccept })).filter({ visible: true });
  const off = await settings.evaluateAll(items => items.every(item => {
    const control = item.closest('label')?.control ?? item.closest('input[type=checkbox],[aria-checked]');
    if (control instanceof HTMLInputElement && control.type === 'checkbox') {
      return !control.checked && !control.indeterminate && !['true', 'mixed'].includes(control.getAttribute('aria-checked') ?? '');
    }
    return control?.getAttribute('aria-checked') === 'false';
  }));
  requireSafe(off, '自动接受赔率已开启或状态不明，未提交，不自动修改设置');
}

export function verifyLegs(text: string, slip: Slip) {
  const parts = lines(text), starts = parts.flatMap((s,i) => s === '[欧洲盘]' ? [i] : []);
  const size = slip.kind === 'single' ? 1 : 2;
  requireSafe(slip.legs.length === size && starts.length === size &&
    new Set(slip.legs.map(pairKey)).size === size, '注单场次或独立比赛数量不符');
  const blocks = starts.map((i, n) => parts.slice(i - 1, starts[n + 1] ? starts[n + 1] - 1 : undefined));
  for (const leg of slip.legs) {
    const matches = blocks.filter(block => block[0] === (slip.provider === 'OP' ? '大/小' : '全场大小') &&
      block[2] === '@' && block[3] === leg.odds && block[5] === leg.pick &&
      compact(block[6] ?? '') === compact(leg.home + ' VS ' + leg.away));
    requireSafe(matches.length === 1, '面板对阵、方向、盘口或赔率不符，停止操作');
  }
  const status = text.replace(/自动\s*接受(?:所有)?赔率变(?:化|动)/g, '');
  requireSafe(!/封盘|赔率变|已关闭|暂停投注|不支持串关|赛事冲突/.test(status), '选项不可用或变价');
}

function amountBox(page: Page, kind: Kind) {
  return panel(page, kind).locator(kind === 'single' ? '[data-guide=bet-single-input]' : '[data-guide=bet-parlay-list]');
}

const submitButton = (p: Page) => actions(p).getByRole('button', { name: /^投注\s*可返还\s*[\d,.]+$/ });

async function checkDraft(page: Page, slip: Slip, before: number) {
  const { kind, provider, amount } = slip;
  requireSafe(Number.isInteger(amount) && amount >= 1 && amount <= 10 && before >= amount, '整张金额超限或余额不足');
  await expect(providerTab(page, provider)).toHaveAttribute('aria-selected', 'true');
  const tabText = lines(await tabs(page).innerText());
  requireSafe(money(tabText.at(-1)!) === before && await topBalance(page) === before, '面板余额与体育页余额不符');
  const content = await panel(page, kind).innerText();
  verifyLegs(content, slip);
  const box = lines(await amountBox(page, kind).innerText());
  if (kind === 'double') {
    requireSafe(box.length === 4 && compact(box[0]) === '2串1' && /^@\d+(\.\d+)?$/.test(box[1]) &&
      box[2] === '1x' && box[3] === String(amount), '须为两场、一个组合且本金只计一次');
    const sum = /总本金[:：]\s*([\d,.]+)/.exec(await actions(page).locator('..').innerText());
    requireSafe(sum && money(sum[1]) === amount, '串关总本金与整张金额不符');
  } else {
    requireSafe(box[0] === String(amount) && box.slice(1).every(v => v === '预约'), '单关金额或预约状态异常');
  }
  requireSafe(await submitButton(page).count() === 1 && await submitButton(page).isEnabled(), '投注按钮未就绪或要求接受变价');
  await checkAutoAccept(page, kind);
}

export async function prepare(page: Page, provider: Provider, kind: Kind, amount: number, before: number): Promise<Slip> {
  requireSafe(Number.isInteger(amount) && amount > 0 && amount <= 10 && before >= amount, '整张本金超限或余额不足');
  await expect(providerTab(page, provider)).toHaveAttribute('aria-selected', 'true');
  requireSafe(!await tabs(page).count() && !await overlay(page).count(), '原有草稿尚未清除');
  const legs = [await choose(page, [])];
  await openSlip(page, 1);
  const target = panel(page, kind);
  if (!await target.isVisible()) {
    await tabs(page).getByText(kind === 'double' ? '串关' : '单关', { exact: true }).click();
  }
  await expect(target).toBeVisible();
  if (kind === 'double') {
    await target.getByRole('button', { name: '添加赛事', exact: true }).click();
    await expect(tabs(page)).toBeHidden();
    legs.push(await choose(page, legs));
    await openSlip(page, 2);
    await expect(target).toBeVisible();
  }
  const slip = { provider, kind, amount, legs };
  const box = amountBox(page, kind);
  const limit = box.getByText(/^限额\s*[\d,.]+\s*[~～-]\s*[\d,.]+$/);
  await expect(limit, '未取得唯一限额或有预填金额').toBeVisible({ timeout: 15000 });
  const bounds = (await limit.innerText()).replace(/,/g, '').match(/\d+(?:\.\d+)?/g);
  requireSafe(bounds?.length === 2 && amount >= Number(bounds[0]) && amount <= Number(bounds[1]), '金额不满足页面限额，不自动提额');
  verifyLegs(await target.innerText(), slip);
  if (kind === 'double') await limit.locator('..').click();
  const pad = target.getByText('MAX', { exact: true })
    .locator('xpath=ancestor::*[.//*[normalize-space(.)="0"] and .//*[normalize-space(.)="1"]][1]');
  for (const digit of String(amount)) await pad.getByText(digit, { exact: true }).click({ timeout: 5000 });
  await expect(submitButton(page)).toBeEnabled({ timeout: 8000 });
  await checkDraft(page, slip, before);
  return slip;
}

// 预检只能清掉当前脚本新建且核实过的草稿。没有提交回调。
export async function clearDraft(page: Page, slip: Slip, before: number) {
  await checkDraft(page, slip, before);
  await actions(page).getByRole('button', { name: '清除', exact: true }).click();
  await expect(tabs(page)).toBeHidden();
  await expect(overlay(page)).toHaveCount(0);
  requireSafe(await topBalance(page) === before, '预检期间余额变化，停止后续操作');
}

// 单关回执有逐场欧洲盘，折叠的串关回执只展示组合赔率，不能拿它与逐场赔率比较。
function verifyReceiptOdds(text: string, slip: Slip) {
  const note = autoAccept.test(text) ? '回执显示自动接受赔率提示。' : '';
  const details = text.normalize('NFKC').split('[欧洲盘]').slice(1);
  if (!details.length) return note + '回执未展示逐场欧洲盘，待后台逐场核实';
  requireSafe(details.length === slip.legs.length, '回执逐场明细数量异常，停止后续提交');
  for (const leg of slip.legs) {
    const matches = details.filter(s => lines(s).some(line => compact(line) === compact(leg.home + ' VS ' + leg.away)));
    requireSafe(matches.length === 1, '回执对阵不符或重复，停止后续提交');
    const price = /^\s*@\s*(\d+\.\d+)(?=\s|$)/.exec(matches[0]);
    requireSafe(price && Number(price[1]) === Number(leg.odds), '回执逐场赔率不符或无法识别，停止后续提交');
  }
  return note + '回执逐场赔率与提交前一致，待后台复核';
}

// 只关闭已成功的结果层。不点「保留选项继续投注」，也不处理变价或二次提交弹窗。
export async function closeReceipt(page: Page, slip: Slip, capture: () => Promise<void>) {
  // 串关的标题与组合明细各有一处「投注成功」。以回执内唯一的一对操作定位。
  const keep = page.getByText('保留选项继续投注', { exact: true }).filter({ visible: true });
  const receipt = keep.locator('xpath=ancestor::*[not(self::body) and not(self::html) and .//*[normalize-space(.)="确认"] and .//*[normalize-space(.)="投注成功"]][1]');
  await expect(receipt, '未取得投注成功回执，停止后续提交').toBeVisible({ timeout: 30000 });
  await expect(receipt).not.toContainText(/投注确认中|接受变价|投注失败/);
  await capture();
  const result = verifyReceiptOdds(await receipt.innerText(), slip);
  const ok = receipt.getByText('确认', { exact: true });
  await expect(ok).toHaveCount(1);
  await ok.click({ timeout: 5000 });
  await expect(keep).toBeHidden();
  await expect(overlay(page)).toHaveCount(0);
  await expect(tabs(page)).toHaveCount(0);
  return result;
}

// 仅供已授权的 UAT 轮次。先记待核再单击，未知确认弹窗、变价或超时都不能自动重试。
export async function submitOnce(page: Page, slip: Slip, before: number, ledger: SportsLedger, run: string) {
  const button = submitButton(page);
  await button.click({ trial: true, timeout: 4000 });
  await checkDraft(page, slip, before);
  const expected = units(before) - units(slip.amount);
  requireSafe(run.slice(0, 8) === localDay().replaceAll('-', ''), '已跨日，停止提交并只查原单');
  ledger.begin(slip, before);
  await button.click({ timeout: 3000 });
  await expect(tabs(page), '提交后仍在注单面板，须核实受理结果').toBeHidden({ timeout: 30000 });
  await expect.poll(async () => units(await topBalance(page)),
    { timeout: 30000, message: '未取得整张扣款证据，不再提交' }).toBe(expected);
  const after = await topBalance(page);
  ledger.accept(after);
  return after;
}
