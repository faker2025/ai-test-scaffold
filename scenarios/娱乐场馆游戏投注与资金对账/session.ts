import { join } from 'node:path';
import { SportsLedger } from '../体育单关串关与资金对账/ledger';
import { lockRun } from '../_lib/run-lock';
import { Journal, type Plan, UnresolvedRound } from './run';

// 后台同账号换窗口会使前一个会话失效，纯查询也必须先登记占用。
export async function openSession(plan: Plan, root: string, member: string, adminUser: string) {
  if (plan.mode === 'preview') throw Error('离线预演不应打开会话');
  const release = await lockRun([member, adminUser]);
  try {
    if (plan.mode === 'new') {
      const run = SportsLedger.unsettled(join(root, 'sports-runs'), member);
      if (run) throw new UnresolvedRound(run, '体育单关串关未核流水');
    }
    const journal = plan.mode === 'check' || plan.mode === 'new'
      ? Journal.open(join(root, 'venue-runs'), plan, member) : undefined;
    return { journal, release };
  } catch (err) {
    release();
    throw err;
  }
}
