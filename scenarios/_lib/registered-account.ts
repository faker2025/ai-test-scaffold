// 注册场景的新账号：提交 2FA 绑定前存进本人的账号文件，之后可只补跑某几段。任何提示都不含密码和密钥。
import { spawnSync } from 'node:child_process';
import { pythonExecutable } from './captcha';

export type Account = { username: string; password: string; totpSecret: string; payPassword: string };

/** 写入 test-env.py 当前使用的账号文件，账号键就是用户名。返回失败原因，成功返回 undefined */
export function saveAccount(a: Account): string | undefined {
  const done = spawnSync(pythonExecutable(), ['scripts/test-env.py', 'save-account', a.username], {
    input: JSON.stringify({ username: a.username, password: a.password, totp_secret: a.totpSecret, pay_password: a.payPassword }),
    encoding: 'utf8', env: { ...process.env, AI_TEST_ENV: process.env.TESTENV_NAME, PYTHONUTF8: '1' },
  });
  if (done.status === 0) return;
  return done.error ? '无法运行 python' : (done.stdout.match(/\[FAIL\] .*/)?.[0] ?? '存账号命令失败');
}

const canResume = ['S2', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10'];

/** SCENARIO_ACCOUNT=<用户名> 与 SCENARIO_ONLY=S9,S5 一起指定时，用已保存的账号只跑这些段 */
export function resumeFrom(e: NodeJS.ProcessEnv): (Account & { role: string; only: string[] }) | undefined {
  const name = e.SCENARIO_ACCOUNT, only = e.SCENARIO_ONLY?.split(',').map(s => s.trim());
  if (!name && !only) return;
  if (!name || !only) throw Error('续做须同时指定 SCENARIO_ACCOUNT 和 SCENARIO_ONLY，未注册新账号');
  // 只认本场景注册出来的账号，防止把测试收款资料绑到别的会员上
  if (!/^(auto|uat)[a-z0-9]{6,13}$/.test(name)) throw Error('续做只支持本场景注册并保存的账号');
  if (!only.every(id => canResume.includes(id)) || new Set(only).size !== only.length) {
    throw Error('续做的段只能从 ' + canResume.join('、') + ' 中选，不能重复');
  }
  const role = name.toUpperCase();
  const read = (field: string) => {
    const value = e[`TESTENV_ACCOUNTS_${role}_${field}`];
    if (!value) throw Error(`当前环境的账号文件里没有 ${name}，或缺少 ${field.toLowerCase()}`);
    return value;
  };
  return { role, only, username: read('USERNAME'), password: read('PASSWORD'),
    totpSecret: read('TOTP_SECRET'), payPassword: read('PAY_PASSWORD') };
}
