// 仅查询已登录后台。沿用第三场的筛选、跨页校验和遮罩，原始表格不出内存，只写出本轮注单的单号。
import type { Locator, Page } from '@playwright/test';
import { setTimeout as delay } from 'node:timers/promises';
import { readOrderTable, validatedOrders } from '../娱乐场馆游戏投注与资金对账/admin';
import { localDay, localTime } from '../娱乐场馆游戏投注与资金对账/run';
import { reviewTimes } from '../娱乐场馆游戏投注与资金对账/verify';
import { kinds, providers, labelOf, type Leg, type Order, type Provider } from './model';

const venue = { OP: 'OP体育', EB: 'EB体育' } as const;
const windowMs = 60_000;
const compact = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const teamPair = (leg: Leg) => [compact(leg.home), compact(leg.away)];
type Table = Awaited<ReturnType<typeof readOrderTable>>;

function checkPlan(orders: readonly Order[]) {
  if (!orders.length) throw Error('缺少本轮待核体育注单');
  const seen = new Set<string>();
  for (const o of orders) {
    const key = o.provider + '/' + o.kind;
    if (!providers.includes(o.provider) || !kinds.includes(o.kind) || seen.has(key) ||
        !Number.isSafeInteger(o.at) || o.at <= 0 || !Number.isFinite(o.amount) || o.amount <= 0 || o.amount > 10 ||
        o.legs.length !== (o.kind === 'single' ? 1 : 2) ||
        (o.ticket !== undefined && !/^[a-z0-9]{1,6}$/i.test(o.ticket))) throw Error('体育注单参数缺失、重复或超限');
    seen.add(key);
    const pairs = new Set<string>();
    for (const leg of o.legs) {
      const pair = teamPair(leg);
      if (!pair.every(Boolean) || pair[0] === pair[1] || !/^\d+(?:\.\d+)?$/.test(leg.odds) ||
          Number(leg.odds) <= 1) throw Error('体育注单赛事或赔率不完整');
      pairs.add(JSON.stringify(pair.sort()));
    }
    if (pairs.size !== o.legs.length) throw Error('2 串 1 需要两场独立赛事');
  }
}

// 匹配偏差和同步时延分开。当地午夜前后重新计算查询日期，不用开赛日或结算日。
export function sportsDays(orders: readonly Order[], now: number) {
  const days = new Set<string>();
  for (const { at } of orders) {
    days.add(localDay(at - windowMs));
    days.add(localDay(at));
    if (localDay(at + windowMs) <= localDay(now)) days.add(localDay(at + windowMs));
  }
  return [...days].sort();
}

function field(lines: string[], name: string) {
  const values = lines.filter(line => line.startsWith(name + ':'));
  return values.length === 1 ? values[0].slice(name.length + 1) : undefined;
}

// 大小盘只规范化空白、全半角及小数末尾的零。两档盘口不能折算成均值。
function selection(value: string) {
  const s = compact(value);
  if (!/^[大小]\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)?$/.test(s)) return s;
  return s.replace(/\.\d+/g, decimal => decimal.replace(/0+$/, '').replace(/\.$/, ''));
}

function matchesLeg(lines: string[], leg: Leg) {
  const pair = field(lines, '比赛队伍'), teams = teamPair(leg);
  if (pair !== teams.join('vs') && pair !== teams.join('v')) return false;
  const odds = field(lines, '投注赔率');
  if (field(lines, '是否滚球') !== '否' || field(lines, '投注盘口') !== '欧洲盘' ||
      !odds || !/^\d+(?:\.\d+)?$/.test(odds) || Number(odds) !== Number(leg.odds)) return false;
  const pick = field(lines, '投注内容');
  return !!pick && (leg.pick === undefined || selection(leg.pick) === selection(pick));
}

function matchesContent(text: string, order: Order) {
  const lines = text.split('\n').map(compact).filter(Boolean);
  // 实测 FB「2x1*1 共2注」、OB「2串1 共2注」均为一张单内两场。仍须核对两段独立的明细。
  const type = order.kind === 'single' ? /^(?:单关|1x1\*1)$/ : /^(?:2串1(?:共2注)?|2[x×]1(?:\*1(?:共2注)?)?)$/;
  if (!type.test(lines[0])) return false;
  const starts = lines.flatMap((line, i) => line.startsWith('比赛队伍:') ? [i] : []);
  if (starts.length !== order.legs.length) return false;
  const blocks = starts.map((start, i) => lines.slice(start, starts[i + 1]));
  // 后台可倒序呈现两场，但赔率、方向和盘口必须归属于同一场。
  return order.legs.every(leg => blocks.filter(block => matchesLeg(block, leg)).length === 1) &&
    blocks.every(block => order.legs.filter(leg => matchesLeg(block, leg)).length === 1);
}

export function matchSports(provider: Provider, member: string, days: string[], orders: readonly Order[], table: Table,
    log?: (text: string) => void) {
  checkPlan(orders);
  if (orders.some(o => o.provider !== provider)) throw Error('体育注单待核场馆不一致');
  const { records, get, names } = validatedOrders(venue[provider], member, days, table.headers, table.cells);
  for (const label of ['平台/会员', '游戏场馆', '内容', '状态', '投注金额', '时间']) {
    if (names.filter(n => n === label).length !== 1) throw Error('体育注单表头缺失或不唯一');
  }
  if (names.filter(name => /^(?:注单号|投注id)(?:\/|$)/.test(name)).length !== 1) throw Error('体育注单编号列缺失或不唯一');
  const rows = records.map(record => {
    const account = get(record.row, /^平台\/会员$/);
    // 「三方账号」同格，不能仅凭包含会员文本就认领订单。
    const owners = [...account.matchAll(/(?:^|\s|--+)会员账号:\s*([^\s|/()]+)/g)];
    if (owners.length !== 1 || owners[0][1] !== member) throw Error('体育注单会员账号不符');
    const lines = get(record.row, /^状态$/).split('\n').map(compact);
    const status = field(lines, '注单状态'), settlement = field(lines, '结算状态');
    return { ...record, text: get(record.row, /^内容$/), status, settlement,
      confirmed: status === '已确认' || status === '已结算' };
  });
  const ids = new Set<string>();
  const matched = new Map<Order, string>();
  for (const order of orders) {
    const candidates = rows.filter(row => row.valid && row.confirmed && row.amount === order.amount &&
      Math.abs(row.at - order.at) <= windowMs && (!order.ticket || row.id.endsWith(order.ticket)) &&
      matchesContent(row.text, order));
    if (candidates.length > 1 || (candidates.length && ids.has(candidates[0].id))) {
      throw Error('体育注单候选不唯一或重复认领，保留原流水');
    }
    if (!candidates.length) continue;
    const row = candidates[0], label = labelOf(provider, order.kind);
    ids.add(row.id);
    matched.set(order, row.id);
    const settled = row.settlement === '未结算' || row.settlement === '已结算' ? row.settlement : '结算状态待核';
    log?.(label + ' 后台投注时间 ' + localTime(row.at) + '，' + row.status + '，' + settled +
      '，本金 ' + row.amount.toFixed(2) + '，已匹配 ' + order.legs.length + ' 场，注单号 ' + row.id);
  }
  // 时间和金额相符却没认领的，写出单号供人工对照，分清是没同步还是内容不一致
  const near = new Map(orders.filter(o => !matched.has(o)).map(o => [o, rows.filter(row => !ids.has(row.id) &&
    row.amount === o.amount && Math.abs(row.at - o.at) <= windowMs).map(row => row.id)]));
  return { matched, near, total: rows.length };
}

type Found = ReturnType<typeof matchSports>;

/** 逐张写明对上和没对上的，没对上的附后台情况 */
function progressLines(orders: readonly Order[], found: Map<Provider, Found>) {
  return orders.map(o => {
    const { matched, near, total } = found.get(o.provider)!;
    const what = labelOf(o.provider, o.kind) + ' ' + o.amount + ' 元，' + localTime(o.at), id = matched.get(o);
    if (id) return '- ✅ 已查到 ' + what + '，注单号 ' + id;
    const others = near.get(o) ?? [];
    return '- ⏳ 没查到 ' + what + '。后台所查日期该场馆共 ' + total + ' 条' + (others.length ?
      '，其中时间和金额相符、但比赛内容、赔率或状态对不上的注单号 ' + others.join('、') : '，没有时间和金额相符的');
  });
}

type Clock = { now(): number; wait(ms: number): Promise<void> };
type Query = (provider: Provider, days: string[]) => Promise<Table>;

export async function pollSports(member: string, orders: readonly Order[], query: Query, log: (text: string) => void,
    clock: Clock = { now: Date.now, wait: delay }, progress: (text: string) => void = text => console.log(text)) {
  checkPlan(orders);
  if (!member.trim()) throw Error('缺少授权会员');
  const deadlines = reviewTimes(Math.max(...orders.map(o => o.at)));
  const until = deadlines.at(-1)!;
  // 每分钟都查，同样的结果只记一次
  const logged = new Set<string>();
  const once = (text: string) => { if (!logged.has(text)) { logged.add(text); log(text); } };
  let last = '', shown = 0;
  for (;;) {
    let total = 0;
    const found = new Map<Provider, Found>();
    for (const provider of providers) {
      const group = orders.filter(o => o.provider === provider);
      if (!group.length) continue;
      const days = sportsDays(group, clock.now());
      const result = matchSports(provider, member, days, group, await query(provider, days), once);
      found.set(provider, result);
      const matched = [...result.matched.keys()].map(o => labelOf(o.provider, o.kind));
      total += matched.length;
      once(provider + ' 体育 ' + days.join('、') + '，逐笔匹配 ' + matched.length + '/' + group.length +
        (matched.length ? '，' + matched.join('、') : ''));
    }
    const now = clock.now(), lines = progressLines(orders, found), text = lines.join('\n');
    // 有变化马上报，没变化每 5 分钟报一次，免得看起来像卡住
    if (text !== last || now - shown >= 5 * 60_000) {
      progress('[核单进展] ' + localTime(now) + ' 已对上 ' + total + '/' + orders.length + ' 张\n' + text + '\n' +
        (total === orders.length ? '全部对上，不再查询' : now >= until ? '已到截止时间，不再查询' : '每分钟查一次，最晚 ' + localTime(until) + ' 结束，不补投'));
      last = text;
      shown = now;
    }
    if (total === orders.length) return;
    while (deadlines.length && deadlines[0] <= now) deadlines.shift();
    const next = deadlines.shift();
    if (next === undefined) lines.filter(line => line.includes('没查到')).forEach(line => once(line.slice(2)));
    if (next === undefined) throw Error('体育注单未逐笔核齐，需复核串型、两场明细或同步状态，禁止补投');
    await clock.wait(next - now);
  }
}

export async function verifySports(page: Page, member: string, orders: readonly Order[],
    shot: (label: string, masks: Locator[]) => Promise<void>, log: (text: string) => void, progress?: (text: string) => void): Promise<void> {
  await pollSports(member, orders, (provider, days) => {
    let frame = 0; // 每次查询都从 1 编号，同名截图只留最后一次的结果
    return readOrderTable(page, venue[provider], member, days,
      masks => shot('admin-' + provider.toLowerCase() + '-' + (++frame), masks));
  }, log, undefined, progress);
}
