// 管理后台登录：登录名 + 密码 + 动态验证码（可选）+ 图片验证码（OCR），登录成功后保存登录态。
// 用于「后台查验证码」这类以前必须人工登录的段。
//
// 账号密码只从 python scripts/test-env.py run 注入的 TESTENV_* 读，不写进代码、不打印。
// 后台实际登录页元素（2026-12-09 实测，SIT）：
//   #loginName 登录名 / #password 密码 / #keyCode 动态验证码 / #code 图片验证码
//   img[alt="验证码"] 图片验证码（点图片换一张）/ button[type="submit"] 登录
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { solveCaptcha, type CaptchaReadOptions } from './captcha';
import { env, totp } from './testenv';

export const ADMIN_SELECTORS = {
  loginName: '#loginName',
  password: '#password',
  keyCode: '#keyCode',
  captchaInput: '#code',
  captchaImage: 'img[alt="验证码"], img[src*="kaptcha"]',
  submit: 'button[type="submit"]',
  /** 登录成功后页头出现，登录页没有 */
  dashboard: '.dl-title, #cashInCount, a[href*="openTab"]',
} as const;

/** 默认登录态文件；放在 .playwright-mcp/（已 .gitignore，含 Cookie） */
// 登录态按环境和后台账号分开存，免得换人后沿用别人的登录
const envName = process.env.TESTENV_NAME ?? 'test';
const adminTag = createHash('sha256').update(process.env.TESTENV_ACCOUNTS_ADMIN_USERNAME ?? '').digest('hex').slice(0, 8);
export const DEFAULT_ADMIN_STORAGE = `.playwright-mcp/storage/admin-${envName}-${adminTag}.json`;

export interface AdminLoginOptions {
  /** test-env.toml 里的账号键，默认 admin */
  account?: string;
  /** 图片验证码最多尝试次数，默认 3 */
  maxAttempts?: number;
  /** 登录态保存路径；传 false 不保存 */
  storageStatePath?: string | false;
  /** 传给 OCR 的参数（字符集 / 长度 / 置信度） */
  captcha?: CaptchaReadOptions;
  /**
   * 图片验证码由人在窗口里输入（需 --headed 运行）：自动填账号密码和动态码，然后等人输入验证码并点「登录」，
   * 不做 OCR。也可用环境变量 ADMIN_MANUAL_CAPTCHA=1 打开。默认等 5 分钟。
   */
  manualCaptcha?: boolean;
  /** 自动识别没成功时改由人输入。只在有窗口时开，无头运行没人能输入 */
  manualFallback?: boolean;
  manualWaitMs?: number;
  /** 开始等人输入时调用，用来通知发起人 */
  onManual?: (text: string) => void | Promise<void>;
}

export interface AdminLoginResult {
  /** 打开后台就已是登录态，没有重新登录 */
  alreadyLoggedIn: boolean;
  /** 图片验证码用了几次才通过 */
  attempts: number;
}

/**
 * 当前页面是否已是后台登录态。
 * 必须看到后台自己的元素才算数——只判断「登录表单不见了」会把 502 / 网络错误页误判成已登录。
 */
export async function isAdminLoggedIn(page: Page): Promise<boolean> {
  const hasLoginForm = (await page.locator(ADMIN_SELECTORS.loginName).count().catch(() => 0)) > 0;
  if (hasLoginForm) return false;
  return (await page.locator(ADMIN_SELECTORS.dashboard).count().catch(() => 0)) > 0;
}

/** 等登录表单出现；没有就说明环境不可用，报出页面上的信息而不是干等 15 秒超时。 */
async function waitLoginForm(page: Page, timeoutMs = 15_000): Promise<void> {
  await page
    .locator(ADMIN_SELECTORS.loginName)
    .first()
    .waitFor({ state: 'attached', timeout: timeoutMs })
    .catch(async () => {
      const text = (await page
        .locator('body')
        .innerText({ timeout: 1_000 })
        .catch(() => ''))
        .replace(/\s+/g, ' ')
        .slice(0, 120);
      throw new Error(
        `打开后台后没有出现登录表单（当前页 ${page.url()}）：页面内容「${text || '（空）'}」。` +
          '通常是测试环境不可用（502 / 维护 / 地址不对），先确认环境再跑登录',
      );
    });
}

/** 保存登录态，供下次运行直接复用（文件含 Cookie，禁止入库、禁止发给 AI 读取）。 */
export async function saveAdminSession(page: Page, file = DEFAULT_ADMIN_STORAGE): Promise<void> {
  mkdirSync(path.dirname(file), { recursive: true });
  await page.context().storageState({ path: file });
}

/**
 * 动态验证码：配置了 totp_secret 用 TOTP 现算，配置了 key_code 用固定码，都没配置则留空。
 * SIT 实测（2026-12-09）留空可通过；某些环境要求时按报错提示补配置。
 */
async function adminDynamicCode(account: string): Promise<string> {
  const prefix = `TESTENV_ACCOUNTS_${account.toUpperCase()}`;
  const totpVar = `${prefix}_TOTP_SECRET`;
  if (process.env[totpVar]) return totp(totpVar);
  return process.env[`${prefix}_KEY_CODE`] ?? '';
}

/** 读登录失败提示，只取含关键词的一行，不 dump 整页文本。 */
async function readLoginError(page: Page): Promise<string | null> {
  const text = await page
    .locator('body')
    .innerText({ timeout: 2_000 })
    .catch(() => '');
  const line = text
    .split('\n')
    .map((s) => s.trim())
    .find((s) => /错误提示|登录失败|次数过多|验证码(错误|不正确|已失效)|密码错误|账号不存在|已锁定/.test(s));
  return line ? line.slice(0, 200) : null;
}

/**
 * 自动登录管理后台：已登录则直接返回；否则填账号密码 + 动态验证码 + OCR 识别图片验证码。
 * 失败抛错，信息里带页面提示与需要补的配置项。
 */
export async function loginAdmin(page: Page, opts: AdminLoginOptions = {}): Promise<AdminLoginResult> {
  const account = opts.account ?? 'admin';
  const prefix = `TESTENV_ACCOUNTS_${account.toUpperCase()}`;

  // 后台首次打开偶尔卡在空白页转圈（2026-12-11 实跑），单次最多等 30 秒，最多试 3 次
  for (let i = 1; ; i++) {
    try {
      await page.goto(env('TESTENV_ADMIN_URL'), { waitUntil: 'domcontentloaded', timeout: 30_000 });
      break;
    } catch (e) {
      if (i >= 3) throw new Error(`后台网址打开 3 次都超时（每次 30 秒），请检查网络 / VPN：${(e as Error).message.split('\n')[0]}`);
      console.log(`[提示] 后台网址第 ${i} 次打开超时，重试`);
    }
  }
  if (await isAdminLoggedIn(page)) {
    return { alreadyLoggedIn: true, attempts: 0 };
  }
  await waitLoginForm(page);

  // 首次填表与「重试前重填」共用：提交失败后页面整页重刷，非验证码字段会被清空
  const fillForm = async () => {
    const loginName = page.locator(ADMIN_SELECTORS.loginName);
    if ((await loginName.count().catch(() => 0)) === 0) return; // 已不在登录页
    await loginName.fill(env(`${prefix}_USERNAME`));
    await page.locator(ADMIN_SELECTORS.password).fill(env(`${prefix}_PASSWORD`));
    if (await page.locator(ADMIN_SELECTORS.keyCode).count()) {
      // 动态码每次重算，避免重试时用过期码
      await page.locator(ADMIN_SELECTORS.keyCode).fill(await adminDynamicCode(account));
    }
  };
  await fillForm();

  const byHand = async (): Promise<AdminLoginResult> => {
    const waitMs = opts.manualWaitMs ?? 5 * 60 * 1000;
    await page.locator(ADMIN_SELECTORS.captchaInput).first().fill('', { timeout: 5_000 }).catch(() => {});
    await page.locator(ADMIN_SELECTORS.captchaInput).first().focus({ timeout: 5_000 }).catch(() => {});
    const ask = `[需要人工] 后台登录：账号密码已填好，请在弹出的窗口里输入图片验证码并点「登录」（最多等 ${Math.round(waitMs / 60000)} 分钟）`;
    console.log(ask);
    await opts.onManual?.(ask);
    const deadline = Date.now() + waitMs;
    let lastError = '';
    while (!(await isAdminLoggedIn(page))) {
      if (Date.now() > deadline) {
        throw new Error(
          `后台登录：${Math.round(waitMs / 60000)} 分钟内未检测到登录成功（验证码需手动输入，运行时要加 --headed）` +
            (lastError ? `；页面最后提示「${lastError}」` : ''),
        );
      }
      // 验证码错误后登录页整页重刷，账号密码被清空（2026-12-10 实测）：发现为空就重填，人只需再输验证码
      const name = page.locator(ADMIN_SELECTORS.loginName).first();
      if ((await name.count().catch(() => 0)) > 0 && (await name.inputValue().catch(() => 'x')) === '') {
        const err = (await readLoginError(page).catch(() => '')) || '';
        if (err && err !== lastError) {
          lastError = err;
          console.log(`[提示] 后台登录页提示「${err}」，已重填账号密码，请重新输入图片验证码`);
        }
        await fillForm();
        await page.locator(ADMIN_SELECTORS.captchaInput).first().focus().catch(() => {});
      }
      await page.waitForTimeout(1_000);
    }
    if (opts.storageStatePath !== false) await saveAdminSession(page, opts.storageStatePath ?? DEFAULT_ADMIN_STORAGE);
    return { alreadyLoggedIn: false, attempts: 0 };
  };
  if (opts.manualCaptcha ?? process.env.ADMIN_MANUAL_CAPTCHA === '1') return byHand();

  const result = await solveCaptcha({
    image: page.locator(ADMIN_SELECTORS.captchaImage).first(),
    input: page.locator(ADMIN_SELECTORS.captchaInput),
    submit: page.locator(ADMIN_SELECTORS.submit),
    isSolved: () => isAdminLoggedIn(page),
    readErrorText: () => readLoginError(page),
    beforeAttempt: fillForm,
    maxAttempts: opts.maxAttempts ?? 3,
    ...opts.captcha,
  }).catch(async (e: Error) => {
    // 后台限制登录这类原因已经写明，不再套「可能原因」的猜测，免得往验证码精度上带
    if (/限制登录|次数过多|已锁定|稍后再试/.test(e.message)) throw e;
    // 账号密码不对时，换人输入验证码也登录不了
    if (opts.manualFallback && !/密码错误|账号不存在/.test(e.message)) {
      console.log('[提示] 后台验证码自动识别没成功，改由人工输入');
      return byHand();
    }
    throw new Error(
      `${e.message}\n可能原因：① 账号密码不对（核对 test-env.toml）；` +
        `② 该环境强制要求动态验证码（在 [${account}] 下加 totp_secret，或加 key_code 固定码）；` +
        `③ 验证码识别效果下降（重跑 CAPTCHA_SELFTEST=1 的 captcha-selftest.spec.ts 复核）。`,
    );
  });

  if (opts.storageStatePath !== false) {
    await saveAdminSession(page, opts.storageStatePath ?? DEFAULT_ADMIN_STORAGE);
  }
  return { alreadyLoggedIn: false, attempts: result.attempts };
}
