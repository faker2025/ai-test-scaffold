import { execFileSync } from 'node:child_process';
import { isTestHost, localDay, requireSafe, requireTestEnv } from '../娱乐场馆游戏投注与资金对账/run';
import { providers, type Provider } from './model';

export type Plan = {
  mode: 'preview' | 'review' | 'check' | 'new' | 'resume';
  run: string;
  amount: number;
  only?: Provider;
  reviewed?: string;
};

/** 生产须由 --production 写明环境键，不登录后台 */
const real = (e: NodeJS.ProcessEnv) => e.TESTENV_PRODUCTION === 'true';

function checkEnv(e: NodeJS.ProcessEnv) {
  if (real(e)) requireSafe(e.TESTENV_NAME && e.AI_TEST_PRODUCTION === e.TESTENV_NAME && (!e.AI_TEST_ENV || e.AI_TEST_ENV === e.TESTENV_NAME),
    '环境不一致，或生产没有用 --production 写明');
  else requireTestEnv(e);
  const venues = e.TESTENV_VENUES?.split(',').map(v => v.trim());
  requireSafe(venues?.includes('OP体育') && venues.includes('EB体育'), '环境配置 venues 必须同时包含 OP体育、EB体育');
  requireSafe(!e.SCENARIO_DRY_RUN || e.SCENARIO_DRY_RUN === '0', '当前仅允许离线预演');
}

// 在 Playwright 入口再次校验，直接调用测试文件也不能绕过模式、日期和整张限额。
export function planFrom(e: NodeJS.ProcessEnv, today = localDay()): Plan {
  const mode = e.SCENARIO_SPORTS_MODE ?? 'preview';
  const run = e.SCENARIO_SPORTS_RUN ?? '';
  const reviewed = e.SCENARIO_SPORTS_REVIEWED || undefined;
  const amount = e.SCENARIO_SPORTS_AMOUNT ?? '10';
  const only = providers.find(p => p === e.SCENARIO_SPORTS_ONLY);
  const submitting = mode === 'new' || mode === 'resume';
  requireSafe(mode === 'preview' || mode === 'review' || mode === 'check' || submitting, '无效体育场景模式');
  requireSafe(!e.SCENARIO_TRACE || e.SCENARIO_TRACE === '0', '体育场景禁止记录 trace');
  requireSafe((e.SCENARIO_SPORTS_SANDBOX ?? '0') === (submitting && !real(e) ? '1' : '0'),
    '测试环境的新轮次和续跑须明确授权使用模拟额度，生产不能用');
  requireSafe(!real(e) || mode !== 'check' && mode !== 'resume', '生产不登录后台，不能查单和续跑，请在平台「注单」页核对');
  requireSafe(/^(?:[1-9]|10)$/.test(amount), '每张注单总额须为 1 至 10 的整数');
  requireSafe(mode !== 'check' || e.SCENARIO_SPORTS_AMOUNT === undefined, '查单只读原流水金额');
  requireSafe(!e.SCENARIO_SPORTS_ONLY || only, '场馆只能是 OP 或 EB');
  requireSafe(!only || (mode !== 'check' && mode !== 'resume'), '查单和续跑沿用原轮次的场馆范围');
  requireSafe(!reviewed || (mode === 'check' && /^[A-Z][A-Z0-9]{1,9}-\d{1,8}$/.test(reviewed)),
    '人工复核须指定原轮次和脱敏证据编号');
  if (mode !== 'preview') checkEnv(e);
  if (mode === 'check' || submitting) {
    const date = run.slice(0, 4) + '-' + run.slice(4, 6) + '-' + run.slice(6, 8);
    requireSafe(/^(?!0000)\d{8}-(?!00)\d\d$/.test(run) && Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date, '轮次格式应为 YYYYMMDD-NN，序号为 01 至 99');
    requireSafe(submitting ? date === today : date <= today, '提交只允许北京时间当天轮次，查单不能指定未来日期');
  } else requireSafe(!run, '预演及只读预检不接受轮次号');
  return { mode, run, amount: Number(amount), only, reviewed };
}

// test-env.py show 只在内存中比对，错误中不包含网址、账号或原始配置。
export function validateConfig(e: NodeJS.ProcessEnv, report: string) {
  checkEnv(e);
  requireSafe(!/\[(WARN|FAIL)\]/.test(report) && report.startsWith('# 当前环境：' + e.TESTENV_NAME + '（'),
    '环境或密钥配置有警告，未登录');
  const lines = report.split(/\r?\n/);
  for (const field of ['h5_url', 'admin_url']) {
    const value = e['TESTENV_' + field.toUpperCase()];
    const error = '仅允许环境工具指定的测试站点';
    requireSafe(value && lines.includes(field + ' = ' + value), error);
    let url: URL;
    try { url = new URL(value); } catch { throw Error(error); }
    requireSafe((url.protocol === 'https:' || (field === 'admin_url' && url.protocol === 'http:')) &&
      isTestHost(url, e) && !url.username && !url.password, error);
  }
  for (const role of real(e) ? ['cash_user'] : ['cash_user', 'admin']) {
    const prefix = 'TESTENV_ACCOUNTS_' + role.toUpperCase();
    const username = e[prefix + '_USERNAME'];
    const start = lines.indexOf('[' + role + ']');
    const end = lines.findIndex((line, i) => i > start && line.startsWith('['));
    const section = lines.slice(start + 1, end < 0 ? lines.length : end);
    requireSafe(start >= 0 && username?.trim() && section.includes('  username = ' + username) &&
      e[prefix + '_PASSWORD'] && section.includes('  password = <密钥名 ' + prefix + '_PASSWORD>'),
      '账号与环境配置不一致或缺少登录凭据，未登录');
  }
}

export function preflight(): void {
  let report: string;
  try {
    report = execFileSync('python', ['scripts/test-env.py', 'show'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONUTF8: '1' },
    });
  } catch { throw Error('环境检查失败，未登录'); }
  validateConfig(process.env, report);
}
