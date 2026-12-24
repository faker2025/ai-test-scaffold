// 由调用方持有该会员的占用登记。只有 begin 落盘成功才允许点击一次。
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { precision, units } from '../娱乐场馆游戏投注与资金对账/accounting';
import { ownerId as accountId, UnresolvedRound } from '../娱乐场馆游戏投注与资金对账/run';
import { providers, kinds, type Order, type Provider, type Slip } from './model';

// adjustment 由相邻两张的余额推算，重读旧流水也能还原，无须改写原始事件。
type Item = { order: Order; before: number; after?: number; adjustment: number };
type Event =
  | { action: 'begin'; order: Order; before: number }
  | { action: 'accept'; after: number; ticket?: string }
  | { action: 'verified'; at: number }
  | { action: 'reviewed'; at: number; ref: string };

const ownerId = (member: string) => accountId(member.trim().toLowerCase());

/** 下一张的最低期初余额。场馆上下分只转整数，切换 OP、EB 时允许少不到 1 元的小数尾款，同场馆内不允许减少 */
export function minNext(after: number, switched: boolean) {
  return Math.max(0, units(after) - (switched ? precision - 1 : 0)) / precision;
}

/** 逐张账变表里「两张之间的余额变动」一格 */
export function gapNote(change: Pick<Item, 'order' | 'before' | 'adjustment'>, last?: Pick<Item, 'order' | 'after'>) {
  const { adjustment, before, order } = change;
  if (!last) return '—';
  if (!adjustment) return '未变';
  if (adjustment > 0) return '余额增加 ' + adjustment.toFixed(2) + '，来源未核';
  const tail = units(before) >= units(minNext(last.after!, last.order.provider !== order.provider));
  return '余额减少 ' + (-adjustment).toFixed(2) + (tail ? '，切换场馆的小数尾款，属正常' : '，需人工复核');
}

function ledgerPath(root: string, run: string) {
  const date = run.slice(0, 4) + '-' + run.slice(4, 6) + '-' + run.slice(6, 8);
  if (!/^\d{8}-(?!00)\d\d$/.test(run) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date) throw Error('轮次应为 YYYYMMDD-NN');
  return join(root, run + '.jsonl');
}

const team = (name: string) => name.normalize('NFKC').toLowerCase().replace(/\s/g, '');

function validateSlip(slip: Slip, before: number, items: Item[]) {
  const { provider, kind, amount, legs } = slip;
  if ((provider !== 'OP' && provider !== 'EB') || (kind !== 'single' && kind !== 'double') ||
      !Array.isArray(legs) || legs.length !== (kind === 'single' ? 1 : 2)) throw Error('场馆、单关或 2 串 1 项数错误');
  const games = new Set<string>();
  for (const { home, away, odds, pick } of legs) {
    const teams = [team(home), team(away)].sort();
    if (!teams[0] || teams[0] === teams[1] || !odds.trim() || (pick !== undefined && !pick.trim())) {
      throw Error('对阵、赔率或选项缺失');
    }
    games.add(JSON.stringify(teams));
  }
  if (games.size !== legs.length) throw Error('2 串 1 必须来自两场不同比赛');
  if (items.some(i => i.order.provider === provider && i.order.kind === kind)) throw Error('本轮该场馆该类型已经提交，禁止重投');
  if (!units(amount) || amount > 10 || units(before) < units(amount)) throw Error('整张金额须大于零且不超过 10 和可用余额');
}

export class SportsLedger {
  private readonly items: Item[] = [];
  private closed?: 'verified' | 'reviewed';
  private canAccept = false;
  private constructor(private file: string, private owner: string, private writable: boolean, private size: number,
    private only?: Provider) {}

  get orders(): Order[] { return structuredClone(this.items.map(i => i.order)); }
  get changes() { return structuredClone(this.items); }
  /** 本轮投哪些场馆，旧流水没记就是两家都投 */
  get scope(): readonly Provider[] { return this.only ? [this.only] : providers; }
  get pending() { return this.items.length > 0 && this.items.at(-1)?.after === undefined; }
  get complete() { return this.items.length === this.scope.length * kinds.length && !this.pending; }
  private get hasDebitGap() { return this.items.some((item, n) => n > 0 && this.isGap(this.items[n - 1], item.order, item.before)); }
  private isGap(last: Item, order: Order, before: number) {
    return units(before) < units(minNext(last.after!, last.order.provider !== order.provider));
  }
  get verified() { return this.closed === 'verified' && !this.hasDebitGap; }
  get reviewed() { return this.closed === 'reviewed'; }

  static create(root: string, run: string, member: string, only?: Provider) {
    const file = ledgerPath(root, run), owner = ownerId(member);
    mkdirSync(root, { recursive: true });
    if (existsSync(file)) throw Error('轮次已使用，只能 --check 原轮次');
    const open = SportsLedger.unsettled(root, member);
    if (open) throw new UnresolvedRound(open, '体育单关串关未核流水');
    const header = JSON.stringify({ version: 1, run, owner, only }) + '\n';
    writeFileSync(file, header, { flag: 'wx', flush: true });
    return new SportsLedger(file, owner, true, Buffer.byteLength(header), only);
  }

  // 返回该会员尚未结案的轮次号。娱乐场馆场景开新一轮前也用它检查。
  static unsettled(root: string, member: string, except?: string) {
    if (!existsSync(root)) return;
    const owner = ownerId(member);
    return readdirSync(root).filter(name => /^\d{8}-\d\d\.jsonl$/.test(name)).map(name => name.slice(0, -6))
      .filter(id => id !== except).find(id => {
        const old = SportsLedger.load(root, id);
        return old.owner === owner && old.items.length > 0 && !old.verified && !old.reviewed;
      });
  }

  static read(root: string, run: string, member: string, intent: 'check' | 'reviewed' = 'check') {
    const ledger = SportsLedger.load(root, run);
    if (ledger.owner !== ownerId(member)) throw Error('原轮次与当前会员不符');
    if (!ledger.items.length) throw Error('原轮次无注单，未执行查单或人工结案');
    if (ledger.hasDebitGap && intent !== 'reviewed') {
      throw Error('原轮次相邻注单余额不连续，禁止自动核实或续跑，请人工核对');
    }
    return ledger;
  }

  // 须持有占用登记。只允许已经连续扣款且后台逐笔核实的前缀，绝不重试任何 begin。
  static async resume(root: string, run: string, member: string, amount: number,
      verify: (orders: Order[]) => Promise<void>) {
    const ledger = SportsLedger.read(root, run, member);
    const sequence = ledger.scope.flatMap(p => kinds.map(k => p + '/' + k));
    if (ledger.closed || ledger.pending || ledger.complete ||
        ledger.items.some(({ order }, index) =>
          sequence[index] !== order.provider + '/' + order.kind || order.amount !== amount)) {
      throw Error('仅允许同金额、连续扣款且未完成的原轮次续跑，禁止重投');
    }
    const open = SportsLedger.unsettled(root, member, run);
    if (open) throw new UnresolvedRound(open, '体育单关串关未核流水');
    await verify(ledger.orders);
    if (statSync(ledger.file).size !== ledger.size) throw Error('原流水已变化，请重新核实');
    ledger.writable = true;
    return ledger;
  }

  private static load(root: string, run: string) {
    const file = ledgerPath(root, run);
    try {
      const data = readFileSync(file, 'utf8');
      if (!data.endsWith('\n')) throw Error();
      const [header, ...events] = data.slice(0, -1).split('\n').map(line => JSON.parse(line));
      if (header.version !== 1 || header.run !== run || !/^[0-9a-f]{64}$/.test(header.owner) ||
          (header.only !== undefined && !providers.includes(header.only))) throw Error();
      const ledger = new SportsLedger(file, header.owner, false, Buffer.byteLength(data), header.only);
      for (const event of events) ledger.apply(event, false);
      return ledger;
    } catch {
      throw Error('轮次 ' + run + ' 流水缺失或损坏，请人工核实，禁止补投');
    }
  }

  begin(slip: Slip, before: number) {
    if (!this.writable) throw Error('复查禁止提交');
    // 只保留查单所需字段，避免附带页面对象、账号或完整票号。
    const { provider, kind, amount } = slip;
    const legs = slip.legs.map(({ home, away, odds, pick }) =>
      pick === undefined ? { home, away, odds } : { home, away, odds, pick });
    this.apply({ action: 'begin', before, order: { provider, kind, amount, legs, at: Date.now() } }, true);
    this.canAccept = true;
  }

  accept(after: number, ticket?: string) {
    if (!this.canAccept) throw Error('本次没有可受理的提交，禁止重复确认或更改扣款');
    this.canAccept = false;
    this.apply({ action: 'accept', after, ticket }, true);
  }

  markVerified() {
    if (this.hasDebitGap) throw Error('相邻注单余额不连续，禁止自动核实');
    if (!this.verified) this.apply({ action: 'verified', at: Date.now() }, true);
  }

  closeReviewed(ref: string) {
    if (this.writable) throw Error('人工结案只允许在原轮次 --check 时执行');
    this.apply({ action: 'reviewed', at: Date.now(), ref }, true);
  }

  // 新写入和重读走同一套校验。人工复核只追加凭证，保留原始受理与余额状态。
  private apply(event: Event, save: boolean) {
    // 旧版可能已错误地标记跨场馆少款轮次为 verified，只允许追加一次人工结案。
    if (this.closed && !(event.action === 'reviewed' && this.closed === 'verified' && this.hasDebitGap)) {
      throw Error('本轮已核实或已人工结案');
    }
    const last = this.items.at(-1);
    let adjustment = 0;
    if (event.action === 'begin') {
      if (this.pending || event.order.ticket !== undefined) throw Error('存在待核注单或提交状态错误');
      if (!Number.isSafeInteger(event.order.at) || event.order.at <= 0) throw Error('提交时间无效');
      if (!this.scope.includes(event.order.provider)) throw Error('该场馆不在本轮范围内');
      validateSlip(event.order, event.before, this.items);
      // 切换 OP/EB 也要与全局上一张衔接，只放过不到 1 元的尾款。历史负差仅供人工核查。
      if (last) adjustment = (units(event.before) - units(last.after)) / precision;
      if (save && last && this.isGap(last, event.order, event.before)) throw Error('相邻注单余额不连续，禁止提交');
    } else if (event.action === 'accept') {
      if (!last || !this.pending || units(last.before) - units(event.after) !== units(last.order.amount)) {
        throw Error('余额扣减与整张金额不符，保留待核');
      }
      const ticket = event.ticket;
      if (ticket !== undefined && (typeof ticket !== 'string' || !/^[A-Za-z0-9]{1,6}$/.test(ticket) ||
          this.items.some(i => i.order.provider === last.order.provider && i.order.ticket === ticket))) {
        throw Error('注单尾号异常或重复，保留待核');
      }
    } else {
      if (!last || !Number.isSafeInteger(event.at) || event.at < last.order.at) throw Error('缺少原投注流水或复核时间异常');
      if (event.action === 'verified') {
        if (!this.complete) throw Error('本轮订单的扣款尚未全部核实');
      } else if (event.action === 'reviewed') {
        if (typeof event.ref !== 'string' || !/^[A-Z][A-Z0-9]{1,9}-\d{1,8}$/.test(event.ref)) throw Error('需要脱敏证据编号，如 QA-123');
        if (this.pending && event.at - last.order.at < 30 * 60_000) throw Error('待核提交未满 30 分钟，不能人工结案');
      } else throw Error('未知流水动作');
    }
    if (save) {
      if (statSync(this.file).size !== this.size) throw Error('原流水已变化，请重新核实');
      const line = JSON.stringify(event) + '\n';
      appendFileSync(this.file, line, { flush: true });
      this.size += Buffer.byteLength(line);
    }
    if (event.action === 'begin') this.items.push({ order: event.order, before: event.before, adjustment });
    else if (event.action === 'accept') {
      last!.after = event.after;
      if (event.ticket !== undefined) last!.order.ticket = event.ticket;
    } else this.closed = event.action;
  }
}
