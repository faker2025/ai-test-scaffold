// 存取款的付款会员和收款会员。错误只写用户名和字段名，不含密码。
export type Members = { payer: string; payee?: string; secret: (field: 'PASSWORD' | 'PAY_PASSWORD' | 'TOTP_SECRET') => string };

/**
 * SCENARIO_PAYER=<用户名>：用账号文件里已保存的这个会员付款，不写时用 cash_user。
 * SCENARIO_PAYEE=<用户名>：互转收款会员，只用用户名，不需要保存，不写时用 user。
 */
export function resolveMembers(e: NodeJS.ProcessEnv, needPayee: boolean): Members {
  let role = 'CASH_USER';
  if (e.SCENARIO_PAYER !== undefined) {
    const hit = Object.keys(e).map((k) => k.match(/^TESTENV_ACCOUNTS_(\w+)_USERNAME$/)?.[1])
      .find((r) => r && r !== 'ADMIN' && e[`TESTENV_ACCOUNTS_${r}_USERNAME`] === e.SCENARIO_PAYER && e[`TESTENV_ACCOUNTS_${r}_PAY_PASSWORD`]);
    if (!hit) throw Error(`当前环境的账号文件里没有付款会员「${e.SCENARIO_PAYER}」，或没有存它的支付密码`);
    role = hit;
  }
  const secret: Members['secret'] = (field) => {
    const value = e[`TESTENV_ACCOUNTS_${role}_${field}`];
    if (!value) throw Error(`付款会员缺少 ${field.toLowerCase()}`);
    return value;
  };
  const payer = e[`TESTENV_ACCOUNTS_${role}_USERNAME`];
  if (!payer) throw Error('没有付款会员：先存会员账号，或用 SCENARIO_PAYER 指定已保存的账号');
  secret('PASSWORD');
  const payee = e.SCENARIO_PAYEE ?? e.TESTENV_ACCOUNTS_USER_USERNAME;
  if (needPayee && !payee) throw Error('互转没有收款会员：用 SCENARIO_PAYEE 指定用户名');
  if (payee !== undefined && !/^[A-Za-z0-9_]{4,32}$/.test(payee)) throw Error('收款会员用户名格式不对');
  if (payee && payee.toLowerCase() === payer.toLowerCase()) throw Error('付款会员和收款会员不能是同一个');
  return { payer, payee, secret };
}
