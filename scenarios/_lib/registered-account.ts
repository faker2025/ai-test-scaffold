// 注册场景的账号：提交 2FA 绑定前存进本人的账号文件；已保存的会员可只补绑缺的资料。任何提示都不含密码和密钥。
import { spawnSync } from 'node:child_process';
import { pythonExecutable } from './captcha';

export type Account = { username: string; password: string; totpSecret: string; payPassword: string };

/** 写入 test-env.py 当前使用的账号文件，账号键默认就是用户名。返回失败原因，成功返回 undefined */
export function saveAccount(a: Account, key = a.username): string | undefined {
  const done = spawnSync(pythonExecutable(), ['scripts/test-env.py', 'save-account', key], {
    input: JSON.stringify({ username: a.username, password: a.password, totp_secret: a.totpSecret || undefined, pay_password: a.payPassword || undefined }),
    encoding: 'utf8', env: { ...process.env, AI_TEST_ENV: process.env.TESTENV_NAME, PYTHONUTF8: '1' },
  });
  if (done.status === 0) return;
  return done.error ? '无法运行 python' : (done.stdout.match(/\[FAIL\] .*/)?.[0] ?? '存账号命令失败');
}

const canResume = ['S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9'];

/** roles 是该用户名的全部账号键，第一个资料最全，用来登录；支付密码、令牌密钥没存时为空 */
export type Resume = Account & { roles: string[]; only: string[] };

/** SCENARIO_ACCOUNT=<用户名>：用已保存的会员补绑。SCENARIO_ONLY=S9,S5 只补这些段，不写则补全部未绑定的，LOGIN 只登录。不指定会员时 SCENARIO_ONLY=S1 只注册 */
export function resumeFrom(e: NodeJS.ProcessEnv): Resume | undefined {
  const name = e.SCENARIO_ACCOUNT;
  if (name === undefined && (e.SCENARIO_ONLY === undefined || e.SCENARIO_ONLY === 'S1')) return;
  if (!name) throw Error('补绑和只登录须用 SCENARIO_ACCOUNT 指定用户名，未注册新账号');
  const only = e.SCENARIO_ONLY === undefined ? canResume : e.SCENARIO_ONLY.split(',').map(s => s.trim());
  if (e.SCENARIO_ONLY !== 'LOGIN' && !only.every(id => canResume.includes(id)) || new Set(only).size !== only.length) {
    throw Error('补绑的段只能从 ' + canResume.join('、') + ' 中选，不能重复');
  }
  const read = (role: string, field: string) => e[`TESTENV_ACCOUNTS_${role}_${field}`] ?? '';
  const filled = (role: string) => ['PAY_PASSWORD', 'TOTP_SECRET'].filter(f => read(role, f)).length;
  // 只认本人账号文件里存了密码的会员，防止把测试资料绑到别人的会员或后台账号上
  const roles = Object.keys(e).map(k => k.match(/^TESTENV_ACCOUNTS_(\w+)_USERNAME$/)?.[1] ?? '')
    .filter(r => r && r !== 'ADMIN' && read(r, 'USERNAME') === name && read(r, 'PASSWORD')).sort((a, b) => filled(b) - filled(a));
  if (!roles.length) throw Error(`当前环境的账号文件里没有会员「${name}」，请先存账号`);
  const [role] = roles;
  return { roles, only, username: name, password: read(role, 'PASSWORD'), totpSecret: read(role, 'TOTP_SECRET'), payPassword: read(role, 'PAY_PASSWORD') };
}

const needs: Record<string, string[]> = { S4: ['S3'], S5: ['S2', 'S3', 'S4'], S6: ['S3', 'S4'], S7: ['S3', 'S4'], S8: ['S3', 'S4'], S9: ['S3', 'S4'] };

/** 按页面上的绑定状态算出真正要补的段；缺前置资料或密钥时报错，这时还没有提交任何绑定 */
export function planResume(a: Resume, bound: Record<string, boolean>): string[] {
  const todo = a.only.filter(id => !bound[id]);
  for (const id of todo) {
    const lack = (needs[id] ?? []).filter(d => !bound[d] && !todo.includes(d));
    if (lack.length) throw Error(`${id} 需要先完成 ${lack.join('、')}，请把它们一起写上`);
  }
  if (bound.S3 && !a.payPassword && todo.some(id => !['S2', 'S5'].includes(id))) throw Error('该会员已设置支付密码，但账号文件里没有，请重新存账号并带上支付密码');
  if (bound.S4 && !a.totpSecret && todo.some(id => !['S2', 'S3', 'S5'].includes(id))) throw Error('该会员已绑定微软安全令牌，但账号文件里没有令牌密钥，请重新存账号并带上');
  return todo;
}
