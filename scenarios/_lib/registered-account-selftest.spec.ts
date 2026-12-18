// 只用临时目录和编造的账号，不读取真实 test-env.toml。
import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resumeFrom, saveAccount } from './registered-account';

const mock = { username: 'automock12345', password: 'mock-pass', totpSecret: 'JBSWY3DPEHPK3PXP', payPassword: '000000' };

test('新账号存进指定文件，失败原因不带密码和密钥', async ({}, info) => {
  const old = { ...process.env };
  mkdirSync(info.outputPath('.'), { recursive: true });
  const file = info.outputPath('me.toml');
  writeFileSync(file, '[test]\nh5_url = "https://sit.example.test"\n\n[prod]\nproduction = true\n');
  try {
    Object.assign(process.env, { AI_TEST_ENV_FILE: file, TESTENV_NAME: 'test' });
    expect(saveAccount(mock)).toBeUndefined();
    const saved = readFileSync(file, 'utf8');
    for (const text of ['[test.accounts.automock12345]', mock.totpSecret, mock.payPassword]) expect(saved).toContain(text);
    process.env.TESTENV_NAME = 'prod';
    const why = saveAccount(mock);
    expect(why).toContain('production');
    for (const secret of [mock.password, mock.totpSecret, mock.payPassword]) expect(why).not.toContain(secret);
    expect(readFileSync(file, 'utf8')).toBe(saved);
  } finally {
    for (const k of ['AI_TEST_ENV_FILE', 'TESTENV_NAME']) if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k];
  }
});

test('续做只接受已保存的本场景账号和可补跑的段', () => {
  const p = 'TESTENV_ACCOUNTS_AUTOMOCK12345_';
  const e = { [p + 'USERNAME']: mock.username, [p + 'PASSWORD']: mock.password, [p + 'TOTP_SECRET']: mock.totpSecret,
    [p + 'PAY_PASSWORD']: mock.payPassword, SCENARIO_ACCOUNT: mock.username, SCENARIO_ONLY: 'S9, S5' };
  expect(resumeFrom({})).toBeUndefined();
  expect(resumeFrom(e)).toEqual({ ...mock, role: 'AUTOMOCK12345', only: ['S9', 'S5'] });
  for (const bad of [{ SCENARIO_ONLY: undefined }, { SCENARIO_ACCOUNT: undefined }, { SCENARIO_ACCOUNT: 'cash_user' },
    { SCENARIO_ONLY: 'S1' }, { SCENARIO_ONLY: 'S4' }, { SCENARIO_ONLY: 'S10' }, { SCENARIO_ONLY: 'S9,S9' }, { SCENARIO_ONLY: '' }, { [p + 'TOTP_SECRET']: undefined }]) {
    expect(() => resumeFrom({ ...e, ...bad }), JSON.stringify(Object.keys(bad))).toThrow();
  }
});
