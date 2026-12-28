// 管理后台登录：登录名 + 密码 + 动态验证码（可选）+ 图片验证码（OCR），登录成功后保存登录态。
// 用于「后台查验证码」这类以前必须人工登录的段。
//
// 账号密码只从 python scripts/test-env.py run 注入的 TESTENV_* 读，不写进代码、不打印。
// 后台实际登录页元素（2026-12-09 实测，SIT）：
//   #loginName 登录名 / #password 密码 / #keyCode 动态验证码 / #code 图片验证码
//   img[alt="验证码"] 图片验证码（点图片换一张）/ button[type="submit"] 登录
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { openBrowser } from './browser';
import { checkOcrReady, LOGIN_STOP, solveCaptcha, type CaptchaReadOptions } from './captcha';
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

// 登录态按环境和后台账号分开存。同一后台账号重复登录会互相挤掉，所以团队机器上共用同一份。
// 团队机器由 test-env.py run 用 ADMIN_STORAGE 指到账号目录，换会话也能用；其他机器放在 .playwright-mcp/（已 .gitignore，含 Cookie）
const envName = process.env.TESTENV_NAME ?? 'test';
const adminTag = createHash('sha256').update(process.env.TESTENV_ACCOUNTS_ADMIN_USERNAME ?? '').digest('hex').slice(0, 8);
export const DEFAULT_ADMIN_STORAGE = `${process.env.ADMIN_STORAGE || `.playwright-mcp/storage/admin-${envName}`}-${adminTag}.json`;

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
   * 专用于保存登录态、生产人工核单等明确要求手动登录的入口。默认等 5 分钟。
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
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  await page.context().storageState({ path: file });
  chmodSync(file, 0o600);
}

/** 新建后台窗口时带上保存的登录态。没有、读不了或在生产时不带，由 loginAdmin 处理 */
export function adminSession(file = DEFAULT_ADMIN_STORAGE): { storageState?: string } {
  if (production() || !existsSync(file)) return {};
  try {
    JSON.parse(readFileSync(file, 'utf8'));
    return { storageState: file };
  } catch {
    return {};
  }
}

/** 确认后台登录态可用；失效时自动用账号密码 + 本地 OCR 登录并保存状态 */
export async function checkAdminSession(headless: boolean): Promise<void> {
  console.log('[后台预检] 模式=登录预检');
  if (production()) throw new Error('生产后台禁止自动识别，请使用人工验证');
  const session = adminSession();
  if (!session.storageState) console.log('[后台预检] 没有已保存会话，开始账号密码登录');
  const browser = await openBrowser({ channel: 'chrome', headless, args: ['--no-proxy-server'] });
  try {
    const page = await browser.newPage(session);
    const result = await loginAdmin(page, { manualFallback: false });
    console.log(result.alreadyLoggedIn
      ? '[后台预检] 复用有效登录态，未尝试登录'
      : '[后台预检] 登录态失效，已尝试账号密码登录');
  } finally {
    await browser.close();
  }
}

// 统一抛错位置，避免 Playwright 的报错代码片段带上其他分支的原因。
function sessionCheckFailed(reason: string): never {
  throw new Error(`[阻塞] ${reason}，未尝试登录`);
}

/** 只校验已保存的登录态，不自动登录（save-admin-cookie 验证 Cookie 时用） */
export async function verifyAdminSession(headless: boolean): Promise<void> {
  console.log('[后台预检] 模式=仅校验会话，未尝试登录');
  const session = adminSession();
  if (!session.storageState) sessionCheckFailed('没有可读取的后台会话');
  const browser = await openBrowser({ channel: 'chrome', headless, args: ['--no-proxy-server'] });
  try {
    const page = await browser.newPage(session);
    const response = await page.goto(env('TESTENV_ADMIN_URL'), { waitUntil: 'domcontentloaded', timeout: 30_000 })
      .catch(() => sessionCheckFailed('会话校验时后台页面打开失败'));
    if (response && !response.ok()) {
      sessionCheckFailed(`会话校验时后台返回 HTTP ${response.status()}`);
    }
    if (await isAdminLoggedIn(page)) return;
    if (await page.locator(ADMIN_SELECTORS.loginName).first().isVisible()
        && await page.locator(ADMIN_SELECTORS.password).first().isVisible()) {
      sessionCheckFailed('后台登录状态无效或已过期，校验时显示登录页');
    }
    sessionCheckFailed('后台页面无法识别，会话状态未确认');
  } finally {
    await browser.close();
  }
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

/** 仅取固定的登录失败类别。 */
async function readLoginError(page: Page): Promise<string | null> {
  const text = await page
    .locator('body')
    .innerText({ timeout: 2_000 })
    .catch(() => '');
  // 不把整行页面内容带进日志，账号错误、锁定提示优先于通用的“登录失败”。
  return text.match(LOGIN_STOP)?.[0]
    ?? text.match(/验证码(?:错误|不正确|已失效)|登录失败|错误提示/)?.[0] ?? null;
}

function stopOnLoginError(message: string): void {
  const stop = message.match(LOGIN_STOP)?.[0];
  if (stop) throw new Error(`[阻塞] 后台登录：${stop}，已停止重试`);
}

function production(): boolean {
  const name = process.env.TESTENV_NAME ?? process.env.AI_TEST_ENV ?? '';
  return /^(true|1)$/i.test(process.env.TESTENV_PRODUCTION ?? '') || /^(prod|production)$/i.test(name)
    || (!!name && process.env.AI_TEST_PRODUCTION === name);
}

/** SIT 在 /qa 中使用 test 键。测试场景不继承机器遗留的人工模式。 */
export function preferAdminOcr(): boolean {
  return !production() && /^(uat|test|sit)$/i.test(process.env.TESTENV_NAME ?? process.env.AI_TEST_ENV ?? '');
}

// 受管 Chrome 直接连接已有进程，命令行的 --headed 不能证明有人能看到窗口。
function manualWindowAvailable(opts: AdminLoginOptions): boolean {
  return opts.manualFallback !== false &&
    (!process.env.CAIO_TEST_BROWSER_ENDPOINT || process.env.ADMIN_MANUAL_WINDOW === '1');
}

function ocrFailure(error: Error): string {
  // 仅输出分类，不回显 OCR 子进程的原始输出、页面内容或表单值。
  return error.message.match(/找不到 Python|找不到 OCR 脚本|识别缺少依赖|调用 OCR 脚本失败|OCR 脚本退出码 \d+|OCR 脚本输出不是 JSON|验证码图片加载超时|识别不可用|验证码未写入输入框|验证码(?:错误|不正确|已失效)|登录失败|连续 \d+ 次提交未通过|一次都没能提交/)?.[0]
    ?? '未能确认登录成功';
}

/** AI 试玩的后台核单晚于前台操作，先检查依赖；不打开后台、不触发登录。 */
export function preflightAdminOcr(opts: Pick<AdminLoginOptions, 'captcha' | 'manualFallback'>): void {
  if (!preferAdminOcr()) return;
  try {
    checkOcrReady(opts.captcha);
    console.log('[后台登录] OCR 依赖就绪，尚未登录');
  } catch (e) {
    const reason = 'OCR 预检失败（' + ocrFailure(e as Error) + '）';
    if (!opts.manualFallback || !manualWindowAvailable(opts)) {
      throw new Error(`[阻塞] ${reason}，没有已确认可接管的窗口，未进场`);
    }
    console.log('[后台登录] ' + reason + '，登录时仍先尝试 OCR，失败后需人工接管');
  }
}

/** 已登录时复用会话。只有人工入口或识别失败且能接管时才等待输入。 */
export async function loginAdmin(page: Page, opts: AdminLoginOptions = {}): Promise<AdminLoginResult> {
  const autoFirst = preferAdminOcr();
  const manual = opts.manualCaptcha ?? (!autoFirst && process.env.ADMIN_MANUAL_CAPTCHA === '1');
  if (production() && !manual) throw new Error('生产后台禁止自动识别，请使用人工验证');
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
    console.log('[后台登录] 复用有效登录态，未调用 OCR');
    return { alreadyLoggedIn: true, attempts: 0 };
  }
  console.log('[后台登录] 登录态失效，开始账号密码登录');
  await waitLoginForm(page);
  stopOnLoginError((await readLoginError(page)) ?? '');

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
  if (manual && !manualWindowAvailable(opts)) throw new Error('[阻塞] 后台登录需要人工验证，没有已确认可接管的窗口');
  await fillForm();

  const byHand = async (reason: string): Promise<AdminLoginResult> => {
    if (!manualWindowAvailable(opts)) {
      throw new Error(`[阻塞] 后台登录：${reason}，没有已确认可接管的窗口，未等待人工输入`);
    }
    const waitMs = opts.manualWaitMs ?? 5 * 60 * 1000;
    const duration = waitMs < 60_000 ? Math.ceil(waitMs / 1000) + ' 秒' : Math.ceil(waitMs / 60_000) + ' 分钟';
    await page.locator(ADMIN_SELECTORS.captchaInput).first().fill('', { timeout: 5_000 }).catch(() => {});
    await page.locator(ADMIN_SELECTORS.captchaInput).first().focus({ timeout: 5_000 }).catch(() => {});
    const ask = `[需要人工] 后台登录：${reason}。请在当前后台窗口输入图片验证码并点「登录」（最多等 ${duration}）`;
    console.log(ask);
    await opts.onManual?.(ask);
    const deadline = Date.now() + waitMs;
    let lastError = '';
    while (!(await isAdminLoggedIn(page))) {
      if (Date.now() > deadline) {
        throw new Error(
          `后台登录：${duration}内未检测到登录成功（验证码需手动输入，运行时要加 --headed）` +
            (lastError ? `；页面最后提示「${lastError}」` : ''),
        );
      }
      // 锁定和密码错误也可能只更新提示，不清空登录名。
      const err = (await readLoginError(page)) ?? '';
      stopOnLoginError(err);
      const name = page.locator(ADMIN_SELECTORS.loginName).first();
      if ((await name.count().catch(() => 0)) > 0 && (await name.inputValue().catch(() => 'x')) === '') {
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
  if (manual) return byHand('本次为人工验证，未调用 OCR');

  console.log('[后台登录] 准备自动识别登录图片' +
    (autoFirst && process.env.ADMIN_MANUAL_CAPTCHA === '1' ? '，测试环境已忽略遗留人工开关' : ''));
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
    stopOnLoginError(e.message);
    const reason = 'OCR 自动登录未通过（' + ocrFailure(e) + '）';
    console.log('[后台登录] ' + reason);
    if (opts.manualFallback === undefined) throw new Error(reason);
    return byHand(reason);
  });

  if ('alreadyLoggedIn' in result) return result; // 人工分支已按需保存登录态
  console.log(`[后台登录] OCR 登录成功，第 ${result.attempts} 次尝试通过`);
  if (opts.storageStatePath !== false) {
    await saveAdminSession(page, opts.storageStatePath ?? DEFAULT_ADMIN_STORAGE);
  }
  return { alreadyLoggedIn: false, attempts: result.attempts };
}
