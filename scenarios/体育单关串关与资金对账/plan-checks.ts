import { strict as assert } from 'node:assert';
import { planFrom, validateConfig } from './plan';

// 所有输入均在本地构造，不向环境工具或站点发起请求。
export function checkPlan(): void {
  const plan = (e: NodeJS.ProcessEnv) => planFrom(e, '2026-12-16');
  const uat = { TESTENV_NAME: 'uat', TESTENV_VENUES: 'OP体育,EB体育' };
  const review = { ...uat, SCENARIO_SPORTS_MODE: 'review' };
  const check = { ...uat, SCENARIO_SPORTS_MODE: 'check', SCENARIO_SPORTS_RUN: '20261215-01' };
  const fresh = { ...uat, SCENARIO_SPORTS_MODE: 'new', SCENARIO_SPORTS_RUN: '20261216-01', SCENARIO_SPORTS_SANDBOX: '1' };
  assert.equal(plan({}).mode, 'preview');
  const resume = { ...fresh, SCENARIO_SPORTS_MODE: 'resume' };
  assert.equal(plan(resume).mode, 'resume');
  assert.throws(() => plan({ ...resume, SCENARIO_SPORTS_SANDBOX: '0' }));
  assert.throws(() => plan({ ...resume, SCENARIO_SPORTS_RUN: '20261215-01' }));
  assert.equal(plan(review).amount, 10);
  assert.equal(plan({ ...fresh, SCENARIO_SPORTS_AMOUNT: '1' }).amount, 1);
  assert.equal(plan({ ...check, SCENARIO_SPORTS_REVIEWED: 'QA-123' }).reviewed, 'QA-123');
  assert.equal(plan(fresh).only, undefined);
  assert.equal(plan({ ...fresh, SCENARIO_SPORTS_ONLY: 'EB' }).only, 'EB');
  assert.equal(plan({ ...review, SCENARIO_SPORTS_ONLY: 'OP' }).only, 'OP');
  assert.throws(() => plan({ ...fresh, SCENARIO_SPORTS_ONLY: 'PP' }), /OP 或 EB/);
  for (const e of [check, resume]) assert.throws(() => plan({ ...e, SCENARIO_SPORTS_ONLY: 'EB' }), /沿用/);
  for (const amount of ['0', '-1', '11', '1.5', '1e1', '', '10 ']) {
    assert.throws(() => plan({ ...fresh, SCENARIO_SPORTS_AMOUNT: amount }), /总额/);
  }
  for (const run of ['20260229-01', '20261215-00', '20261217-01', '../20261215-01']) {
    assert.throws(() => plan({ ...check, SCENARIO_SPORTS_RUN: run }), /轮次/);
  }
  for (const item of [
    { ...fresh, SCENARIO_SPORTS_SANDBOX: '0' }, { ...fresh, SCENARIO_SPORTS_RUN: check.SCENARIO_SPORTS_RUN },
    { ...fresh, TESTENV_PRODUCTION: 'true' }, { ...fresh, AI_TEST_ENV: 'prod' }, { ...fresh, TESTENV_NAME: 'test' },
    { ...fresh, SCENARIO_TRACE: '1' }, { ...fresh, SCENARIO_DRY_RUN: '1' }, { ...fresh, TESTENV_VENUES: 'OP体育' },
    { ...check, SCENARIO_SPORTS_AMOUNT: '1' }, { ...check, SCENARIO_SPORTS_REVIEWED: '无效编号' },
    { ...review, SCENARIO_SPORTS_REVIEWED: 'QA-123' }, { ...review, SCENARIO_SPORTS_SANDBOX: '1' },
    { ...review, SCENARIO_SPORTS_RUN: check.SCENARIO_SPORTS_RUN }, { ...uat, SCENARIO_SPORTS_MODE: 'other' },
  ]) assert.throws(() => plan(item));

  // 其他环境须登记 sandbox，生产标记始终拒绝
  const sit = { TESTENV_NAME: 'test', AI_TEST_ENV: 'test', TESTENV_SANDBOX: 'True' };
  assert.equal(plan({ ...fresh, ...sit }).mode, 'new');
  assert.throws(() => plan({ ...fresh, ...sit, TESTENV_SANDBOX: 'false' }), /sandbox/);
  assert.throws(() => plan({ ...fresh, ...sit, TESTENV_PRODUCTION: 'true' }), /生产/);
  assert.throws(() => plan({ ...fresh, ...sit, AI_TEST_ENV: 'uat' }), /不一致/);

  // 生产须写明环境键，只能新开一轮或复核，不要求后台账号
  const prod = { TESTENV_NAME: 'prod', AI_TEST_ENV: 'prod', AI_TEST_PRODUCTION: 'prod', TESTENV_PRODUCTION: 'true' };
  const real = { ...fresh, ...prod, SCENARIO_SPORTS_SANDBOX: '0' };
  assert.equal(plan(real).mode, 'new');
  assert.equal(plan({ ...review, ...prod }).mode, 'review');
  assert.throws(() => plan({ ...real, AI_TEST_PRODUCTION: '' }), /--production/);
  assert.throws(() => plan({ ...real, AI_TEST_ENV: 'uat' }), /不一致/);
  assert.throws(() => plan({ ...real, SCENARIO_SPORTS_SANDBOX: '1' }), /生产/);
  assert.throws(() => plan({ ...check, ...prod }), /不登录后台/);
  assert.throws(() => plan({ ...real, SCENARIO_SPORTS_MODE: 'resume' }), /不登录后台/);

  const e: NodeJS.ProcessEnv = { ...uat, TESTENV_H5_URL: 'https://uat.invalid/', TESTENV_ADMIN_URL: 'http://uat-admin.invalid/' };
  const lines = ['# 当前环境：uat（离线样例）', 'h5_url = ' + e.TESTENV_H5_URL, 'admin_url = ' + e.TESTENV_ADMIN_URL];
  for (const role of ['cash_user', 'admin']) {
    const prefix = 'TESTENV_ACCOUNTS_' + role.toUpperCase();
    e[prefix + '_USERNAME'] = 'mock-' + role;
    e[prefix + '_PASSWORD'] = 'mock';
    lines.push('[' + role + ']', '  username = mock-' + role, '  password = <密钥名 ' + prefix + '_PASSWORD>');
  }
  const report = lines.join('\r\n');
  validateConfig(e, report);
  assert.throws(() => validateConfig(e, '[WARN]\n' + report), /警告/);
  assert.throws(() => validateConfig({ ...e, TESTENV_ACCOUNTS_ADMIN_USERNAME: 'mock-cash_user' }, report), /账号/);
  assert.throws(() => validateConfig({ ...e, TESTENV_ADMIN_URL: 'https://other-uat.invalid' }, report), /站点/);
  for (const bad of ['http://uat.invalid/', 'https://mock@uat.invalid/', 'https://prod.invalid/', 'invalid']) {
    assert.throws(() => validateConfig({ ...e, TESTENV_H5_URL: bad }, report.replace(e.TESTENV_H5_URL!, bad)), /站点/);
  }
  const noAdmin = { ...e, TESTENV_ACCOUNTS_ADMIN_USERNAME: '', TESTENV_ACCOUNTS_ADMIN_PASSWORD: '' };
  assert.throws(() => validateConfig(noAdmin, report), /账号/);
  validateConfig({ ...noAdmin, ...prod }, report.replace('：uat（', '：prod（').split('\r\n[admin]')[0]);
  const sitReport = report.replace('：uat（', '：test（').replaceAll('uat', 'sit');
  const sitEnv = { ...e, ...sit, TESTENV_H5_URL: 'https://sit.invalid/', TESTENV_ADMIN_URL: 'http://sit-admin.invalid/' };
  validateConfig(sitEnv, sitReport);
  assert.throws(() => validateConfig(sitEnv, sitReport.replace('：test（', '：uat（')), /警告/);
}
