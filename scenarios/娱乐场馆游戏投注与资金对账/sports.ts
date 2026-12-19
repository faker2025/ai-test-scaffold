// S4 的三种早盘。只读取当前页面的赛事和金额，不重放旧坐标、赛事或单号。
import { expect, type Frame, type Locator } from '@playwright/test';
import { policyAllowed, type PlayContext, type Receipt } from './model';
import { ebSubmission } from './eb-submit';
import { slotDisplayMatches } from './accounting';
import { readGameBalance } from './wallet';

type Sport = 'OP体育' | 'EB体育' | 'OP电竞';
type Match = { event: string; starts: number; pick: Locator };
const compact = (s: string) => s.replace(/\s+/g, '').toLowerCase();
const num = (s?: string) => s ? Number(s.replace(/[,\s]/g, '')) : NaN;
const text = (f: Frame, word: string | RegExp) =>
  f.getByText(word, { exact: true }).filter({ visible: true });
const body = (f: Frame) => f.locator('body').innerText();
// H5 的部分早盘标签和金额键只处理触摸事件。提交手势独立识别。
async function choose(f: Frame, target: Locator) {
  if (await f.evaluate(() => navigator.maxTouchPoints > 0)) await target.tap({timeout: 5000});
  else await target.click({timeout: 5000});
}
const chineseTime = (iso: string) => Date.parse(iso.replace(' ', 'T') + '+08:00');

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

// 盘口仅显示月日。用北京时间推年，跨年只允许近期的赛程。
function kickoff(value: string, now: number) {
  const parts = /(\d{1,2})[月/-](\d{1,2})/.exec(value);
  const time = /\d{2}:\d{2}/.exec(value);
  if (!parts || !time) return NaN;
  const date = '-' + parts[1].padStart(2, '0') + '-' + parts[2].padStart(2, '0') + 'T' + time[0];
  const year = new Date(now + 8 * 3600000).getUTCFullYear();
  return [year, year + 1].map(y => chineseTime(y + date))
    .find(t => t > now && t - now < 32 * 86400000) ?? NaN;
}

const schedule = {
  OP体育: /\b\d{1,2}\/\d{1,2}\s+\d{2}:\d{2}\b/,
  EB体育: /\d{1,2}月\d{1,2}日\s*\d{2}:\d{2}\s*\(GMT\+8\)/,
  OP电竞: /\b\d{2}:\d{2}\s+\d{1,2}-\d{1,2}\b/,
};

// 每张卡片只取同一场的两支队伍和一个价格。遇到包含多场的外层节点即停。
function parseRow(s: Sport, value: string) {
  const lines = value.replace(schedule[s], m => '\n' + m.replace(/\s+/g, ' ') + '\n')
    .split(/[\n\t]/).map(l => l.trim()).filter(Boolean);
  const i = lines.findIndex(x => schedule[s].test(x));
  if (i < 0) return;
  let a: string, b: string, odds: string;
  if (s === 'OP电竞') {
    const vs = lines.findIndex(x => x.toLowerCase() === 'vs');
    if (vs < i + 3 || compact(lines[vs + 1] ?? '') !== '全局-获胜') return;
    a = lines[vs - 2];
    b = lines[vs + 3];
    odds = lines[vs - 1];
  } else {
    const market = lines.indexOf(s === 'EB体育' ? '主胜' : '让球', i + 1);
    if (market < 0 || lines.some(v => /滚球|串关/.test(v))) return;
    const teams = lines.slice(i + 1, market).filter(x => /\p{L}/u.test(x));
    if (teams.length !== 2) return;
    [a, b] = teams;
    odds = lines[market + (s === 'EB体育' ? 1 : 2)];
  }
  if (!a || !b || a === b || !/^\d{1,3}\.\d{2,3}$/.test(odds) || num(odds) <= 1) return;
  if ([a, b].some(v => v.length > 70 || !/\p{L}/u.test(v) || /[<>|@]|\d{7}|\.{3}/.test(v))) return;
  return { event: a + ' vs ' + b, odds };
}

async function findMatch(f: Frame, sport: Sport, used: Set<string>, day?: number): Promise<Match | undefined> {
  if (sport === 'EB体育' && day !== undefined && await f.locator('.match-container.zaopan:visible').count()) {
    // 联赛、时间和盘口分层显示。只取同一张早盘卡内的主胜格，不按整个列表中的数字猜测。
    const cells = f.locator('.match-container.zaopan .odd-column-item.is-standard .item-inner:visible')
      .filter({has: f.getByText('主胜', {exact:true})});
    for (let i = 0, n = Math.min(await cells.count(), 12); i < n; i++) {
      const pick = cells.nth(i);
      const content = await pick.evaluate(el => {
        for (let p = el.parentElement; p && !p.matches('body'); p = p.parentElement) {
          if (/月\d{1,2}日/.test(p.innerText) && /\d\d:\d\d/.test(p.innerText)) return p.innerText;
          if (p.matches('.match-container')) break;
        }
        return '';
      }, undefined, {timeout: 1000});
      if ((content.match(/\d\d:\d\d/g) ?? []).length !== 1) continue;
      const when = schedule.EB体育.exec(content)?.[0];
      if (!when) continue;
      const starts = kickoff(when, Date.now());
      const row = parseRow(sport, content);
      if (!row || used.has(compact(row.event)) || !(starts >= day && starts < day + 86400000)) continue;
      if (compact(await pick.innerText()) === '主胜' + row.odds) return {starts, event: row.event, pick};
    }
    return;
  }
  const times = text(f, /\d{2}:\d{2}/);
  const calendar = (await times.allInnerTexts()).slice(0, 20);
  for (const [i, value] of calendar.entries()) {
    if (!/\d{2}:\d{2}/.test(value)) continue;
    let card = times.nth(i);
    for (let level = 0; level < 8; level++) {
      card = card.locator('..');
      const content = await card.innerText({ timeout: 1000 });
      if ((content.match(/\d{2}:\d{2}/g) ?? []).length > 1) break;
      const when = schedule[sport].exec(content)?.[0];
      if (!when) continue;
      const starts = kickoff(when, Date.now());
      if (!Number.isFinite(starts)) break;
      if (day !== undefined && (starts < day || starts >= day + 86400000)) break;
      const row = parseRow(sport, content);
      if (!row) continue;
      if (used.has(compact(row.event))) break;
      const pick = card.getByText(row.odds, { exact: true }).filter({ visible: true });
      if (await pick.count() === 1) return { starts, event: row.event, pick };
      break;
    }
  }
}

// 第二笔开始时，先关闭上次已确认的回执或从只读注单页返回。
async function dismiss(f: Frame, marker: Locator, selector: string) {
  if (!await marker.isVisible()) return;
  let root = marker;
  for (let n = 0; n < 7; n++) {
    root = root.locator('..');
    if (await root.evaluate(e => /^(BODY|HTML)$/.test(e.tagName))) break;
    const button = root.locator(selector).filter({ visible: true });
    if (await button.count() !== 1 || !/^(关闭|返回|×)?$/.test((await button.innerText()).trim())) continue;
    await button.click();
    await expect(marker).toBeHidden();
    return;
  }
  throw new Error('上笔已核实，当前回执关闭或返回控件无法唯一确认');
}

// 相同文案也会出现在列表和隐藏的轮播页。只用当前可见导航行，兼容角标在文字前后。
const tabs = {
  OP体育: ['.match-type .ui-tabs-option', '.sport-type .sport-type-item'],
  EB体育: ['.main-menu-container-wap .m-menu-item', '.s-menu-container .sport-menu-item'],
  OP电竞: ['.van-tabs__nav .van-tab', ''],
};
async function navigation(f: Frame, sport: Sport, word: '早盘' | '足球') {
  const selector = tabs[sport][word === '早盘' ? 0 : 1];
  const controls = f.locator(selector).filter({ visible: true });
  if (await controls.count()) {
    const tab = controls.filter({ hasText: word === '早盘' ? /^\s*早盘[\s\d]*$/ : /^[\s\d+]*足球[\s\d+]*$/ });
    return await tab.count() === 1 ? tab : undefined;
  }
  const items = text(f, word === '早盘' ? /早盘/ : /足球/);
  const indices = await items.evaluateAll((nodes, label) => nodes.flatMap((el, i) => {
    const r = el.getBoundingClientRect();
    if (r.top < -1 || r.top > 215 || r.right <= 0 || r.left >= innerWidth) return [];
    const name = (el as HTMLElement).innerText.replace(/[\d+\s]/g, '');
    return name === label ? [i] : [];
  }), word);
  return indices.length === 1 ? items.nth(indices[0]) : undefined;
}

async function switchTab(f: Frame, sport: Sport, word: '早盘' | '足球') {
  await expect.poll(async () => !!await navigation(f, sport, word), {
    timeout: 10000, message: '无法唯一识别顶部' + word + '标签',
  }).toBe(true);
  const tab = await navigation(f, sport, word);
  check(tab, word + '标签不稳定');
  const active = sport === 'OP体育' ? /\bactive\b/ : sport === 'EB体育' ? /\bcurrent\b/ : /\bvan-tab--active\b/;
  if (word === '早盘' && await f.locator(tabs[sport][0]).count()) {
    if (active.test(await tab.getAttribute('class') ?? '')) return;
    await choose(f, tab);
    // EB 首屏仍在加载时会吃掉第一次导航。只重试标签，绝不重试赔率或投注。
    if (sport === 'EB体育' && !await expect(tab).toHaveClass(active, {timeout: 4000}).then(() => true, () => false)) {
      const retry = await navigation(f, sport, word);
      check(retry, 'EB 体育早盘导航不可用');
      if (!active.test(await retry.getAttribute('class') ?? '')) await choose(f, retry);
    }
    await expect(tab, sport + '早盘未选中').toHaveClass(active, { timeout: 9000 });
  } else await choose(f, tab);
}

async function selectMatch(f: Frame, sport: Sport, ctx: Pick<PlayContext, 'previous'>) {
  if (ctx.previous.length && sport === 'EB体育') {
    await dismiss(f, text(f, '注单已确认'), '[aria-label="关闭"],[title="关闭"],[class*="close" i]');
  }
  if (ctx.previous.length && sport === 'OP电竞') {
    await dismiss(f, text(f, '未结算'), '[aria-label="返回"],[title="返回"],[class*="back" i]');
  }
  await switchTab(f, sport, '早盘');
  if (sport === 'OP体育') await switchTab(f, sport, '足球');
  const used = new Set(ctx.previous.map(a => compact(a.event ?? '')));
  check(!used.has(''), '上笔缺少赛事，停止选择');
  let day: number | undefined;
  const candidate = () => findMatch(f, sport, used, day);
  if (sport === 'EB体育') {
    const dates = text(f, /^\s*\d{1,2}\/\d{1,2}\s*$/);
    // 今日的足球菜单在切换期间仍可点击。必须等早盘日期栏就绪，避免切回今日。
    await expect(dates.first(), 'EB 体育早盘未显示日期栏').toBeVisible({timeout: 10000});
    await switchTab(f, sport, '足球');
    await expect(dates.first(), 'EB 体育足球未保持在早盘').toBeVisible();
    const future = (await dates.allInnerTexts()).map(d => d.trim())
      .filter(d => Number.isFinite(kickoff(d + ' 00:00', Date.now())));
    check(future.length && new Set(future).size === future.length, 'EB 体育未来比赛日为空或重复');
    for (const date of future) {
      day = kickoff(date + ' 00:00', Date.now());
      await choose(f, text(f, date));
      // 空日或仅有上笔比赛时向后找。新日期加载期间不取上一页的盘口。
      const found = await expect.poll(async () => !!await candidate(), {
        timeout: 6500, intervals: [300, 600, 900],
      }).toBe(true).then(() => true, () => false);
      if (found) break;
      day = undefined;
    }
    check(day !== undefined, 'EB 体育各未来日均未找到新的赛前单项');
  }
  await expect.poll(async () => !!await candidate(), {
    timeout: 12000, message: '没有可唯一定位的另一场早盘单项',
  }).toBe(true);
  const match = await candidate();
  check(match, '没有稳定的赛前单项');
  await choose(f, match.pick);
  return match;
}

const options = {
  OP体育: { submit: (f: Frame) => text(f, '投注'), header: /(?<!\d)1投注单/, market: /让球\[欧洲盘\]/ },
  EB体育: { submit: (f: Frame) => f.locator('.bet-info:visible').getByText('投注', {exact: true}),
    header: /全场独赢\[欧洲盘\]/, market: /全场独赢\[欧洲盘\]/ },
  OP电竞: { submit: (f: Frame) => f.locator('.btn-submit:visible').filter({hasText: /^\s*确认投注\s*$/}),
    header: /投注栏1取消投注/, market: /全局早盘/ },
};

function hasTeams(value: string, event: string) {
  const [a, b] = event.split(' vs ').map(compact);
  return compact(value).includes(a + 'vs' + b) || compact(value).includes(a + '-vs-' + b);
}

// EB 两版单关面板。新版余额在「单」与主队名之间，不能拿页面右上角的另一份金额代替。
async function ebBalance(f: Frame, event: string) {
  const old = f.locator('.nonebox4-first-right-window-nums:visible');
  if (await old.count() === 1) return num(await old.innerText());
  const home = compact(event.split(' vs ')[0]);
  const panel = await f.locator('.bet-info:visible').evaluate(el => {
    for (let p = el.parentElement; p && p.tagName !== 'BODY'; p = p.parentElement) {
      if (p.querySelector('.main-menu-container-wap')) break;
      if (/全场独赢/.test(p.innerText) && /单\s*[\d,]+\.\d{2}/.test(p.innerText)) return p.innerText;
    }
    return '';
  });
  const matches = Array.from(compact(panel).matchAll(/单([\d,]+\.\d{2})/g));
  if (matches.length !== 1 || !compact(panel).includes(matches[0][0] + home)) return NaN;
  return num(matches[0][1]);
}

async function ebStake(f: Frame) {
  const old = f.locator('.money-number:visible');
  if (await old.count() === 1) return old.innerText();
  // 仅从与 +预约 相邻的金额栏读取，倒计时、快捷金额和键盘上的数字不计入。
  const reserve = text(f, /^\s*\+\s*预约\s*$/);
  if (await reserve.count() !== 1) return '';
  return reserve.evaluate(el => {
    for (let p = el.parentElement; p && p.tagName !== 'BODY'; p = p.parentElement) {
      const value = p.innerText.replace(/\s+/g, '');
      if (value.includes('全场独赢') || value.includes('最大') || value.includes('限额')) return '';
      const field = /^([\d,.]+)元?\+预约$/.exec(value);
      if (field) return field[1];
    }
    return '';
  });
}

// 只在注单范围核对选项，不能拿页面上其他比赛的队名或赔率充当当前单项。
async function slip(f: Frame, s: Sport, match: Match) {
  const value = compact(await body(f)).replace(/【/g, '[').replace(/】/g, ']');
  const header = options[s].header.exec(value);
  if (!header) return;
  const section = value.slice(header.index);
  if (!options[s].market.test(section) || !hasTeams(section, match.event) || /滚球|串关/.test(section)) return;
  if (s === 'EB体育' && section.match(/全场独赢\[欧洲盘\]/g)?.length !== 1) return;
  if (s !== 'OP电竞') {
    const start = /(?:\d{4}\/)?\d{1,2}[/-]\d{1,2}\d{2}:\d{2}/.exec(section)?.[0];
    if (!start || kickoff(start.slice(-10, -5) + ' ' + start.slice(-5), Date.now()) !== match.starts) return;
  }
  const balance = s === 'EB体育'
    ? await ebBalance(f, match.event)
    : num(/余额[:：]?(?:cny|¥)?([\d,]+(?:\.\d{2,3})?)/.exec(section)?.[1]);
  // EB 的 @ 赔率在玩法左侧或上方。倒计时可能紧接在其后，按场馆原始精度读取。
  const priceText = s === 'EB体育' ? value.slice(Math.max(header.index - 32, 0)) : section;
  const odds = num((s === 'OP电竞' ? /@(\d+\.\d{3})/ : /@(\d+\.\d{2})/).exec(priceText)?.[1]);
  if (!Number.isFinite(odds) || odds <= 1 || !Number.isFinite(balance)) return;
  return { balance, section, odds };
}

// 页面上已输入的单注金额
async function stakeOf(f: Frame, s: Sport) {
  return num(s === 'OP体育' ? await f.locator('input.match-fund:visible').inputValue()
    : s === 'EB体育' ? await ebStake(f)
    : /总投注额[:：]?([\d,.]+)/.exec(compact(await body(f)))?.[1]);
}

// 连点太快会漏掉后一位。每点一位都等金额更新，金额没变才再点一次。这里只输入金额，不涉及提交。
async function typeAmount(f: Frame, s: Sport, amount: number, key: (digit: string) => Locator) {
  let typed = '';
  for (const digit of String(amount)) {
    const want = Number(typed + digit);
    const shown = () => expect.poll(() => stakeOf(f, s), { timeout: 2500 }).toBe(want).then(() => true, () => false);
    await choose(f, key(digit));
    if (!await shown() && (await stakeOf(f, s) || 0) === Number(typed)) {
      await choose(f, key(digit));
      await shown();
    }
    typed += digit;
  }
}

async function amountEntry(f: Frame, s: Sport, amount: number) {
  const fund = f.locator('input.match-fund:visible');
  if (s !== 'OP电竞') {
    const entry = s === 'OP体育' ? fund : f.locator('.money-number:visible');
    if (s === 'OP体育') check(await fund.inputValue() === '', 'OP 体育预览已有金额');
    else check(await entry.count() === 0 && !await ebStake(f), 'EB 体育预览已有金额');
    await expect.poll(async () => {
      const value = s === 'OP体育'
        ? (await fund.getAttribute('placeholder')) || await body(f)
        : await body(f);
      const limits = /限额\s*([\d,.]+)\s*[-~至]\s*([\d,.]+)/.exec(value);
      return !!limits && amount >= num(limits[1]) && amount <= num(limits[2]);
    }, { message: '体育限额不明确或单笔超限' }).toBe(true);
  } else {
    check(/总投注额[:：]?0(?:\.0+)?最高可赢/.test(compact(await body(f))), '电竞投注栏已有金额');
    if (await f.locator('.number-board:visible').count()) {
      // 键盘先于实时限额出现。限额返回之前的输入会被界面清空。
      await expect.poll(async () => {
        const info = compact(await body(f)).split('取消投注').at(-1) ?? '';
        const limits = /(?:cny)?(\d[\d,]*(?:\.\d+)?)\s*[-~至]\s*(\d[\d,]*(?:\.\d+)?)最高可赢/.exec(info);
        return !!limits && amount >= num(limits[1]) && amount <= num(limits[2]) &&
          /总投注额[:：]?0(?:\.0+)?最高可赢/.test(info);
      }, { message: '电竞单项限额未返回或金额超限', timeout: 10000 }).toBe(true);
    }
  }

  // 找出含 0–9 和「最大」的最小键盘容器，避开数量角标与快捷金额。
  const board = f.locator('.number-board:visible');
  if (s === 'OP电竞' && await board.count()) {
    const key = (digit: string) => board.getByText(digit, { exact: true }).filter({visible: true});
    const counts = await Promise.all(Array.from('0123456789', digit => key(digit).count()));
    check(await board.count() === 1 && counts.every(n => n === 1), '电竞数字键盘缺失或有重复');
    await typeAmount(f, s, amount, key);
    return;
  }
  let keyboard = text(f, '最大');
  await expect(keyboard).toBeVisible();
  for (let n = 0; n < 6; n++) {
    keyboard = keyboard.locator('..');
    const keys = s === 'EB体育' && await keyboard.locator('.nonebox4-fourth-num-sun:visible').count()
      ? keyboard.locator('.nonebox4-fourth-num-sun:visible').filter({hasText: /^\s*\d\s*$/})
      : keyboard.getByText(/^\s*\d\s*$/).filter({visible: true});
    if (await keys.count() !== 10 || new Set((await keys.allInnerTexts()).map(d => d.trim())).size !== 10) continue;
    await typeAmount(f, s, amount, digit => keys.filter({ hasText: new RegExp('^\\s*' + digit + '\\s*$') }));
    return;
  }
  throw new Error('无法唯一识别单注数字键盘');
}

// 通过时返回赔率，否则返回原因。
async function validPreview(f: Frame, s: Sport, match: Match, amount: number, before: number): Promise<number | string> {
  if (match.starts <= Date.now()) return '比赛已开始';
  const pane = await slip(f, s, match);
  if (!pane) return '注单中的赛事、盘口、赔率或余额读不到';
  if (pane.balance !== before) return '余额由 ' + shown(before) + ' 变为 ' + shown(pane.balance);
  const stake = s === 'OP体育' ? await f.locator('input.match-fund:visible').inputValue()
    : s === 'EB体育' ? await ebStake(f)
    : /总投注额[:：]?([\d,.]+)/.exec(pane.section)?.[1];
  const summary = s === 'OP电竞' ? pane.section.slice(pane.section.lastIndexOf('总投注额')) : pane.section;
  const win = num(/(?:最高)?可赢(?:金额)?[:：]?([\d,.]+)/.exec(summary)?.[1]);
  const scale = s === 'OP电竞' ? 1000 : 100;
  const expected = (pane.odds - 1) * amount;
  if (num(stake) !== amount) return '投注金额应为 ' + amount + '，页面为 ' + shown(num(stake));
  if (!(win > 0) || Math.round(win * scale) !== Math.round(expected * scale)) {
    return '可赢应为 ' + shown(expected) + '（赔率 ' + pane.odds + '），页面为 ' + shown(win);
  }
  return pane.odds;
}

// 带千分位，避免报告把五位以上的金额当编号遮住。
const shown = (n: number) => Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 3 }) : '未读到';

// 不切换用户设置。只读取当前投注面板，不能用附近的其他复选框推断是否勾选。
async function readOddsPolicy(button: Locator, venue: Sport) {
  return button.evaluate((el, sport): NonNullable<Receipt['oddsPolicy']> => {
    const clean = (s: string) => s.replace(/[\s\u200b]+/g, '');
    const label = (e: HTMLElement) => clean(e.innerText || e.getAttribute('aria-label') || '');
    const mentions = /(?:接受|接收)[^\d]{0,12}赔率|(?:自动接受|自动接收)(?:变价|盘口变化)/;
    let panel = el.parentElement!;
    while (panel.parentElement && !/1投注单|全场独赢[\[【]欧洲盘[\]】]|投注栏1取消投注/.test(label(panel))) {
      panel = panel.parentElement;
    }
    const candidates = [panel, ...panel.querySelectorAll<HTMLElement>('*')].filter(e =>
      e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && mentions.test(label(e)));
    const labels = candidates.filter(e => !candidates.some(other => e !== other && e.contains(other)));
    if (!labels.length) return 'not-shown';
    if (labels.length !== 1) return 'unknown';
    const node = labels[0];
    const words = label(node).replace(/[▲▼▴▾ⓘ]+$/g, '');
    const selector = 'input[type=checkbox],[role=checkbox],[role=switch],[aria-checked],[aria-pressed],[data-checked],[data-state=checked],[data-state=unchecked]';
    let state: string | null = null;
    for (let p: HTMLElement | null = node; p && label(p) === label(node); p = p.parentElement) {
      const controls = p instanceof HTMLLabelElement && p.control ? [p.control] :
        p.matches(selector) ? [p] : [...p.querySelectorAll(selector)];
      if (controls.length > 1) return 'unknown';
      const control = controls[0];
      if (control) {
        const states = ['aria-checked', 'aria-pressed', 'data-checked'].map(k => control.getAttribute(k)).filter(v => v !== null);
        if (control instanceof HTMLInputElement && control.type === 'checkbox') {
          if (control.indeterminate) return 'unknown';
          states.push(String(control.checked));
        }
        const dataState = control.getAttribute('data-state');
        if (dataState === 'checked' || dataState === 'unchecked') states.push(String(dataState === 'checked'));
        state = states[0];
        if ((state !== 'true' && state !== 'false') || states.some(v => v !== state)) return 'unknown';
        break;
      }
      if (p === panel) break;
    }
    if (/^(?:不(?:自动)?(?:接受|接收)|拒绝)(?:任何|所有)?赔率(?:变动|变化)?$/.test(words)) return state === 'false' ? 'unknown' : 'off';
    if (state === 'false') return 'off';
    // OP 电竞是展示所选策略的下拉栏，不能假设它有独立的关闭开关。
    // EB 体育的文案旁有独立勾选框，不能仅凭文字推断它已选中。
    if (state === null && (sport !== 'OP电竞' || node.closest('[role=listbox],[role=option],[aria-expanded=true]'))) return 'unknown';
    if (/^(?:自动)?(?:接受|接收)最新赔率(?:变化|变动)?$/.test(words)) return 'latest';
    if (/^(?:自动)?(?:接受|接收)(?:任意|所有|任何|全部)赔率(?:变化|变动)?$/.test(words)) return 'any';
    if (/^(?:自动)?(?:接受|接收)更(?:好|高|优)的?赔率(?:变化|变动)?$/.test(words) && state === 'true') return 'better';
    return 'unknown';
  }, venue);
}

// 仅从已匹配的回执或单笔订单取值。缺价、多价或混入背景盘口则由 S6 查单。
function receiptPrice(detail: string) {
  if (/今日.*早盘|1投注单|取消投注|限额|(?:原始?|预览|最新|即时)赔率/.test(compact(detail))) return;
  const prices = [...detail.normalize('NFKC').matchAll(/(?:@|(?<![\u4e00-\u9fff])(?:成交|投注|受理|实际)?赔率\s*:)\s*(\d{1,3}\.\d{2,3})(?![\d.])/g)];
  if (prices.length === 1 && Number(prices[0][1]) > 1) return Number(prices[0][1]);
}

async function sportsReceipt(f: Frame, s: 'OP体育' | 'EB体育', event: string, amount: number, before: number) {
  const accepted = s === 'OP体育' ? '投注成功' : '注单已确认';
  const flag = text(f, accepted);
  await expect(flag).toBeVisible({timeout: 15000});
  let receipt = flag;
  for (let i = 0; i < 8; i++) {
    receipt = receipt.locator('..');
    if (await receipt.evaluate(e => /^(BODY|HTML)$/.test(e.tagName))) break;
    const detail = await receipt.innerText();
    const value = compact(detail);
    if (!hasTeams(value, event)) continue;
    const stake = s === 'OP体育' ? /本金[:：]?(?:¥|cny)?([\d,.]+)/ : /投注金额[:：]?([\d,.]+)/;
    if (num(stake.exec(value)?.[1]) !== amount || value.match(/本金|投注金额/g)?.length !== 1) continue;
    const ticket = s === 'EB体育' ? /单号[:：]?(\d{12,})/.exec(value)?.[1]?.slice(-6) : undefined;
    if (s === 'EB体育' && (!ticket || value.match(/单号/g)?.length !== 1)) continue;
    let after = NaN;
    await expect.poll(async () => {
      after = s === 'OP体育'
        ? num(/体育赛事(?:¥|cny)?([\d,]+\.\d{2})/.exec(compact(await body(f)))?.[1])
        : num(await f.locator('.main-menu-right-money:visible').innerText());
      return Math.round((before - after) * 1000) === amount * 1000;
    }, { timeout: 12000, message: '体育回执已出现，扣款尚未核清' }).toBe(true);
    return { ticket, after, receiptOdds: receiptPrice(detail) };
  }
  throw new Error('体育回执未能核清赛事、金额或单号');
}

async function esportsReceipt(f: Frame, ctx: PlayContext, event: string, submitted: number, before: number, balanceOf: typeof readGameBalance) {
  await expect(options.OP电竞.submit(f), '已点确认投注，投注栏 15 秒内没有关闭').toBeHidden({ timeout: 15_000 });
  for (const word of ['注单', '未结算']) {
    await text(f, word).click().catch(e => {
      const why = /intercepts pointer events/.test(e.message) ? '被其他内容挡住' : /strict mode/.test(e.message) ? '有多个同名按钮' : '没有找到或点不动';
      throw Error('已点确认投注，打不开「' + word + '」，' + why);
    });
  }
  let id: string | undefined;
  let receiptOdds: number | undefined;
  let placedAt = NaN;
  await expect.poll(async () => {
    const blocks = (await body(f)).split(/全局\s*-\s*获胜/).slice(1);
    const hits = blocks.filter(v => {
      const when = /订单时间[:：]\s*(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/.exec(v);
      const ticket = /订单号码[:：]\s*(\d{6,})/.exec(v)?.[1]?.slice(-6);
      if (!when || !ticket || v.match(/订单号码/g)?.length !== 1 ||
          !hasTeams(v, event) || !/单注/.test(v) || !/全局\s*早盘/.test(v)) return false;
      if (num(/投注金额[:：]\s*([\d,.]+)/.exec(v)?.[1]) !== ctx.amount) return false;
      const at = chineseTime(when[1]);
      if (!(at >= submitted - 5000 && at <= Date.now() + 5000) || ctx.previous.some(a => a.ticket === ticket)) return false;
      id = ticket;
      // 下一单的标题可能在下一处「全局 - 获胜」之前，不能把它的 @ 价格带进本单。
      receiptOdds = receiptPrice(v.slice(0, v.indexOf('订单号码')));
      placedAt = at;
      return true;
    });
    return hits.length === 1;
  }, { timeout: 15000, message: '未结算列表缺少唯一对应的电竞早盘单注' }).toBe(true);
  const after = await balanceOf(ctx.page);
  check(Math.round((before - after) * 1000) === ctx.amount * 1000, '电竞注单已出现，余额扣款未核清');
  return { ticket: id, placedAt, after, receiptOdds };
}

export async function prepareSports(ctx: Pick<PlayContext, 'page' | 'venue' | 'amount' | 'previous' | 'shot'>, balanceOf = readGameBalance) {
  const { page, venue, amount, previous } = ctx;
  check(venue === 'OP体育' || venue === 'EB体育' || venue === 'OP电竞', '场馆不是体育或电竞');
  check(previous.every(a => a.status === 'accepted' && a.venue === venue), '上笔状态或场馆不符');
  check(Number.isSafeInteger(amount) && amount > 0 && amount <= 10, '体育仅支持已授权的 1 至 10 元整数');
  const active = () => page.frames().filter(f => f !== page.mainFrame() && !f.isDetached());
  let frame: Frame | undefined;
  await expect.poll(async () => {
    const frames: Frame[] = [];
    for (const f of active()) {
      if (await navigation(f, venue, '早盘') ||
          (venue === 'OP电竞' && previous.length && await text(f, '未结算').count() === 1)) frames.push(f);
    }
    frame = frames.length === 1 ? frames[0] : undefined;
    return !!frame;
  }, {timeout: 12000, message: '未找到唯一的早盘内嵌页'}).toBe(true);
  const f = frame;
  check(f, '早盘页面未就绪');
  const button = options[venue].submit(f);
  check(!await button.count(), '已有投注面板，停止选择');
  // 电竞原生余额可有三位小数。扣款比较同一平台弹窗的两次读数，另存原生金额核对期初及尾款。
  const platformBefore = venue === 'OP电竞' ? await balanceOf(page) : undefined;
  const match = await selectMatch(f, venue, ctx);
  await expect(button, '未出现唯一的投注面板').toHaveCount(1);
  const current = () => slip(f, venue, match);
  await expect.poll(async () => !!await current(), { message: '未核实单项、赛事时间、赔率或队伍' }).toBe(true);
  const pane = await current();
  check(pane && pane.balance >= amount, '未取得可用余额');
  const before = platformBefore ?? pane.balance;
  check(before >= amount && slotDisplayMatches(before, pane.balance), '平台与场馆的余额差异无法按尾数核对');
  await amountEntry(f, venue, amount);

  let issue = '';
  const valid = async () => {
    const result = await validPreview(f, venue, match, amount, pane.balance);
    if (typeof result === 'number') return result;
    issue = result;
  };
  await expect.poll(valid).toBeDefined().catch(() => { throw Error('投注预览未通过核验，' + (issue || '页面读取超时')); });
  const odds = await valid();
  check(odds, '未获得可核对的预览赔率');
  if (venue === 'OP电竞') await expect(button, '电竞金额输入后仍不可提交').toHaveClass(/\bhome-btn-blue\b/);
  const initial = venue === 'EB体育' ? await ebSubmission(button) : undefined;
  if (!initial) await button.click({trial: true, timeout: 4000});
  const oddsPolicy = await readOddsPolicy(button, venue);
  await ctx.shot('cp-4-1-preview-' + (previous.length + 1));
  const submission = initial ? await ebSubmission(button) :
    { kind: 'click' as const, execute: () => button.click({ timeout: 3000 }) };
  check(!initial || submission.kind === initial.kind, '提交控件在预览期间变化，未提交');
  check(await valid() === odds, '注单在提交前变化');
  check(await readOddsPolicy(button, venue) === oddsPolicy, '自动接受赔率设置在提交前变化');
  if (venue === 'OP电竞') check(await button.evaluate(el => el.classList.contains('home-btn-blue')), '电竞投注按钮状态已变化');
  return { f, venue, match, pane, before, odds, oddsPolicy, submission };
}

export async function playSports(ctx: PlayContext, balanceOf = readGameBalance): Promise<Receipt> {
  const { amount, previous } = ctx;
  const { f, venue, submission, match, pane, before, odds: previewOdds, oddsPolicy } = await prepareSports(ctx, balanceOf);
  check(policyAllowed(venue, oddsPolicy), '无法确认或不支持当前自动接受赔率设置，未提交');
  const submitted = Date.now();
  await ctx.submit({ event: match.event, before: pane.balance, previewOdds, oddsPolicy, submissionKind: submission.kind }, submission.execute);

  const result = venue === 'OP电竞'
    ? await esportsReceipt(f, ctx, match.event, submitted, before, balanceOf)
    : await sportsReceipt(f, venue, match.event, amount, before);
  await ctx.shot('cp-4-2-receipt-' + (previous.length + 1), [f.getByText(/\d{6,}/)]);
  if (venue === 'OP体育') await text(f, '确认').click();
  return { event: match.event, before, nativeBefore: pane.balance, previewOdds, oddsPolicy, submissionKind: submission.kind, ...result };
}
