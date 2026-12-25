// 场景脚本公共函数：读取 test-env.py run 注入的变量、生成唯一数据、2FA 动态码、检查点截图。
import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Page, TestInfo } from '@playwright/test';

/** 读取 TESTENV_* 变量；缺失时只报变量名，不输出任何值。 */
export function env(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') {
    throw new Error(`缺少环境变量 ${name}：用 python scripts/test-env.py run 启动，并检查 test-env.toml`);
  }
  return v;
}

/** 生产不能登录后台，场景只走前台、以前台记录核对。由 test-env.py run 按 production = true 注入 */
export const production = () => process.env.TESTENV_PRODUCTION === 'true';

/** 每次运行不同的后缀，用于注册用户名等必须唯一的数据。 */
export function uniqueSuffix(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`;
}

/** 化名手机号：138 0000 + 4 位随机数（只用于测试环境）。 */
export function fakePhone(): string {
  return `1380000${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
}

/** 格式和校验位都正确的 TRC20 地址（T 开头 34 位）。默认随机生成，没有人持有私钥，只用于测试环境 */
export function fakeTronAddress(body = randomBytes(20)): string {
  const sha = (b: Buffer) => createHash('sha256').update(b).digest();
  const raw = Buffer.concat([Buffer.from([0x41]), body]);
  let n = BigInt('0x' + Buffer.concat([raw, sha(sha(raw)).subarray(0, 4)]).toString('hex'));
  let out = '';
  for (; n > 0n; n /= 58n) out = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n % 58n)] + out;
  return out;
}

/** 接受 Base32 密钥（可带空格、短横线）或 otpauth://totp/...?secret=... 链接，返回大写 Base32。 */
export function normalizeTotpSecret(raw: string): string {
  let s = raw.trim();
  if (/^otpauth:\/\//i.test(s)) {
    const secret = new URL(s).searchParams.get('secret');
    if (!secret) throw new Error('otpauth 链接中没有 secret 参数');
    s = secret;
  }
  return s.replace(/[\s-]/g, '').toUpperCase();
}

function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = normalizeTotpSecret(input).replace(/=/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const c of clean) {
    const idx = alphabet.indexOf(c);
    if (idx < 0) throw new Error('totp_secret 不是有效的 Base32');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** 已有账号：按 test-env.toml 中的 totp_secret（环境变量名）计算动态码。 */
export async function totp(secretVar: string): Promise<string> {
  return totpFromSecret(env(secretVar));
}

/**
 * 注册时刚绑定的 2FA：直接传入从绑定页读到的密钥（Base32 或 otpauth 链接）计算动态码。
 * 密钥不打印、不 attach，只由 saveAccount() 写进本人的账号文件。
 * RFC 6238 TOTP（HMAC-SHA1，30 秒，6 位）；剩余不足 5 秒时先等到下一个周期。
 */
export async function totpFromSecret(secret: string): Promise<string> {
  const left = 30 - (Math.floor(Date.now() / 1000) % 30);
  if (left < 5) await new Promise((r) => setTimeout(r, left * 1000 + 500));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)));
  const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const code = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, '0');
}

/** 检查点截图，附在测试结果里，文件名带段号和检查点号。 */
export async function checkpointShot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  // 失败可能发生在登录表单或登录后的会员列表，两处都需要遮罩。
  const mask = name.startsWith('FAIL 后台')
    ? page.frames().map(f => f.locator('table, #loginName, #password, #keyCode, #code, img[alt="验证码"], img[src*="kaptcha"]'))
    : [];
  const body = await page.screenshot({ fullPage: true, mask });
  await testInfo.attach(name, { body, contentType: 'image/png' });
}
