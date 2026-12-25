// 整轮只使用一个本地流水目录。Playwright 清理 outputDir 不会影响这些文件。
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { policyAllowed, venues, type Venue, type Attempt, type PlayContext, type Receipt } from './model';
import { confirmPrice, ordersVerified, readResolution, reviewCandidate, validateEvidenceRef, type Matches, type Resolution } from './review';
import { isSports, precision, settleSlot, sportsAfter, sportsOpening, units } from './accounting';

export const localDay = (ms = Date.now()) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
export const localTime = (ms = Date.now()) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
export type Mode = 'preview' | 'review' | 'date' | 'check' | 'new';
export type Plan = {
  mode: Mode; run: string; only: Venue[]; count: number; limit: number; prepare?: boolean;
  h40: boolean; reviewed: boolean; walletReviewed?: Venue; walletRef?: string; resolution?: Resolution;
};

export function requireSafe(condition: unknown, why: string): asserts condition {
  if (!condition) throw Error(why);
}
// UAT 靠域名识别。其他环境由测试负责人在配置里写 sandbox = true，确认该环境用模拟额度。
export function requireTestEnv(e: NodeJS.ProcessEnv) {
  const name = e.TESTENV_NAME;
  requireSafe(name && (!e.AI_TEST_ENV || e.AI_TEST_ENV === name) &&
    (!e.TESTENV_PRODUCTION || e.TESTENV_PRODUCTION === 'false'), '环境不一致或为生产环境，禁止运行');
  requireSafe(name === 'uat' || e.TESTENV_SANDBOX?.toLowerCase() === 'true',
    '该环境未登记 sandbox = true，须由测试负责人确认使用模拟额度后再运行');
}
export const isTestHost = (url: URL, e: NodeJS.ProcessEnv) => e.TESTENV_NAME !== 'uat' || /uat/i.test(url.hostname);

// 流水归属按环境加会员区分，同名会员在不同环境互不影响。UAT 的算法不变，旧流水照常可读。
export function ownerId(member: string) {
  requireSafe(member.trim(), '缺少会员');
  return createHash('sha256').update((process.env.TESTENV_NAME || 'uat') + '/' + member).digest('hex');
}

const validDay = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
const validRun = (s: string) => /^\d{8}-(?!00)\d\d$/.test(s) &&
  validDay(s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8));

// 只拼接校验过的轮次号，不输出其他流水内容。
export class BrokenRound extends Error {
  constructor(run: string, reason: '流水损坏或归属不明' | '后台核单凭证与已受理流水不符') {
    requireSafe(validRun(run), '轮次号异常，请人工核查');
    super(run + ' ' + reason + '，禁止新增，请人工检查原流水');
  }
}

export function planFrom(env: NodeJS.ProcessEnv, today = localDay()): Plan {
  const mode = env.SCENARIO_VENUE_MODE ?? 'preview';
  requireSafe(mode === 'preview' || mode === 'review' || mode === 'date' || mode === 'check' || mode === 'new', '不支持的执行模式');
  const run = env.SCENARIO_VENUE_RUN || (mode === 'review' ? today : '');
  const scope = env.SCENARIO_VENUE_ONLY ?? '*';
  const only = scope === '*' ? venues.filter(v => v !== '双赢棋牌') as Venue[] :
    scope.split(',').map(s => s.trim()) as Venue[];
  requireSafe(only.every(v => venues.includes(v)) && new Set(only).size === only.length, '场馆为空、重复或不在场景范围内');
  const count = Number(env.SCENARIO_VENUE_COUNT ?? '2');
  const limit = Number(env.SCENARIO_VENUE_LIMIT ?? '10');
  const h40 = env.SCENARIO_VENUE_H40 === '1';
  const reviewed = env.SCENARIO_VENUE_EB_REVIEWED === '1';
  requireSafe([1, 2].includes(count) && Number.isInteger(limit) && limit >= 1 && limit <= 10, '每场 1 或 2 笔，常规上限 1 至 10');
  requireSafe(!h40 || (count === 2 && only.includes('EB真人') && limit === 10), 'H40 例外只适用于 EB 真人第 2 笔，首笔 F08 为 10');
  if (mode === 'review' || mode === 'date') requireSafe(validDay(run), '无效查询日期');
  if (mode === 'check' || mode === 'new') requireSafe(validRun(run), '轮次应为 YYYYMMDD-NN，序号 01 至 99');
  if (mode !== 'preview') {
    requireTestEnv(env);
    requireSafe(!env.SCENARIO_DRY_RUN || env.SCENARIO_DRY_RUN === '0', '当前为预演。请清除 SCENARIO_DRY_RUN 后再运行在线模式');
    requireSafe(!env.SCENARIO_TRACE || env.SCENARIO_TRACE === '0', '本场景禁用含明文输入的跟踪记录');
    const configured = env.TESTENV_VENUES?.split(',').map(s => s.trim());
    if (mode !== 'check') requireSafe(only.every(v => configured?.includes(v)), '未在环境配置 venues 中启用所选场馆');
  }
  if (mode === 'new') {
    requireSafe(run.startsWith(today.replace(/-/g, '') + '-'), '只允许当天新轮次，历史轮次请用 --check');
    requireSafe(env.SCENARIO_VENUE_SANDBOX === '1', '需要本轮模拟额度授权');
    requireSafe(!only.includes('双赢棋牌'), '双赢棋牌尚无可用投注路径，仅支持只读查询');
    requireSafe(!only.includes('EB体育') || reviewed, 'EB 体育历史未决尝试须先复核，再使用 --eb-reviewed 授权新赛事');
  }
  const walletReviewed = env.SCENARIO_VENUE_WALLET_REVIEWED || undefined;
  if (walletReviewed) requireSafe(mode === 'check' && venues.includes(walletReviewed as Venue) && env.SCENARIO_VENUE_SANDBOX !== '1',
    '人工确认余额只允许在 --check 时指定一个场馆');
  const walletRef = walletReviewed ? env.SCENARIO_VENUE_REF : undefined;
  if (walletReviewed) validateEvidenceRef(walletRef);
  const resolution = readResolution(walletReviewed ? { ...env, SCENARIO_VENUE_REF: undefined } : env);
  requireSafe(!resolution || (mode === 'check' && !walletReviewed && env.SCENARIO_VENUE_SANDBOX !== '1'),
    '人工结案仅限单独 --check，不能合并投注或钱包复核');
  const prepare = env.SCENARIO_VENUE_PREPARE === '1';
  requireSafe(!prepare || mode === 'new' && !h40 && only.every(v => isSports(v) || v === 'EB真人'),
    '定位检查仅支持体育、电竞和真人 F08 的独立新轮次');
  const plan = { mode, run, only, count, limit, h40, reviewed, walletReviewed, walletRef, resolution, prepare } as Plan;
  if (mode === 'new' || mode === 'preview') for (const venue of only) amounts(plan, venue);
  return plan;
}

export function amounts(plan: Pick<Plan, 'count' | 'limit' | 'h40'>, venue: Venue): number[] {
  const values: Record<Venue, number[]> = {
    OP体育: [10, 10], EB体育: [5, 3], OP电竞: [2, 3], EB真人: [10, plan.h40 ? 20 : 10],
    PP电子: [4, 4], OP彩票: [1, 1], 双赢棋牌: [],
  };
  const picks = values[venue].slice(0, plan.count);
  requireSafe(picks.every((n, i) => n <= plan.limit ||
    (venue === 'EB真人' && plan.h40 && i === 1 && n === 20)), venue + ' 计划金额超过本轮上限，请用 --only 去掉该场馆或提高 --limit');
  return picks;
}

export function describe(plan: Plan) {
  if (plan.prepare) return plan.only.join('、') + '，定位检查，自动进出场及预览，禁止提交';
  if (plan.mode === 'check') return '仅查原轮次 ' + plan.run + '，钱包待核时登录前台回收余额并核对' +
    (plan.walletReviewed ? '，登记钱包人工复核 ' + plan.walletReviewed + '，证据 ' + plan.walletRef : '') +
    (plan.resolution ? '，人工复核流水 #' + (plan.resolution.index + 1) + '，证据 ' + plan.resolution.ref : '');
  if (plan.mode === 'date' || plan.mode === 'review') {
    return plan.run + '，' + plan.only.join('、') + '，不进场、不改开关、不投注';
  }
  const summary = plan.only.map(v => v + ' ' + (amounts(plan, v).join(' + ') || '跳过')).join('，');
  return '单笔上限 ' + plan.limit + '，' + (plan.h40 ? '仅 H40 闲 20 例外' : '无例外') + '。' + summary;
}

// 流水目录随账号文件配置，换工作区也读同一份历史。目录不全时停止，避免空目录让防重失效。
export function ledgerRoot(source: NodeJS.ProcessEnv) {
  const dir = source.TESTENV_LEDGER_DIR;
  if (!dir) return '.playwright-mcp';
  requireSafe(path.isAbsolute(dir), '固定流水目录须为绝对路径');
  requireSafe(['venue-runs', 'sports-runs'].every(name => existsSync(path.join(dir, name))),
    '固定流水目录不存在或未迁入原流水，禁止用空目录代替');
  return dir;
}

type History = Pick<Plan, 'only' | 'count' | 'limit' | 'h40'> &
  { id: string; owner: string; opened: number; walletVersion?: 1 };
type Entry = { action: 'submit' | 'start' | 'accept' | 'skip' | 'observe'; index: number; value: Attempt };
type ReviewEntry = { action: 'review'; at: number; resolution: Resolution };
type VerifiedEntry = { action: 'verified'; at: number; venue: Venue; indices: number[]; payouts?: number[] };
type Tail = { opening: number; closing: number };
type WalletEntry = { action: 'enter' | 'recovered' | 'reconciled' | 'manual' | 'checked'; venue: Venue; at: number; tail?: Tail; ref?: string };

function readHeader(root: string, run: string): History {
  const header: History = JSON.parse(readFileSync(path.join(root, run, 'plan.json'), 'utf8'));
  requireSafe(header.id === run && typeof header.owner === 'string' && /^[a-f0-9]{64}$/.test(header.owner) &&
    Array.isArray(header.only) && header.only.length && new Set(header.only).size === header.only.length &&
    header.only.every(v => venues.includes(v)) && (header.walletVersion === undefined || header.walletVersion === 1),
    '流水与当前会员或轮次不符');
  return header;
}

// 新流水和体育场景采用同一规范。老流水还要兼容配置原文的摘要。
function belongsTo(header: History, member: string) {
  return header.owner === ownerId(member.trim().toLowerCase()) || header.owner === ownerId(member);
}

function validateReceipt(venue: Venue, amount: number, receipt: Partial<Receipt>, previous: Attempt[]) {
  const { before, after, payout = 0, ticket, issue, placedAt } = receipt;
  requireSafe(before !== undefined && after !== undefined &&
    [before, after, payout].every(n => Number.isFinite(n) && n >= 0) && before >= amount &&
    Math.abs(before - amount + payout - after) < 0.0001, '扣款和派彩未核清');
  requireSafe(placedAt === undefined || Number.isSafeInteger(placedAt) && placedAt > 0, '受理时间异常');
  requireSafe(ticket === undefined || (typeof ticket === 'string' && /^[A-Za-z0-9]{1,6}$/.test(ticket) &&
    !previous.some(a => a.ticket === ticket)), '回执尾号异常或重复');
  requireSafe(issue === undefined || (typeof issue === 'string' && /^[\d-]{1,20}$/.test(issue) &&
    !previous.some(a => a.issue === issue)), '期号异常或重复');
  if (venue === 'OP彩票') requireSafe(ticket && issue, '缺少期号或单号');
}

export class Journal {
  readonly attempts: Attempt[] = [];
  private readonly verified = new Set<number>();
  private active?: Venue;
  private activeAt = 0;
  // 余额已收回，等后台核单后再核对钱包的场馆，值为进场时间
  private readonly waiting = new Map<Venue, number>();
  private readonly tails = new Map<Venue, { at: number; amount?: number }>();
  private lastSlotAt?: number;
  private tailMismatch = false;
  private readonly entered = new Set<Venue>();
  private constructor(readonly folder: string, readonly header: History, private readonly checking: boolean) {}
  get outstanding(): [Venue, number][] {
    return [...this.waiting, ...(this.active ? [[this.active, this.activeAt] as [Venue, number]] : [])];
  }
  enteredAt(venue: Venue) { return this.outstanding.find(([v]) => v === venue)?.[1]; }
  get unverifiedOrders() {
    return this.attempts.filter((a, index) => a.status === 'accepted' && !this.verified.has(index));
  }
  get previousSlotAt() { return this.lastSlotAt; }
  previousTail(venue: Venue) { return this.tails.get(venue)?.amount; }
  checkSports(venue: Venue, baseline: number, net: number, native: number | undefined, entryGame?: number, previous?: Attempt) {
    this.tailMismatch = true;
    if (previous) {
      requireSafe(previous.nativeBefore !== undefined && units(native) === units(sportsAfter(previous.nativeBefore, previous)),
        '体育或电竞原生余额与上笔结余不符，未提交');
    } else {
      sportsOpening(baseline, net, native, 0, entryGame);
    }
    this.tailMismatch = false;
  }
  checkOpening(venue: 'OP彩票' | 'PP电子', before?: number, incoming?: number) {
    if (venue === 'OP彩票' && this.previousTail(venue) === undefined) return;
    this.tailMismatch = true;
    // 场馆可能留有不到 1 元的尾款，平台不一定显示
    const opening = units(before) - units(incoming);
    requireSafe(opening >= 0 && opening < precision, venue + '进场余额与本轮转入不符，未提交');
    this.tailMismatch = false;
  }

  static open(root: string, plan: Plan, member: string) {
    requireSafe((plan.mode === 'check' || plan.mode === 'new') && validRun(plan.run), '无效流水参数');
    const owner = ownerId(member.trim().toLowerCase());
    const folder = path.join(root, plan.run);
    if (plan.mode === 'check') {
      const header = readHeader(root, plan.run);
      requireSafe(belongsTo(header, member), '流水与当前会员或轮次不符');
      const journal = new Journal(folder, header, true);
      for (const line of readFileSync(path.join(folder, 'events.jsonl'), 'utf8').split('\n').filter(Boolean)) {
        const entry: Entry | ReviewEntry | VerifiedEntry = JSON.parse(line);
        if (entry.action === 'review') journal.applyReview(entry, false);
        else if (entry.action === 'verified') journal.applyVerified(entry, false);
        else journal.apply(entry, false);
      }
      // 旧轮次没有钱包文件。新轮次缺文件或只有投注、没有对应进场记录时拒绝放行。
      if (header.walletVersion === 1) {
        for (const line of readFileSync(path.join(folder, 'wallet.jsonl'), 'utf8').split('\n').filter(Boolean)) {
          journal.wallet(JSON.parse(line), false);
        }
        requireSafe(journal.attempts.every(a => journal.entered.has(a.venue)), '缺少进场流水，请人工核对');
      }
      return journal;
    }
    mkdirSync(root, { recursive: true });
    requireSafe(!existsSync(folder), '轮次已经使用，只能 --check 原轮次。禁止重投');
    const header: History = { ...plan, id: plan.run, owner, opened: Date.now(), walletVersion: 1 };
    const journal = new Journal(folder, header, false);
    for (const history of Journal.histories(root, member)) {
      for (const a of history.attempts) {
        if (a.venue === 'PP电子' && a.status !== 'not-submitted') {
          journal.lastSlotAt = Math.max(journal.lastSlotAt ?? 0, a.at);
        }
      }
      // 钱包没核清的轮次不留尾款，下次进场按页面余额重新读取
      for (const [venue, at] of history.outstanding) history.tails.set(venue, { at });
      for (const [venue, tail] of history.tails) {
        if (tail.at >= (journal.tails.get(venue)?.at ?? 0)) journal.tails.set(venue, tail);
      }
    }
    mkdirSync(folder); // 故意不用 recursive，轮次号存在时中止
    writeFileSync(path.join(folder, 'plan.json'), JSON.stringify(header), { flag: 'wx', flush: true });
    writeFileSync(path.join(folder, 'events.jsonl'), '', { flag: 'wx', flush: true });
    writeFileSync(path.join(folder, 'wallet.jsonl'), '', { flag: 'wx', flush: true });
    return journal;
  }

  // 以往轮次没核清只提醒，不拦新轮次。流水损坏、分不清投过什么时才停止。
  static histories(root: string, member: string): Journal[] {
    if (!existsSync(root)) return [];
    const histories: Journal[] = [];
    for (const run of readdirSync(root).filter(validRun).sort()) {
      let history: Journal;
      try {
        if (!belongsTo(readHeader(root, run), member)) continue;
        history = Journal.open(root, { mode: 'check', run, only: [], count: 1, limit: 10,
          h40: false, reviewed: false }, member);
      } catch (error) {
        if (error instanceof BrokenRound) throw error;
        throw new BrokenRound(run, '流水损坏或归属不明');
      }
      histories.push(history);
    }
    return histories;
  }

  // 仅在最终 S6 用完整场馆结果核销。人工 review 有单独的核验与事件，不能替代其他受理单的凭证。
  confirmOrders(venue: Venue, rows: Matches) {
    const indices = this.unverifiedIndices(venue);
    if (!indices.length) return 0;
    requireSafe(ordersVerified(indices.map(i => this.attempts[i]), rows), '场馆后台注单未逐笔核齐');
    const unpaid = venue === 'PP电子' && indices.some(i => this.attempts[i].payout === undefined);
    this.applyVerified({ action: 'verified', venue, indices, at: Date.now(),
      payouts: unpaid ? indices.map(i => rows.slotPayouts.get(this.attempts[i])!) : undefined }, true);
    return indices.length;
  }

  // 投注时没核清的体育、电竞、PP电子单。缺前台回执也可以，凭后台唯一注单结案，体育和电竞还要赔率一致。
  // 旧流水里按弹窗推算过派彩的 PP电子 单仍由人工核实。
  settleable(venue: Venue) {
    return this.attempts.find(a => a.venue === venue && a.status === 'pending' &&
      (a.previewOdds !== undefined || venue === 'PP电子' && a.payout === undefined));
  }

  // 补查到唯一匹配后，按投注时的同一标准受理并核销，不需要人工结案。
  settle(venue: Venue, rows: Matches) {
    const pending = this.settleable(venue);
    requireSafe(pending, '没有可自动结案的待核流水');
    const earlier = this.unverifiedIndices(venue).map(i => this.attempts[i]);
    requireSafe(ordersVerified([...earlier, pending], rows, pending), '场馆后台注单未逐笔核齐');
    const index = this.attempts.indexOf(pending);
    this.apply({ action: 'accept', index, value: venue === 'PP电子'
      ? { ...pending, payout: pending.before === undefined ? rows.slotPayouts.get(pending) : undefined, status: 'accepted' }
      : { ...pending, payout: 0, status: 'accepted', backendOdds: rows.oddsChecks?.get(pending)?.backend } }, true);
    const indices = this.unverifiedIndices(venue);
    this.applyVerified({ action: 'verified', venue, indices, at: Date.now(), payouts: venue === 'PP电子'
      ? indices.map(i => this.attempts[i].payout ?? rows.slotPayouts.get(i === index ? pending : this.attempts[i])!) : undefined }, true);
  }

  private unverifiedIndices(venue: Venue) {
    return this.attempts.flatMap((a, i) =>
      a.venue === venue && a.status === 'accepted' && !this.verified.has(i) ? [i] : []);
  }

  private applyVerified(entry: VerifiedEntry, save: boolean) {
    const { indices, venue, at } = entry;
    const expected = this.unverifiedIndices(venue);
    if (!Array.isArray(indices) || !indices.length || indices.length !== expected.length ||
        !Number.isSafeInteger(at) || !indices.every((i, k) => i === expected[k] && at >= this.attempts[i].at &&
          (!entry.payouts || Number.isFinite(entry.payouts[k]) && entry.payouts[k] >= 0))) {
      throw new BrokenRound(this.header.id, '后台核单凭证与已受理流水不符');
    }
    if (save) appendFileSync(path.join(this.folder, 'events.jsonl'), JSON.stringify(entry) + '\n', { flush: true });
    indices.forEach((index, k) => {
      const a = this.attempts[index];
      if (a.payout === undefined && entry.payouts) this.attempts[index] = Object.freeze({ ...a, payout: entry.payouts[k] });
      this.verified.add(index);
    });
  }

  enter(venue: Venue) { this.wallet({ action: 'enter', venue, at: Date.now() }, true); }
  reconciled(venue: Venue, tail?: Tail) { this.wallet({ action: 'reconciled', venue, at: Date.now(), tail }, true); }
  confirmWallet(venue: Venue, ref: string) { this.wallet({ action: 'manual', venue, at: Date.now(), ref }, true); }
  // 余额已收回，并按转账记录复核过，差异写在执行记录。尾款按未知处理，下轮重新读取
  checkedWallet(venue: Venue) { this.wallet({ action: 'checked', venue, at: Date.now() }, true); }

  // 有待核单或等派彩时，余额收回后先放行下一场，后台核单后再核对钱包
  recovered(venue: Venue) { this.wallet({ action: 'recovered', venue, at: Date.now() }, true); }

  private wallet(entry: WalletEntry, save: boolean) {
    const { action, venue, at, tail } = entry;
    // 历史 manual 无编号时可读取，任何新增登记必须提供脱敏凭证。
    if (action === 'manual' && (save || entry.ref !== undefined)) validateEvidenceRef(entry.ref);
    if (action !== 'manual') requireSafe(entry.ref === undefined, '非人工登记不得填写复核编号');
    requireSafe(this.header.only.includes(venue) && Number.isSafeInteger(at) && at > 0 &&
      (!save || action === 'checked' || (action === 'manual') === this.checking), '钱包场馆或操作模式不符');
    if (action === 'enter') {
      requireSafe(!this.active && !this.entered.has(venue), '钱包未核清或场馆已进入');
      this.tailMismatch = false;
    } else if (action === 'recovered') {
      requireSafe(this.active === venue, '钱包状态不符');
    } else {
      requireSafe((action === 'reconciled' || action === 'manual' || action === 'checked') && this.enteredAt(venue) !== undefined &&
        !this.attempts.some(a => a.venue === venue && a.status === 'pending'), '钱包状态不符或存在未决提交');
    }
    requireSafe(!this.tailMismatch || action !== 'reconciled', '期初尾款不符，请单独人工复核钱包');
    const sports = isSports(venue);
    const carries = sports || venue === 'OP彩票' || venue === 'PP电子';
    if (tail) {
      requireSafe(carries && action === 'reconciled' &&
        Number.isFinite(tail.opening) && tail.opening >= 0 && (sports || tail.opening < 1) &&
        Number.isFinite(tail.closing) && tail.closing >= 0 && tail.closing < 1, '尾款异常');
    }
    if (save) appendFileSync(path.join(this.folder, 'wallet.jsonl'), JSON.stringify(entry) + '\n', { flush: true });
    if (carries && (tail || action === 'manual' || action === 'checked' || action === 'recovered')) this.tails.set(venue, { at, amount: tail?.closing });
    this.entered.add(venue);
    if (action === 'enter') {
      this.active = venue;
      this.activeAt = at;
      return;
    }
    if (action === 'recovered') this.waiting.set(venue, this.activeAt);
    else this.waiting.delete(venue);
    if (this.active === venue) this.active = undefined;
  }

  record(action: Entry['action'], index: number, value: Attempt) {
    requireSafe(!this.checking && this.active === value.venue, '非本轮已进场场馆，禁止提交');
    this.apply({ action, index, value }, true);
  }

  // 原事件保持不变。只追加一条可重放的人工结论，钱包复核必须另行进行。
  candidate(resolution: Resolution, at = Date.now()) {
    requireSafe(this.checking && !this.verified.has(resolution.index), '已核实的流水不得重复登记');
    return reviewCandidate(this.attempts, resolution, at);
  }

  resolve(resolution: Resolution, candidate: Attempt, rows: Matches) {
    const priceReview = this.attempts[resolution.index]?.status === 'accepted';
    requireSafe(this.checking && candidate.review && (priceReview || !this.header.walletVersion || this.enteredAt(candidate.venue) !== undefined),
      '仅允许在原轮次复核待核场馆');
    if (priceReview) requireSafe(rows.oddsChecks?.get(candidate)?.issue,
      '已受理的注单仅在后台核价异常时允许单独人工复核，其余请用 --check 核单');
    const entry: ReviewEntry = { action: 'review', at: candidate.review.at, resolution };
    const verified = this.candidate(resolution, entry.at);
    requireSafe(JSON.stringify(verified) === JSON.stringify(candidate) && ordersVerified([candidate], rows),
      '人工复核流水已变化或后台未能确认');
    this.applyReview(entry, true);
  }

  private applyReview(entry: ReviewEntry, save: boolean) {
    const value = this.candidate(entry.resolution, entry.at);
    if (save) appendFileSync(path.join(this.folder, 'events.jsonl'), JSON.stringify(entry) + '\n', { flush: true });
    this.attempts[entry.resolution.index] = Object.freeze(value);
  }

  // 写入与恢复共用状态机。任何记录都不能修改原尝试的场馆、时间、金额或赛事。
  private apply(entry: Entry, save: boolean) {
    const { action, index, value: a } = entry;
    const { venue, amount, at, event, status, startAt } = a;
    const old = this.attempts[index];
    const previous = this.attempts.filter((item, i) => i < index && item.venue === venue);
    const error = '投注流水异常，请人工核对';
    const priced = a.previewOdds !== undefined;
    if (priced) {
      // 已有流水未保存提交动作，且可能将未显示选项记为 not-shown。仅在回读时兼容。
      const legacy = !save && !a.submissionKind && a.oddsPolicy === 'not-shown';
      requireSafe(isSports(venue) && Number.isFinite(a.previewOdds) && a.previewOdds! > 1 &&
        (legacy || policyAllowed(venue, a.oddsPolicy)), '提交前赔率或自动接受设置异常');
      requireSafe(a.submissionKind === undefined || a.submissionKind === 'click' ||
        (a.submissionKind === 'slide' && venue === 'EB体育'), '提交动作与场馆不符');
    } else {
      requireSafe(a.oddsPolicy === undefined && a.receiptOdds === undefined && a.backendOdds === undefined &&
        a.submissionKind === undefined, error);
    }
    requireSafe(this.header.only.includes(venue) && Number.isSafeInteger(index) && index >= 0 &&
      Number.isSafeInteger(at) && at > 0 && Number.isFinite(amount) && amount > 0 &&
      (event === undefined || typeof event === 'string'), error);
    if (action === 'submit' || action === 'skip') {
      requireSafe(!priced || action === 'submit' && a.before === undefined && a.receiptOdds === undefined &&
        a.backendOdds === undefined, error);
      requireSafe(index === this.attempts.length && previous.every(item => item.status === 'accepted') &&
        status === (action === 'skip' ? 'not-submitted' : 'pending') &&
        startAt === undefined && amount === amounts(this.header, venue)[previous.length], error);
    } else {
      requireSafe(old?.status === 'pending' && old.venue === venue &&
        old.at === at && old.amount === amount && old.event === event && old.nativeBefore === a.nativeBefore &&
        old.previewOdds === a.previewOdds && old.oddsPolicy === a.oddsPolicy && old.submissionKind === a.submissionKind, error);
      if (action === 'start') {
        requireSafe(venue === 'OP彩票' && status === 'pending' && old.startAt === undefined &&
          startAt !== undefined && Number.isSafeInteger(startAt) && startAt >= at, error);
      } else if (action === 'observe' && priced) {
        requireSafe(status === 'pending' && old.before === undefined && !startAt && !a.slotBalance &&
          a.backendOdds === undefined && (a.receiptOdds === undefined || Number.isFinite(a.receiptOdds)), error);
        validateReceipt(venue, amount, a, previous);
        if (a.nativeBefore !== undefined) sportsAfter(a.nativeBefore, a);
      } else if (action === 'observe') {
        requireSafe(venue === 'PP电子' && status === 'pending' && old.before === undefined && !startAt &&
          !a.slotBalance && units(a.before) >= units(amount) && units(a.after) >= 0, error);
        // 兼容旧版 observe 中保存的推算派彩。新流水在后台核实之前不填派彩。
        if (a.payout !== undefined) validateReceipt(venue, amount, a, previous);
      } else {
        requireSafe(action === 'accept' && status === 'accepted' && old.startAt === startAt &&
          (venue !== 'OP彩票' || !!startAt), error);
        if (priced && old.before === undefined) {
          // 没有前台回执，后台赔率必须与预览一致
          requireSafe(a.before === undefined && a.after === undefined && a.backendOdds !== undefined && a.payout === 0 && !a.slotBalance, error);
          confirmPrice(a, a.backendOdds);
        } else if (priced) {
          requireSafe(old.before !== undefined && old.before === a.before && old.after === a.after &&
            old.ticket === a.ticket && old.receiptOdds === a.receiptOdds && old.placedAt === a.placedAt &&
            old.payout === a.payout, error);
          // 回执没有赔率时先受理，S6 查到后台赔率才算核实
          if (a.receiptOdds !== undefined || a.backendOdds !== undefined) confirmPrice(a, a.backendOdds);
        }
        if (venue === 'PP电子' && old.before !== undefined && a.payout === undefined) {
          requireSafe(old.before === a.before && old.after === a.after && old.payout === undefined && !a.slotBalance, error);
          requireSafe(units(a.after) + units(amount) + precision > units(a.before), 'PP 电子扣款超出投注金额');
        } else if (venue === 'PP电子' && old.before !== undefined && old.payout === undefined) {
          // 旧流水逐笔记录了派彩和核算余额
          requireSafe(old.before === a.before && old.after === a.after && a.slotBalance && a.payout !== undefined, error);
          const last = previous.at(-1);
          requireSafe(!last || last.slotBalance?.after === a.slotBalance.before, 'PP 电子上笔结余不连续');
          const ledger = settleSlot(old, a.slotBalance.before, a.payout);
          requireSafe(ledger.after === a.slotBalance.after, 'PP 电子核算结余不符');
        } else if (venue === 'PP电子' && a.before === undefined) {
          // 没有前台回执，按后台唯一注单结案，派彩必须来自后台
          requireSafe(old.before === undefined && a.after === undefined && !a.slotBalance && old.payout === undefined &&
            Number.isFinite(a.payout) && a.payout! >= 0, error);
        } else {
          requireSafe(!a.slotBalance, error);
          if (venue === 'PP电子' && old.before !== undefined) {
            requireSafe(old.before === a.before && old.after === a.after && old.payout === a.payout, error);
          }
          if (!priced || old.before !== undefined) validateReceipt(venue, amount, a, previous);
          if (a.nativeBefore !== undefined && old.before !== undefined) {
            requireSafe(isSports(venue), error);
            sportsAfter(a.nativeBefore, a);
          }
        }
      }
    }
    if (save) appendFileSync(path.join(this.folder, 'events.jsonl'), JSON.stringify(entry) + '\n', { flush: true });
    this.attempts[index] = Object.freeze({ ...a });
  }
}

export type Play = (ctx: PlayContext) => Promise<Receipt>;
export async function playOnce(plan: Plan, journal: Journal, ctx: Pick<PlayContext, 'page' | 'venue' | 'shot'>,
    play: Play, options: { incoming?: number; baseline?: number; entryGame?: number } = {}) {
  const { venue } = ctx;
  requireSafe(plan.mode === 'new' && !plan.prepare && journal.header.id === plan.run && journal.header.only.includes(venue), '非授权轮次或场馆');
  const previous = journal.attempts.filter(a => a.venue === venue);
  const amount = amounts(plan, venue)[previous.length];
  requireSafe(amount && previous.every(a => a.status === 'accepted'), '本场次数已满或存在未决交易');
  const index = journal.attempts.length;
  let pending: Attempt | undefined;
  let submitted = false;
  let started = false;
  const context: PlayContext = {
    ...ctx, amount, previous, previousSlotAt: journal.previousSlotAt,
    async submit({ event, before, previewOdds, oddsPolicy, submissionKind }, execute) {
      requireSafe(!pending && journal.attempts.length === index, '禁止重复点击');
      requireSafe(!event || !previous.some(a => a.event === event && venue !== 'OP彩票' && venue !== 'PP电子'), '不得重复同一赛事或局号');
      if ((venue === 'OP彩票' || venue === 'PP电子') && !previous.length) {
        journal.checkOpening(venue, before, options.incoming);
      }
      if (isSports(venue) && options.incoming !== undefined) {
        requireSafe(options.baseline !== undefined, '缺少进场前的场馆余额，未提交');
        journal.checkSports(venue, options.baseline, options.incoming, before, options.entryGame, previous.at(-1));
      }
      if (isSports(venue) && previewOdds !== undefined) {
        requireSafe(Number.isFinite(previewOdds) && previewOdds > 1 &&
          policyAllowed(venue, oddsPolicy), '缺少有效预览赔率或设置，未提交');
      }
      pending = { venue, amount, at: Date.now(), status: 'pending', event, previewOdds, oddsPolicy, submissionKind,
        nativeBefore: isSports(venue) ? before : undefined };
      journal.record('submit', index, pending);
      await execute();
      submitted = true;
    },
    async startOnce(click) {
      requireSafe(submitted && pending && venue === 'OP彩票' && !pending.startAt, '禁止重复或非本笔开奖');
      pending = { ...pending, startAt: Date.now() };
      journal.record('start', index, pending);
      await click();
      started = true;
    },
  };
  let receipt: Receipt;
  try {
    receipt = await play(context);
    requireSafe(pending && submitted && (venue !== 'OP彩票' || started), '未完整执行本笔提交');
  } catch (error) {
    // 单次点击或滑动已发起，或已进入开奖流程时，不得回退成“未提交”。
    if (!pending) journal.record('skip', index, { venue, amount, at: Date.now(), status: 'not-submitted' });
    throw error;
  }
  const { before, after, payout = 0, ticket, issue, placedAt } = receipt;
  const accepted: Attempt = { ...pending, before, after, payout, issue, ticket, placedAt,
    nativeBefore: receipt.nativeBefore, status: 'accepted' };
  if (isSports(venue) && pending.previewOdds !== undefined) {
    // 点击后的价差属于待核。先保留扣款回执，任何异常都不能回退成未提交。后台注单和赔率在全部投注后由 S6 统一核对。
    accepted.receiptOdds = receipt.receiptOdds;
    journal.record('observe', index, { ...accepted, status: 'pending' });
    const observed = journal.attempts[index];
    if (observed.receiptOdds !== undefined) confirmPrice(observed);
  } else if (venue === 'PP电子') {
    // 弹窗可能不显示角分，派彩以后台为准，由 S6 统一查单后补记。
    accepted.payout = undefined;
    journal.record('observe', index, { ...accepted, status: 'pending' });
  }
  journal.record('accept', index, accepted);
  return accepted;
}
