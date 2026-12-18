// 只用编造的账号。
import { expect, test } from '@playwright/test';
import { resolveMembers } from '../存取款/members';

const e = {
  TESTENV_ACCOUNTS_CASH_USER_USERNAME: 'autocash01', TESTENV_ACCOUNTS_CASH_USER_PASSWORD: 'mock-cash', TESTENV_ACCOUNTS_CASH_USER_PAY_PASSWORD: '000000',
  TESTENV_ACCOUNTS_AUTOMOCK1_USERNAME: 'automock1', TESTENV_ACCOUNTS_AUTOMOCK1_PASSWORD: 'mock-auto', TESTENV_ACCOUNTS_AUTOMOCK1_PAY_PASSWORD: '111111',
  TESTENV_ACCOUNTS_ADMIN_USERNAME: 'mockadmin', TESTENV_ACCOUNTS_ADMIN_PASSWORD: 'mock-admin', TESTENV_ACCOUNTS_ADMIN_PAY_PASSWORD: '2',
  TESTENV_ACCOUNTS_USER_USERNAME: 'autopayee1',
};

test('不指定时用默认会员，指定时换成已保存的付款会员和任意收款会员', () => {
  const normal = resolveMembers(e, true);
  expect([normal.payer, normal.payee, normal.secret('PASSWORD')]).toEqual(['autocash01', 'autopayee1', 'mock-cash']);
  const own = resolveMembers({ ...e, SCENARIO_PAYER: 'automock1', SCENARIO_PAYEE: 'automock2' }, true);
  expect([own.payer, own.payee, own.secret('PASSWORD'), own.secret('PAY_PASSWORD')]).toEqual(['automock1', 'automock2', 'mock-auto', '111111']);
  expect(() => own.secret('TOTP_SECRET')).toThrow('totp_secret');
});

test('没保存、同一账号或缺收款会员时在登录前停止，不回退到默认会员', () => {
  for (const bad of [{ SCENARIO_PAYER: 'nobody1' }, { SCENARIO_PAYER: '' }, { SCENARIO_PAYER: 'mockadmin' }, { SCENARIO_PAYER: 'automock1', SCENARIO_PAYEE: 'AutoMock1' },
    { SCENARIO_PAYEE: '' }, { SCENARIO_PAYEE: 'a b' }, { TESTENV_ACCOUNTS_USER_USERNAME: undefined }, { TESTENV_ACCOUNTS_CASH_USER_USERNAME: undefined }]) {
    let message = '';
    try { resolveMembers({ ...e, ...bad }, true); } catch (x) { message = (x as Error).message; }
    expect(message, JSON.stringify(bad)).not.toBe('');
    expect(message).not.toMatch(/mock-|000000|111111/);
  }
  expect(resolveMembers({ ...e, TESTENV_ACCOUNTS_USER_USERNAME: undefined }, false).payee).toBeUndefined();
});
