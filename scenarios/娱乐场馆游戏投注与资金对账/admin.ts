// S6 仅操作已登录后台页。编号、会员名和原始表格只在本次查询的内存中使用。
import { expect, type Frame, type Locator, type Page } from '@playwright/test';
import type { Attempt, Venue } from './model';
import { localDay } from './run';

const catalog: Record<Venue, [string, string]> = {
  OP体育: ['体育', 'FB体育'], EB体育: ['体育', 'OB体育'],
  OP电竞: ['电竞', 'OB电竞-OP电竞'], EB真人: ['真人', 'OB真人'],
  PP电子: ['电子', 'PP电子'], OP彩票: ['彩票', 'OP彩票'],
  双赢棋牌: ['棋牌', '双赢棋牌'],
};

const normalize = (s: string) => s.normalize('NFKC').trim();
const compact = (s: string) => normalize(s).replace(/\s+/g, '').toLowerCase();
const money = (s: string) => {
  const n = normalize(s).replace(/^[¥￥]\s*/, '');
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,3})?$/.test(n)) throw Error('S6 无法识别金额');
  const value = Number(n.replace(/,/g, ''));
  if (!Number.isSafeInteger(Math.round(value * 1000))) throw Error('S6 金额超出有效范围');
  return value;
};

function requireDay(day: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0, 10) !== day) throw Error('S6 无效投注日期');
}

const referenceTime = (a: Attempt) => a.placedAt ?? a.startAt ?? a.at;
const teams = (a: Attempt) => a.event?.split(/\s+vs?\s+/i).map(compact) ?? [];
const isPair = (parts: string[]) => parts.length === 2 && parts.every(Boolean) && parts[0] !== parts[1];

// 秒级投注时间与本机点击时间允许的偏差，跨日选取与逐笔匹配共用。
function matchWindow(a: Attempt) {
  if (a.venue === 'EB真人' || a.venue === 'PP电子') return 60_000;
  if (a.venue === 'OP体育') return isPair(teams(a)) ? 60_000 : 5_000;
  // 前台没拿到回执的体育、电竞单，没有受理时间，靠双方队名、金额和赔率认单
  if (a.previewOdds !== undefined && a.before === undefined && isPair(teams(a))) return 60_000;
  if (a.venue === 'OP电竞' && a.status === 'booked' && a.review && a.ticket &&
      a.previewOdds !== undefined && isPair(teams(a))) return 60_000;
  return a.placedAt === undefined && (a.ticket || a.issue) ? 60_000 : 5_000;
}

export function orderDays(venue: Venue, attempts: readonly Attempt[], fallback: string): string[] {
  const today = localDay();
  const days = new Set<string>();
  for (const a of attempts) {
    if (a.venue !== venue) continue;
    const manual = a.status === 'booked' || a.status === 'not-booked';
    const window = manual ? 60_000 : matchWindow(a);
    for (const at of manual ? [a.at, a.startAt, a.placedAt] : [referenceTime(a)]) {
      if (at === undefined) continue;
      days.add(localDay(at));
      days.add(localDay(at - window));
      if (localDay(at + window) <= today) days.add(localDay(at + window));
    }
  }
  return days.size ? [...days].sort() : [fallback];
}

function validateDays(day: string | readonly string[]) {
  const days = typeof day === 'string' ? [day] : [...new Set(day)];
  if (!days.length) throw Error('S6 缺少投注日期');
  days.forEach(requireDay);
  return days;
}

// 逐行读取投注时间，不使用同格的确认时间、结算时间、开赛时间。
// 两个场景共用行归属、时间、金额与去重校验。含会员、完整单号的结果只在内存使用。
export function validatedOrders(venue: Venue, member: string, day: string | readonly string[],
    headers: string[], cells: string[][]) {
  const days = validateDays(day);
  if (!member.trim()) throw Error('S6 缺少授权会员');
  const [kind, selected] = catalog[venue];
  const names = headers.map(compact);
  const orders = new Map<string, string[]>();
  const get = (row: string[], re: RegExp) => {
    const value = row[names.findIndex(h => re.test(h))];
    if (value === undefined) throw Error('S6 注单表头或列顺序已变化');
    return normalize(value);
  };
  for (const row of cells) {
    const owners = get(row, /^平台\/会员$/).split(/[\s:|/()]+|-{2,}/);
    const hall = get(row, /^游戏场馆$/);
    if (!owners.includes(member) || !(hall === selected || (venue === 'OP电竞' && hall === 'OB电竞'))) {
      throw Error('S6 查询结果中存在其他会员或场馆，不能作为证据');
    }
    const id = get(row, /^(?:注单号|投注id)(?:\/|$)/).split(/\n|--+/)[0].trim();
    if (!id || id === '-') throw Error('S6 缺失注单标识');
    if (orders.has(id) && orders.get(id)!.join('\n') !== row.join('\n')) throw Error('S6 同一注单出现不一致记录');
    orders.set(id, row);
  }

  const records = Array.from(orders, ([id, row]) => {
    const time = get(row, /^(?:时间|投注时间|投注\/结算时间|游戏开始时间)$/);
    const timestamp = time.match(/(?:投注时间:\s*|^)(\d{4}-\d\d-\d\d)\s+(\d\d:\d\d:\d\d)/);
    if (!timestamp || !days.includes(timestamp[1])) throw Error('S6 订单投注日期与查询日期不一致');
    const at = Date.parse(timestamp[1] + 'T' + timestamp[2] + '+08:00');
    if (!Number.isFinite(at)) throw Error('S6 订单投注时间无效');
    const amount = money(get(row, /^投注(?:金)?额$/));
    const content = compact(row.join(' '));
    const status = names.includes('注单状态') || names.includes('状态') ? compact(get(row, /^(注单状态|状态)$/)) : '';
    const valid = kind === '体育' ? /是否滚球:否/.test(content) && /注单状态:已(?:确认|结算)/.test(status)
      : kind === '电竞' ? /注单状态:已(?:确认|结算)/.test(status)
      : kind === '彩票' ? status === '已结算' && content.includes('竞速秒秒彩')
      : kind === '真人' ? /^(赢|输|和|平|已结算)$/.test(status)
      : kind === '电子' && /^(?:vs5joker-)?小丑珠宝$/.test(compact(get(row, /^(?:游戏id-)?游戏名称$/)));
    const issue = content.match(/期号:(?:\d{8}-)?(\d+)/)?.[1];
    return { id, row, at, amount, content, issue, valid };
  });

  return { days, kind, selected, names, get, records };
}

type OddsCheck = { backend?: number; issue?: string };

// 只在已经唯一匹配的单关上核价。「内容」中体育显示「投注赔率」，电竞的「赔率」
// 须对应欧洲盘。两者同格还可有「香港赔率」，不能拿它、可赢金额或其他行填补缺项。
function checkOdds(a: Attempt, names: string[], row: string[]): OddsCheck {
  const lines = normalize(row[names.indexOf('内容')] ?? '').split('\n').map(normalize);
  const markets = lines.filter(s => /^(?:投注)?盘口\s*:/.test(s)).map(s => s.slice(s.indexOf(':') + 1).trim());
  if (markets.some(m => !/^欧洲盘?$/.test(m))) return { issue: '后台盘口与欧洲盘不符' };
  const prices: string[] = [];
  for (const line of lines) {
    const field = /^(投注赔率|成交赔率|赔率)\s*:\s*(.*)$/.exec(line);
    if (!field || (field[1] === '赔率' && (a.venue !== 'OP电竞' || !markets.length))) continue;
    prices.push(field[2]);
  }
  names.forEach((name, i) => {
    if (/^(投注赔率|成交赔率)$/.test(name)) prices.push(normalize(row[i] ?? ''));
  });
  const result: OddsCheck = {};
  const displayed = prices.filter(p => !/^[-—]*$/.test(p));
  if (displayed.length) {
    const value = Number(displayed[0]);
    if (displayed.some(p => !/^\d{1,3}(?:\.\d+)?$/.test(p) || Number(p) !== value) || value <= 1) {
      return { issue: '后台成交赔率无效或不唯一' };
    }
    result.backend = value;
  }
  if (a.receiptOdds !== undefined && a.receiptOdds !== a.previewOdds) result.issue = '回执赔率与预览不符';
  else if (result.backend !== undefined && result.backend !== a.previewOdds) result.issue = '后台赔率与预览不符';
  else if (result.backend === undefined && a.receiptOdds === undefined) result.issue = '回执和后台均缺少可核实的成交赔率';
  return result;
}

// 同额靠时间和回执/赛事/期号区分。没有唯一候选的尝试不计命中。
export function matchOrders(venue: Venue, member: string, day: string | readonly string[],
    attempts: readonly Attempt[], headers: string[], cells: string[][]) {
  const { days, kind, selected, names, get, records } = validatedOrders(venue, member, day, headers, cells);
  const hits = new Map<string, Attempt>();
  const slotPayouts = new Map<Attempt, number>();
  const oddsChecks = new Map<Attempt, OddsCheck>();
  const reportPayout = kind === '电子' || kind === '彩票' || kind === '电竞';
  // 彩票历史版本展示的字段名不同。按原名记录，不把「有效提款」解释为派彩或钱包变动。
  const effectiveColumn = kind === '彩票' ? names.findIndex(h => /^有效(?:投注|提款)(?:金额|额)?$/.test(h)) : -1;
  let paid = 0, effective = 0, unchecked = 0;
  const matches = attempts.filter(a => a.venue === venue && a.status !== 'not-submitted' && a.status !== 'not-booked').map(a => {
    const reference = referenceTime(a);
    if (!Number.isFinite(reference) || !Number.isFinite(a.amount) || a.amount <= 0) {
      throw Error('S6 尝试流水时间或金额无效');
    }
    const parts = teams(a);
    const opPair = venue === 'OP体育' && isPair(parts);
    const window = matchWindow(a);
    const candidates = records.filter(r => {
      if (!r.valid || r.amount !== a.amount || Math.abs(reference - r.at) > window) return false;
      if (a.ticket && !r.id.endsWith(a.ticket)) return false;
      if (a.issue && a.issue.split('-').pop() !== r.issue) return false;
      if (kind === '彩票' && (!a.ticket || !a.issue)) return false;
      // 局号在「内容」也会出现。只接受独立「局号」列的完整值，即便人工提供了单尾。
      if (kind === '真人') return !!a.event && /^[A-Z0-9]+$/.test(a.event) && get(r.row, /^局号$/) === a.event;
      if (kind === '电子') return !a.event || compact(a.event) === '小丑珠宝';
      if (opPair) {
        // 限定到比赛队伍，避免「甲队」匹配到「甲队U21」，或队名只出现在联赛、投注内容中。
        const pair = compact(r.row[names.indexOf('内容')] ?? '').split('是否滚球:')[0].split('比赛队伍:').at(-1);
        if (pair !== parts.join('vs') && pair !== parts.join('v')) return false;
      } else if (a.status === 'booked' && a.previewOdds !== undefined) {
        // 人工提供票尾也不能代替对阵。只在内容列中按同一组双方队名核实。
        if (!isPair(parts)) return false;
        const content = compact(r.row[names.indexOf('内容')] ?? '');
        const labeled = kind === '电竞' ? content.split('比赛名称:') : content.split('比赛队伍:');
        const pair = labeled[1]?.split(kind === '电竞' ? '玩法名称:' : '是否滚球:')[0];
        if (labeled.length !== 2 || !['v', 'vs', '-vs-'].some(joiner => pair === parts.join(joiner))) return false;
      } else if (a.event && !a.ticket && !a.issue) {
        if (!parts.every(part => part && r.content.includes(part))) return false;
      }
      return true;
    });
    return { a, candidates };
  });
  // 旧轮次两次旋转相隔较短。先为人工核单的唯一单尾保留注单，其他记录须双向唯一。
  const slotOwners = new Map<string, number>();
  if (kind === '电子') {
    const reserved = new Set(matches.flatMap(({ a, candidates }) =>
      a.ticket && candidates.length === 1 ? [candidates[0].id] : []));
    // 旧版已核清的相邻两单曾按 ±5 秒归属。只有这类历史双单重叠时沿用原窗口。
    const legacyPair = matches.length === 2 && matches.every(({ a }) =>
      a.status === 'accepted' && !a.slotBalance && !a.ticket && a.before !== undefined && a.after !== undefined) &&
      Math.abs(matches[0].a.at - matches[1].a.at) <= 120_000;
    for (const m of matches) {
      if (legacyPair) m.candidates = m.candidates.filter(r => Math.abs(referenceTime(m.a) - r.at) <= 5_000);
      if (!m.a.ticket) m.candidates = m.candidates.filter(r => !reserved.has(r.id));
      for (const r of m.candidates) slotOwners.set(r.id, (slotOwners.get(r.id) ?? 0) + 1);
    }
  }
  for (const { a, candidates } of matches) {
    if (candidates.length !== 1 || hits.has(candidates[0].id)) continue;
    const { id, row } = candidates[0];
    if (kind === '电子' && slotOwners.get(id) !== 1) continue;
    const verifyPayout = kind === '电子' ? a.status === 'accepted' && a.payout !== undefined :
      (kind === '真人' || kind === '彩票') && a.payout !== undefined && a.status !== 'booked';
    const payout = verifyPayout || reportPayout ? money(get(row, /^派彩(?:金额)?$/)) : 0;
    if (kind === '电子') {
      if (payout < 0) throw Error('S6 PP 电子后台派彩不可为负');
      if (a.status === 'booked') unchecked++;
      // 以后台唯一注单为准。pending 中旧脚本按弹窗推算的金额不能覆盖实际派彩。
      slotPayouts.set(a, payout);
    }
    if (verifyPayout && payout !== a.payout) {
      throw Error('S6 已关联注单，但后台派彩与前台结算变动不符');
    }
    hits.set(id, a);
    // 赔率冲突仍保留已入账的匹配事实。历史单未采集预览赔率，沿用原核单规则。
    if ((kind === '体育' || kind === '电竞') && a.previewOdds !== undefined) {
      oddsChecks.set(a, checkOdds(a, names, row));
    }
    if (reportPayout) paid += payout;
    if (effectiveColumn >= 0) effective += money(row[effectiveColumn] ?? '');
  }
  // 宽松匹配只用于阻止把「有可疑订单」当成「未入账」。不重复占用其他已核清流水的唯一订单。
  const possibleAttempts = attempts.filter(a => a.venue === venue && a.status !== 'not-submitted' && records.some(r => {
    const owner = hits.get(r.id);
    if (owner && owner !== a && (owner.status === 'accepted' || owner.status === 'booked')) return false;
    return r.amount === a.amount && [a.at, a.startAt, a.placedAt].some(t => t !== undefined && Math.abs(t - r.at) <= 60_000);
  }));
  let summary = selected + ' ' + days.join('、') + '，去重后 ' + records.length + ' 笔' +
    (attempts.length ? '，匹配 ' + hits.size + ' 笔' : '，未指定需匹配的流水');
  if (hits.size && reportPayout) summary += '，匹配单后台派彩 ' + paid.toFixed(2);
  for (const [a, { backend, issue }] of oddsChecks) {
    summary += '，第' + (attempts.indexOf(a) + 1) + '笔预览赔率 ' + a.previewOdds +
      (a.receiptOdds === undefined ? '、回执赔率未核' : '、回执赔率 ' + a.receiptOdds) +
      (backend === undefined ? '、后台赔率未核' : '、后台赔率 ' + backend);
    if (issue) summary += '（' + issue + (a.status === 'booked' ? '，入账按人工复核处理' : '') + '）';
    else if (backend === undefined) summary += '（回执与预览一致）';
  }
  if (kind === '电子') {
    for (const [id, a] of hits) {
      if (a.status === 'pending' && id.length > 6 && /[A-Za-z0-9]{6}$/.test(id)) {
        summary += '，待核单尾号 …' + id.slice(-6);
      }
    }
  }
  if (unchecked) summary += '，' + unchecked + ' 笔派彩按人工核实处理，钱包须另行核清';
  if (hits.size && kind === '彩票') summary += effectiveColumn >= 0
    ? '，后台' + names[effectiveColumn] + ' ' + effective.toFixed(2) : '，未显示有效投注或有效提款列';
  return { rows: records.length, matched: hits.size, matchedAttempts: [...hits.values()], possibleAttempts, slotPayouts, oddsChecks, summary };
}

async function openHistory(page: Page, kind: string): Promise<Frame> {
  const category = kind + '游戏记录';
  const title = '注单-' + category;
  const tab = page.locator('.tab-item-title:visible').filter({ hasText: new RegExp('^' + title + '$') });
  if (await tab.isVisible()) {
    await tab.click();
  } else {
    const link = page.getByText(title, { exact: true }).filter({ visible: true });
    if (!(await link.isVisible())) await page.getByText(category, { exact: true }).click();
    await link.click();
  }
  // 同一窗口内每个已打开分类各有一个 iframe，索引与打开先后有关。
  let result: Frame | undefined;
  await expect.poll(async () => {
    for (const f of page.frames()) {
      if (f === page.mainFrame() || f.isDetached()) continue;
      if (!(await f.getByText(kind + '注单', { exact: true }).isVisible())) continue;
      if (!(await f.locator('#minCreateTime').isVisible())) continue;
      if (!(await (await f.frameElement()).isVisible())) continue;
      result = f;
      return true;
    }
    return false;
  }, { timeout: 20_000, message: 'S6 未打开对应分类的注单页' }).toBe(true);
  return result!;
}

async function setFilters(f: Frame, selected: string, member: string, day: string) {
  const venueSelect = f.locator('.ant-select-selector').first();
  const memberInput = f.getByText(/^用户登录名\s*[:：]?$/)
    .locator('xpath=ancestor::*[.//input[starts-with(@id,"rc_select")]][1]')
    .locator('input[id^=rc_select]');
  const dates: [Locator, string][] = [
    [f.locator('#minCreateTime'), day + ' 00:00:00'],
    [f.locator('#maxCreateTime'), day + ' 23:59:59'],
  ];
  const check = async () => {
    const current = await venueSelect.locator('.ant-select-selection-item').allInnerTexts();
    if (current.length !== 1 || normalize(current[0]) !== selected || await memberInput.inputValue() !== member ||
        await dates[0][0].inputValue() !== dates[0][1] || await dates[1][0].inputValue() !== dates[1][1]) {
      throw Error('S6 场馆、投注时间或会员筛选条件不符');
    }
  };

  await f.getByRole('button', { name: /^重\s*置$/ }).click();
  await venueSelect.click();
  const choices = f.locator('.ant-select-dropdown:visible .ant-select-item-option-content');
  // 虚拟列表重开时可能先显示其他场馆。等目标全名唯一出现，避免点击上次渲染的索引。
  let last: string | undefined;
  await expect.poll(async () => {
    const names = (await choices.allInnerTexts()).filter(n => normalize(n) === selected);
    const current = names.length === 1 ? names[0].trim() : undefined;
    const stable = !!current && last === current;
    last = current;
    return stable;
  }, { timeout: 12_000, message: 'S6 游戏场馆选项不唯一或不可见' }).toBe(true);
  const exact = choices.filter({ hasText: new RegExp('^\\s*' + last!.replace(/[.*+?^$()|[\]\\]/g, '\\$&') + '\\s*$') });
  await expect(exact, 'S6 游戏场馆选项不唯一或不可见').toHaveCount(1);
  await exact.click();
  await memberInput.click();
  await memberInput.press('ControlOrMeta+a');
  await memberInput.press('Backspace');
  await memberInput.pressSequentially(member, { delay: 45 });
  await memberInput.press('Tab');
  // 空表单按回车会触发起止时间必填提示，先确认会员已稳定，再设置两个时间框。
  if (await memberInput.inputValue() !== member) throw Error('S6 会员筛选条件不符');
  const quick = f.getByText(/^投注时间快捷选项\s*[:：]?$/).locator('xpath=ancestor::*[.//*[contains(@class,"ant-select-selector")]][1]').locator('.ant-select-selector');
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const diff = (Date.parse(today) - Date.parse(day)) / 86400_000;
  if ((diff === 0 || diff === 1) && await quick.count() === 1) {
    await quick.click();
    await choices.filter({hasText: diff === 0 ? /^今日$/ : /^昨日$/}).click();
    for (const [field, value] of dates) await expect(field).toHaveValue(value);
  } else {
    for (const [field, value] of dates) {
      await field.click();
      await field.fill(value);
      await expect(field).toHaveValue(value);
      const ok = f.locator('.ant-picker-dropdown:visible .ant-picker-ok button:visible');
      if (await ok.count() === 1) {
        await expect(ok).toBeEnabled();
        await ok.click();
      } else await field.press('Enter');
      await expect(field).toHaveValue(value);
      await expect(f.locator('.ant-picker-dropdown:visible')).toHaveCount(0);
    }
  }
  // 初次打开分类、重置或确认日期时可产生必填提示。必须等旧提示消失，查询后再有提示即阻塞。
  await expect(f.locator('.ant-message-error:visible')).toHaveCount(0, { timeout: 8000 });
  await check();
  return check;
}

// 等待本次请求完成，不复用切换场馆前的表格。异常和未加载状态都不作为查空依据。
async function loadRows(f: Frame, button: Locator, check: () => Promise<void>) {
  await check();
  const [req] = await Promise.all([
    f.page().waitForRequest(r => ['fetch', 'xhr'].includes(r.resourceType()) && r.frame() === f,
      { timeout: 15_000 }),
    button.click(),
  ]);
  const response = await req.response();
  if (!response?.ok() || await response.finished()) throw Error('S6 查单请求失败');
  const busy = f.locator('.ant-spin-spinning:visible, .ant-btn-loading:visible');
  await expect(busy).toHaveCount(0, { timeout: 15_000 });
  const table = f.locator('.ant-table-wrapper:visible');
  // 容器会比真实行或「暂无数据」文本先渲染，不能把空白占位当作查询结果。
  const rows = table.locator('.ant-table-row:visible');
  const empty = table.getByText('暂无数据', { exact: true }).filter({ visible: true });
  await expect.poll(async () => await busy.count() === 0 &&
    await table.locator('.ant-table-thead tr').first().locator('th').count() > 0 &&
    (await rows.count() > 0 || await empty.count() > 0), {
      timeout: 15_000, message: 'S6 表格尚未就绪',
    }).toBe(true);
  await check();
  if (await f.locator('.ant-message-error:visible, .ant-alert-error:visible, .ant-modal:visible').count()) {
    const problem = (await f.locator('.ant-message-error:visible,.ant-alert-error:visible').allInnerTexts()).join('');
    const reason = problem.match(/(?:投注|结算|开始|结束|选择|必填|不能为空|游戏场馆|会员|时间|账号|必须|请|填写|日期|至少|一个|和|或|需|超出|范围|为空|为|限制|登录|失效|重新|查询|不允许|跨度|不能|大于|小于|天|未|包含|输入|上限|相同|参数|错误|有|的数据|数据|至|不超过|满足|范围内)+/g)?.join(' ');
    throw Error('S6 查询出现错误或遮挡弹窗 ' + (reason || '未识别'));
  }
  const headers = await table.locator('.ant-table-thead tr').first().locator('th').allInnerTexts();
  const cells = await rows.evaluateAll(rows => rows.map(r =>
    Array.from(r.querySelectorAll('td'), td => td.innerText)));
  if (!headers.length || (!cells.length && !(await empty.count()))) {
    throw Error('S6 表格尚未就绪');
  }
  return { headers, cells };
}

async function queryDay(f: Frame, selected: string, member: string, day: string, shot: (masks: Locator[]) => Promise<void>) {
  const check = await setFilters(f, selected, member, day).catch((e: Error) => {
    if (e.message.startsWith('S6 ')) throw e;
    if (/strict mode violation/.test(e.message)) throw Error('S6 筛选控件不唯一');
    throw Error('S6 场馆选项、时间或会员输入控件未就绪');
  });
  const masks = [f.locator('input[id^=rc_select], .ant-select-dropdown:visible, .ant-pagination-options'),
    f.getByText(member, { exact: false }).filter({ visible: true })];
  let btn = f.locator('button.ant-btn-primary').filter({ hasText: /^查\s*询$/ });
  const all: string[][] = [];
  let columns: string[] | undefined;
  for (let i = 1; i <= 20; i++) {
    const { headers, cells } = await loadRows(f, btn, check).catch((e: Error) => {
      if (e.message.startsWith('S6 ')) throw e;
      if (/strict mode violation/.test(e.message)) throw Error('S6 查询按钮或表格控件不唯一');
      throw Error('S6 查询响应或注单表格未就绪');
    });
    columns ??= headers;
    if (headers.map(compact).join('|') !== columns.map(compact).join('|')) throw Error('S6 分页查询表头不一致');
    const privateColumns = headers.flatMap((h, index) => /会员|投注id|注单号|局号|ip|账号/.test(compact(h))
      ? [f.locator('.ant-table-row td:nth-child(' + (index + 1) + ')')] : []);
    if (privateColumns.length < 2) throw Error('S6 无法识别需遮挡的列');
    await shot([...masks, ...privateColumns]);
    await check();
    all.push(...cells);
    const next = f.locator('.ant-pagination-next:visible:not(.ant-pagination-disabled):not([aria-disabled=true])');
    if (!(await next.count())) return { headers, cells: all };
    const current = f.locator('.ant-pagination-item-active:visible');
    if ((await current.innerText()).trim() !== String(i)) throw Error('S6 注单页码异常');
    btn = next;
  }
  throw Error('S6 超过查询分页上限，需缩小范围人工复核');
}

export async function readOrderTable(page: Page, venue: Venue, member: string, day: string | readonly string[],
    shot: (masks: Locator[]) => Promise<void>) {
  const days = validateDays(day);
  if (!member.trim()) throw Error('S6 缺少授权会员');
  const [kind, selected] = catalog[venue];
  const open = () => openHistory(page, kind).catch(() => { throw Error('S6 未找到唯一的分类菜单或注单页'); });
  let f = await open();
  const all: string[][] = [];
  let columns: string[] | undefined;
  for (const date of days) {
    let table: Awaited<ReturnType<typeof queryDay>> | undefined;
    for (let retry = 0; !table; retry++) {
      try {
        table = await queryDay(f, selected, member, date, shot);
      } catch (e) {
        // 后台偶尔加载不出筛选栏或表格。查单只读，刷新后最多重查两次，其他错误照常停止。
        if (retry === 2 || !/未就绪|查单请求失败/.test((e as Error).message)) throw e;
        await page.reload();
        f = await open();
      }
    }
    const { headers, cells } = table;
    columns ??= headers;
    if (headers.map(compact).join('|') !== columns.map(compact).join('|')) throw Error('S6 跨日查询表头不一致');
    // 跨日也要先排除错日或旧响应，再合并去重。两边各命中一条时不得算作唯一匹配。
    if (days.length > 1) validatedOrders(venue, member, date, headers, cells);
    all.push(...cells);
  }
  return { headers: columns!, cells: all };
}

export async function queryOrders(page: Page, venue: Venue, member: string, day: string | readonly string[],
    attempts: readonly Attempt[], shot: (masks: Locator[]) => Promise<void>) {
  const { headers, cells } = await readOrderTable(page, venue, member, day, shot);
  return matchOrders(venue, member, day, attempts, headers, cells);
}
