import type { Attempt } from './model';

export type Resolution = {
  index: number;
  outcome: 'booked' | 'not-booked';
  ref: string;
  ticket?: string;
  issue?: string;
};

export function readResolution(env: NodeJS.ProcessEnv): Resolution | undefined {
  const { SCENARIO_VENUE_RESOLVE: number, SCENARIO_VENUE_OUTCOME: outcome,
    SCENARIO_VENUE_REF: ref, SCENARIO_VENUE_TICKET: ticket, SCENARIO_VENUE_ISSUE: issue } = env;
  if (![number, outcome, ref, ticket, issue].some(Boolean)) return;
  if (!number || !/^[1-9]\d?$/.test(number) || !ref || (outcome !== 'booked' && outcome !== 'not-booked')) {
    throw Error('人工结案需指定流水序号、结果和脱敏证据编号');
  }
  const resolution: Resolution = { index: Number(number) - 1, outcome, ref, ticket: ticket || undefined, issue: issue || undefined };
  validateResolution(resolution);
  return resolution;
}

export function validateEvidenceRef(ref: unknown): asserts ref is string {
  if (typeof ref !== 'string' || !/^[A-Z][A-Z0-9]{1,9}-\d{1,8}$/.test(ref)) {
    throw Error('请使用脱敏的复核单编号，如 QA-123');
  }
}

function validateResolution({ index, outcome, ref, ticket, issue }: Resolution) {
  validateEvidenceRef(ref);
  if (!Number.isInteger(index) || index < 0) throw Error('复核序号无效');
  if (outcome === 'booked') {
    if (typeof ticket !== 'string' || !/^[A-Za-z0-9]{6}$/.test(ticket) ||
        (issue !== undefined && (typeof issue !== 'string' || !/^(?:\d{8}-)?\d{1,10}$/.test(issue)))) {
      throw Error('已入账需提供后台单号尾六位，彩票另需期号');
    }
  } else if (outcome !== 'not-booked' || ticket !== undefined || issue !== undefined) {
    throw Error('未入账不能同时提供票号或期号');
  }
}

// 仅生成供后台查询的候选。未完成 S6、查询冲突或写入中断时，原始 pending 保持不变。
export function reviewCandidate(attempts: readonly Attempt[], resolution: Resolution, at = Date.now()): Attempt {
  validateResolution(resolution);
  const { index, outcome, ref, ticket, issue } = resolution;
  const old = attempts[index];
  // 钱包仍未核清时，允许追加一次迟到订单的更正。已入账不得逆向改成未入账。
  const late = old?.status === 'not-booked' && outcome === 'booked' && old.review && old.review.ref !== ref;
  // 逐笔核价后，汇总查询仍可能首次出现后台价差。是否已有 S6 凭证由 Journal 校验。
  const priceReview = old?.status === 'accepted' && old.previewOdds !== undefined && outcome === 'booked';
  if ((!priceReview && !late && old?.status !== 'pending') || !Number.isSafeInteger(at) ||
      at < (old.review?.at ?? old.startAt ?? old.at)) throw Error('指定流水并非当前待核记录或复核时间无效');
  if (outcome === 'not-booked') {
    if (old.previewOdds !== undefined && old.before !== undefined) throw Error('有扣款回执，不可登记未入账');
    if (at - (old.startAt ?? old.at) < 30 * 60_000) throw Error('未满 30 分钟复查节点，不能确认未入账');
  } else {
    if ((old.venue === 'OP彩票') !== !!issue) throw Error('仅彩票已入账需要指定期号');
    if (old.ticket && old.ticket !== ticket) throw Error('与原回执尾号不符');
    if (attempts.some(a => a !== old && a.venue === old.venue && (a.ticket === ticket ||
        (issue && a.issue?.split('-').pop() === issue.split('-').pop())))) throw Error('不可复用其他流水的注单或期号');
  }
  return { ...old, status: outcome, ticket, issue, review: { at, ref } };
}

export function needsQuery(a: Attempt) {
  // 再次确认钱包时仍要排除迟到的入账记录。
  return a.status !== 'not-submitted';
}

// 关闭只读时仍能独立查单。写模式须在开启并回读成功后才可把基线传给 S3。
export function switchStatus(enabled: boolean, write: boolean) {
  if (enabled === true) return 'PASS';
  if (enabled === false && !write) return 'WARN';
  throw Error('自动转账未确认开启，禁止进场');
}

export type Matches = {
  matchedAttempts: readonly Attempt[];
  possibleAttempts: readonly Attempt[];
  slotPayouts: ReadonlyMap<Attempt, number>;
  oddsChecks?: ReadonlyMap<Attempt, { backend?: number; issue?: string }>;
};

export function confirmPrice(a: Attempt, backend?: number) {
  if (a.previewOdds === undefined || !Number.isFinite(a.previewOdds) || a.previewOdds <= 1 ||
      (a.receiptOdds === undefined && backend === undefined) ||
      [a.receiptOdds, backend, a.backendOdds].some(price => price !== undefined && price !== a.previewOdds)) {
    throw Error('成交赔率缺失或与预览不符，保留待核，禁止补投');
  }
}

export function ordersVerified(expected: readonly Attempt[], rows: Matches, inFlight?: Attempt) {
  if (inFlight && (inFlight.previewOdds === undefined && inFlight.venue !== 'PP电子' ||
      inFlight.status !== 'pending' || !expected.includes(inFlight))) throw Error('待核流水不符');
  for (const a of expected) {
    const matched = rows.matchedAttempts.includes(a);
    if (a.status === 'not-booked') {
      if (matched || rows.possibleAttempts.includes(a)) throw Error('存在可能关联的后台记录，不能确认未入账');
    } else if (!matched) {
      return false;
    } else if ((a.status === 'accepted' || a === inFlight) && a.venue === 'PP电子' && a.payout === undefined && !rows.slotPayouts.has(a)) {
      throw Error('PP 电子缺少唯一匹配的后台派彩');
    } else if (a.status === 'pending' && a !== inFlight) {
      throw Error('后台有匹配行，原流水待核，请人工核实后使用 --resolve');
    } else if (a.previewOdds !== undefined && !(a.status === 'booked' && a.review)) {
      const price = rows.oddsChecks?.get(a);
      if (!price || price.issue) throw Error(price?.issue ?? '未完成成交赔率核对');
      confirmPrice(a, price.backend);
    }
  }
  return true;
}
