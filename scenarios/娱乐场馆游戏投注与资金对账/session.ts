import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { SportsLedger } from '../体育单关串关与资金对账/ledger';
import { lockRun } from '../_lib/run-lock';
import { env } from '../_lib/testenv';
import { isTestHost, Journal, type Plan, requireSafe, UnresolvedRound } from './run';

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

// 打开浏览器前核对环境和站点，两种执行方式共用
export function preflight() {
  const result = execFileSync('python', ['scripts/test-env.py', 'show'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONUTF8: '1' },
  });
  requireSafe(!/\[WARN\]|\[FAIL\]/.test(result) && result.includes('当前环境：' + env('TESTENV_NAME') + '（'),
    '环境不一致或有警告。检查该环境的 test-env.py show，未登录');
  for (const key of ['TESTENV_ADMIN_URL', 'TESTENV_H5_URL']) {
    const url = new URL(env(key));
    const field = key === 'TESTENV_ADMIN_URL' ? 'admin_url' : 'h5_url';
    const configured = result.split(/\r?\n/).find(line => line.startsWith(field + ' = '))?.split(' = ')[1];
    const protocol = url.protocol === 'https:' || (field === 'admin_url' && url.protocol === 'http:');
    requireSafe(protocol && isTestHost(url, process.env) && !url.username && !url.password &&
      configured && new URL(configured).href === url.href, '必须使用环境工具配置的测试站点');
  }
}
