import { closeSync, fsyncSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { connectionProblem } from '../_lib/managed-browser';
import type { Bet, Visit } from './ai';
import { safeReason, scrub } from './evidence';
import type { Venue } from './model';

// wallet 是钱包页上用来确认余额已加载的场馆名，按类型随机时场馆还没定，借用配置里的第一个
export type Job = { kind?: string; venue: string; wallet: Venue };
type Guard = { check(): void };

// 只允许场馆自身的问题沿用逐场处理。页面丢失、浏览器断线或受管操作失效必须中断整轮。
export function checkConnection(guard: Guard | undefined, error: unknown) {
  guard?.check();
  if (connectionProblem(error)) throw error;
}

// 页面方法可能只报告元素超时，同一时刻断线事件提供了更明确的中断原因。
export function currentError(guard: Guard | undefined, error: unknown) {
  try { guard?.check(); } catch (lost) { return lost; }
  return error;
}

// 导航失败后页面可能仍停留在钱包或上一场，不要在这张页面上继续点击。
export async function loadHome(guard: Guard & { activity(): Promise<void> },
    navigate: () => Promise<{ status(): number } | null>) {
  guard.check();
  let response;
  try {
    response = await navigate();
  } catch (e) {
    checkConnection(guard, e);
    return '首页未打开：' + safeReason(e);
  }
  guard.check();
  if (!response) return '首页未打开：没有收到页面响应';
  if (response.status() >= 400) return '首页未打开：HTTP ' + response.status();
  await guard.activity();
}

export async function visitVenues(jobs: readonly Job[], visits: Visit[], guard: Guard, steps: {
  play(job: Job, draft: Visit): Promise<Visit>;
  recover(wallet: Venue): Promise<boolean>;
  progress(visit: Visit): Promise<void>;
}) {
  for (const job of jobs) {
    guard.check();
    const from = Date.now();
    // 点击前写入流水的尝试也记在 draft 上。play 中途抛错时，报告仍能指出需要复核的原单。
    const visit: Visit = { kind: job.kind, venue: job.venue, from, to: from, bets: [], picks: [] };
    visits.push(visit);
    try {
      Object.assign(visit, await steps.play(job, visit));
      guard.check();
      visit.returned = await steps.recover(job.wallet);
      guard.check();
    } catch (e) {
      const error = currentError(guard, e);
      const reason = connectionProblem(error);
      if (reason) {
        visit.problem = reason;
        visit.interrupted = true;
        visit.returned ??= false;
        visit.to = Date.now();
      }
      throw error;
    }
    if (visit.silent) break;
    if (visits.length < jobs.length) await steps.progress(visit);
  }
}

// 只保存脱敏类别、未开始的场馆和各次进场的状态，不复制原始异常或再记一笔投注。
export function interruption(reason: string, names: readonly string[], visits: readonly Visit[]) {
  return {
    reason: scrub(reason),
    remaining: names.slice(visits.length).map(scrub),
    states: visits.map(({ interrupted, returned, to }) => ({ interrupted, returned, to })),
  };
}
type Interruption = ReturnType<typeof interruption>;

export function interruptionText(stop: Interruption, run: string) {
  return '[中断] ' + stop.reason + (stop.remaining.length ? '，未执行：' + stop.remaining.join('、') : '') +
    '。停止本轮，已记录的尝试只按原轮次 ' + run + ' 复核，不补投。';
}

// 只写本轮独占创建的文件。创建失败、同名历史轮次和 --check 不会得到可追加的句柄。
export function createVenueLedger(file: string, count: number) {
  const fd = openSync(file, 'ax', 0o600);
  const save = (entry: object) => {
    writeFileSync(fd, JSON.stringify(entry) + '\n');
    fsyncSync(fd);
  };
  try { save({ count }); } catch (e) { closeSync(fd); throw e; }
  return { save, close: () => closeSync(fd) };
}

// 兼容早期只有 count、visit、venue、bet 的流水。复核只补充订单证据，不改变中断和钱包结论。
export function readVenueLedger(file: string, run: string) {
  const visits: Visit[] = [], notes: string[] = [];
  let count: number | undefined;
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const entry: { count?: number; visit?: Visit; venue?: string; bet?: Bet; interruption?: Interruption } = JSON.parse(line);
    count = entry.count ?? count;
    if (entry.visit) visits.push({ ...entry.visit, bets: [] });
    const last = visits.at(-1);
    if (entry.venue && last) last.venue = entry.venue;
    if (entry.bet && last) {
      last.bets.push(entry.bet);
      last.picks = [entry.bet.game];
      last.to = Math.max(last.to, entry.bet.at);
    }
    if (entry.interruption) {
      const stop = entry.interruption;
      if (stop.states.length !== visits.length) throw Error('中断记录与场馆流水不一致，请人工复核');
      notes.push(interruptionText(stop, run));
      stop.states.forEach((state, i) => {
        visits[i].to = Math.max(visits[i].to, state.to);
        visits[i].returned = state.returned;
        if (state.interrupted) {
          visits[i].interrupted = true;
          visits[i].problem = stop.reason;
        }
      });
    }
  }
  return { count, visits, notes };
}

// 后台每分钟轮询之间也要及时响应断线。等待期间仅检查本地状态，不产生虚假活动。
export function reviewClock(guard: Guard) {
  return { now: Date.now, wait: async (ms: number) => {
    const end = Date.now() + ms;
    guard.check();
    while (Date.now() < end) {
      await delay(Math.min(250, end - Date.now()));
      guard.check();
    }
  } };
}
