// 只用临时目录和编造的账号，不读取真实 test-env.toml。
import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { boundStates, nameBound } from './binding';
import { planResume, resumeFrom, saveAccount } from './registered-account';

const mock = { username: 'automock12345', password: 'mock-pass', totpSecret: 'JBSWY3DPEHPK3PXP', payPassword: '000000' };

test('新账号存进指定文件，失败原因不带密码和密钥', async ({}, info) => {
  const old = { ...process.env };
  mkdirSync(info.outputPath('.'), { recursive: true });
  const file = info.outputPath('me.toml');
  writeFileSync(file, '[test]\nh5_url = "https://sit.example.test"\n\n[prod]\nproduction = true\n');
  try {
    Object.assign(process.env, { AI_TEST_ENV_FILE: file, TESTENV_NAME: 'test' });
    delete process.env.AI_TEST_PRODUCTION;
    expect(saveAccount(mock)).toBeUndefined();
    const saved = readFileSync(file, 'utf8');
    for (const text of ['[test.accounts.automock12345]', mock.totpSecret, mock.payPassword]) expect(saved).toContain(text);
    expect(saveAccount({ ...mock, username: 'autoonlyreg1', totpSecret: '', payPassword: '' })).toBeUndefined(); // 只注册，还没有支付密码
    const both = readFileSync(file, 'utf8');
    expect(both.split('[test.accounts.autoonlyreg1]')[1]).not.toMatch(/pay_password|totp_secret/);
    process.env.TESTENV_NAME = 'prod';
    const why = saveAccount(mock);
    expect(why).toContain('production');
    for (const secret of [mock.password, mock.totpSecret, mock.payPassword]) expect(why).not.toContain(secret);
    expect(readFileSync(file, 'utf8')).toBe(both);
    // 写明生产后可以存新注册的会员
    writeFileSync(file, both.replace('production = true', 'production = true\nh5_url = "https://m.example.test"'));
    process.env.AI_TEST_PRODUCTION = 'prod';
    expect(saveAccount(mock)).toBeUndefined();
    expect(readFileSync(file, 'utf8')).toContain('[prod.accounts.automock12345]');
  } finally {
    for (const k of ['AI_TEST_ENV_FILE', 'TESTENV_NAME', 'AI_TEST_PRODUCTION']) if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k];
  }
});

test('补绑接受任意已保存的会员，不接受后台账号和没保存的用户名', () => {
  const acc = (role: string, username: string, more = {}) => Object.fromEntries(Object.entries({ USERNAME: username, PASSWORD: 'mock-pass', ...more }).map(([k, v]) => [`TESTENV_ACCOUNTS_${role}_${k}`, v]));
  const e: NodeJS.ProcessEnv = { ...acc('M_9RANDOMNAME', '9randomName'), ...acc('CASH_USER', '9randomName', { PAY_PASSWORD: '000000', TOTP_SECRET: mock.totpSecret }),
    ...acc('ADMIN', 'mockadmin'), TESTENV_ACCOUNTS_USER_USERNAME: 'onlypayee', SCENARIO_ACCOUNT: '9randomName' };
  expect(resumeFrom({})).toBeUndefined();
  expect(resumeFrom(e)).toEqual({ ...mock, username: '9randomName', roles: ['CASH_USER', 'M_9RANDOMNAME'], only: ['S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9'] });
  expect(resumeFrom({ ...e, SCENARIO_ONLY: 'S9, S5' })?.only).toEqual(['S9', 'S5']);
  expect(resumeFrom({ ...e, SCENARIO_ONLY: 'LOGIN' })?.only).toEqual(['LOGIN']);
  expect(resumeFrom({ SCENARIO_ONLY: 'S1' })).toBeUndefined(); // 只注册
  for (const bad of [{ SCENARIO_ACCOUNT: undefined, SCENARIO_ONLY: 'S9' }, { SCENARIO_ACCOUNT: undefined, SCENARIO_ONLY: 'LOGIN' }, { SCENARIO_ONLY: 'LOGIN,S9' }, { SCENARIO_ACCOUNT: '' }, { SCENARIO_ACCOUNT: 'cash_user' }, { SCENARIO_ACCOUNT: 'mockadmin' },
    { SCENARIO_ACCOUNT: 'onlypayee' }, { SCENARIO_ONLY: 'S1' }, { SCENARIO_ONLY: 'S10' }, { SCENARIO_ONLY: 'S9,S9' }, { SCENARIO_ONLY: '' }]) {
    expect(() => resumeFrom({ ...e, ...bad }), JSON.stringify(bad)).toThrow();
  }
});

test('按页面状态只补未绑定的，缺前置或缺密钥时先停', () => {
  const page = (pay: string, card: number) => `安全工具\n支付密码\n${pay}\n微软安全令牌尚未绑定\n安全邮箱尚未绑定\n银行卡(${card}/5)\n虚拟币(0/5)\n数字货币(0/5)\n支付宝(1/5)`;
  expect(boundStates(page('已完成', 2))).toEqual({ S3: true, S4: false, S5: true, S6: false, S7: false, S8: true, S9: false });
  expect(() => boundStates('安全工具')).toThrow('没认出');
  expect([nameBound('姓名\na**\n生日\n完善信息，获取生日福利'), nameBound('姓名 完善信息，获取生日福利'), nameBound('加载中')]).toEqual([true, false, undefined]);

  const a = { ...mock, roles: ['X'], only: ['S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9'] };
  const none = { S2: false, ...boundStates(page('尚未绑定', 0)) };
  expect(planResume({ ...a, payPassword: '', totpSecret: '' }, none)).toEqual(['S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S9']);
  expect(() => planResume({ ...a, only: ['S5'] }, none)).toThrow('S2、S3、S4');
  const ready = { ...none, S2: true, S3: true, S4: true };
  expect(planResume({ ...a, only: ['S5'], payPassword: '', totpSecret: '' }, ready)).toEqual(['S5']);
  expect(() => planResume({ ...a, payPassword: '' }, ready)).toThrow('支付密码');
  expect(() => planResume({ ...a, totpSecret: '' }, ready)).toThrow('令牌密钥');
  expect(planResume(a, Object.fromEntries(a.only.map((id) => [id, true])))).toEqual([]);
});
