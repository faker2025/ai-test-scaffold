// 图形验证码：取当前显示的图片 → OCR → 填写 → 提交，失败换一张重试。
// 识别由 scripts/ocr-captcha.py 完成（ddddocr），图片只经标准输入传递，不落盘、不打印。
//
// 关键点：验证码与浏览器会话绑定，**不能**用 request / fetch 重新取图——那样会让服务端换一张，
// 页面上这张立即失效。所以一律对页面上已显示的 <img> 截图后识别。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Frame, Locator } from '@playwright/test';

export const LOGIN_STOP = /次数过多|已锁定|稍后再试|限制登录|密码错误|账号不存在/;
const SCRIPT = path.resolve(__dirname, '..', '..', 'scripts', 'ocr-captcha.py');

export type CaptchaCharset = 'digits' | 'alnum' | 'any';

export interface CaptchaReadOptions {
  /** 限定字符集，默认 digits */
  charset?: CaptchaCharset;
  /** 期望长度；不符视为识别不可用（由调用方刷新重试） */
  length?: number;
  /** 低于该置信度视为识别不可用，默认 0.9 */
  minConfidence?: number;
  /** Python 可执行文件，默认取 PYTHON 环境变量或 python */
  python?: string;
  /** 单次识别的超时，默认 20 秒 */
  timeoutMs?: number;
}

export interface CaptchaRead {
  /** 识别出的字符；只在内存与当步填写中使用，禁止写进执行记录 / fail.md / 截图 */
  text: string;
  confidence: number;
}

/** 识别不可用（置信度低、长度不符、图片空白）：换一张验证码重试即可，不是环境故障。 */
export class CaptchaUnusableError extends Error {
  readonly retryable = true;
}

interface OcrJson {
  text: string;
  length: number;
  confidence: number;
}

export function pythonExecutable(explicit?: string): string {
  return explicit ?? process.env.PYTHON ?? process.env.PYTHON_BIN ?? 'python';
}

/** 预检和实际识别共用同一个 Python、脚本和超时。 */
function runOcr(args: string[], opts: CaptchaReadOptions, image?: Buffer): Buffer {
  if (!existsSync(SCRIPT)) {
    throw new Error(`找不到 OCR 脚本：${SCRIPT}（确认从仓库内运行，或检查 scripts/ocr-captcha.py 是否存在）`);
  }
  const res = spawnSync(pythonExecutable(opts.python), [SCRIPT, ...args], {
    input: image,
    timeout: opts.timeoutMs ?? 20_000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });

  if (res.error) {
    const err = res.error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      throw new Error(`找不到 Python（${pythonExecutable(opts.python)}）：安装 Python 3.9+，或设置 PYTHON 环境变量指向解释器`);
    }
    throw new Error(`调用 OCR 脚本失败：${err.message}`);
  }
  if (res.status === 3) throw new Error('图形验证码识别缺少依赖，请检查 scripts/requirements-ocr.txt');
  if (res.status === 4) throw new CaptchaUnusableError('识别不可用');
  if (res.status !== 0) throw new Error(`OCR 脚本退出码 ${res.status}`);
  return res.stdout;
}

export function checkOcrReady(opts: CaptchaReadOptions = {}): void {
  runOcr(['--check'], opts);
}

/** 识别一张图片字节（PNG / JPEG）。同步调用，单次约 0.5 秒。 */
export function ocrCaptcha(image: Buffer, opts: CaptchaReadOptions = {}): CaptchaRead {
  const args = ['--stdin', '--json', '--charset', opts.charset ?? 'digits'];
  if (opts.length !== undefined) args.push('--length', String(opts.length));
  if (opts.minConfidence !== undefined) args.push('--min-conf', String(opts.minConfidence));
  console.log('[后台登录] 调用本地 OCR 脚本');
  const output = runOcr(args, opts, image);
  let parsed: OcrJson;
  try {
    parsed = JSON.parse(output.toString('utf8')) as OcrJson;
  } catch {
    throw new Error('OCR 脚本输出不是 JSON');
  }
  return { text: parsed.text, confidence: parsed.confidence };
}

/** 等图片真正加载完，避免截到占位 / 半张图。 */
export async function waitCaptchaImageReady(image: Locator, timeoutMs = 10_000): Promise<void> {
  await image.waitFor({ state: 'visible', timeout: timeoutMs });
  await image.evaluate(
    async (el, timeout) => {
      const img = el as HTMLImageElement;
      const deadline = Date.now() + timeout;
      const done = () => img.complete && img.naturalWidth > 0;
      while (!done()) {
        if (Date.now() > deadline) throw new Error('验证码图片加载超时');
        await new Promise((r) => setTimeout(r, 100));
      }
    },
    timeoutMs,
  );
}

/** 截当前显示的验证码图片。**不要**改成按 src 重新请求图片。 */
async function captchaPng(image: Locator): Promise<Buffer> {
  await waitCaptchaImageReady(image);
  return image.screenshot({ animations: 'disabled' });
}

/** 截当前显示的验证码图片并识别。 */
export async function readCaptcha(image: Locator, opts: CaptchaReadOptions = {}): Promise<CaptchaRead> {
  return ocrCaptcha(await captchaPng(image), opts);
}

/** 换一张验证码：优先点图片（页面自己的刷新逻辑），点不动时给 src 加缓存参数兜底。 */
export async function refreshCaptcha(image: Locator, timeoutMs = 5_000): Promise<void> {
  const before = await image.evaluate((el) => (el as HTMLImageElement).src);
  await image.click({ timeout: timeoutMs });
  const reloaded = await image
    .evaluate(
      async (el, args) => {
        const img = el as HTMLImageElement;
        const deadline = Date.now() + args.timeout;
        while (Date.now() < deadline) {
          if (img.src !== args.before && img.complete && img.naturalWidth > 0) return true;
          await new Promise((r) => setTimeout(r, 100));
        }
        return false;
      },
      { before, timeout: timeoutMs },
    )
    .catch(() => false);

  if (reloaded) return;

  // 兜底：页面没有点击刷新逻辑（或 src 没变）时自己换一个带时间戳的地址，仍走同一会话取图。
  await image.evaluate(async (el, timeout) => {
    const img = el as HTMLImageElement;
    const url = new URL(img.src, location.href);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('验证码图片不是 http 地址（可能是 base64 / blob），无法用换地址的方式刷新：先确认页面支持点击换图');
    }
    url.searchParams.set('t', String(Date.now()));
    img.src = url.toString();
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (img.complete && img.naturalWidth > 0) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('刷新验证码图片超时');
  }, timeoutMs);
}

/** 填写并回读校验，避免填进只读 / 被清空的输入框。 */
export async function fillCaptcha(input: Locator, text: string): Promise<void> {
  await input.fill(text);
  const actual = await input.inputValue();
  if (actual !== text) {
    throw new Error(`验证码未写入输入框（期望长度 ${text.length}，实际长度 ${actual.length}）`);
  }
}

export interface SolveCaptchaOptions extends CaptchaReadOptions {
  image: Locator;
  input: Locator;
  submit: Locator;
  /** 判定是否已通过（登录成功后登录表单消失等） */
  isSolved: () => Promise<boolean>;
  /** 由人看图给出字符，传了就不调用 OCR */
  ask?: (png: Buffer) => Promise<string>;
  /** 最多尝试次数（每次失败换一张验证码），默认 3 */
  maxAttempts?: number;
  /** 每次提交后等待结果的最长时间，默认 10 秒 */
  settleMs?: number;
  /** 读页面上失败提示，拼进最终报错，便于判断是验证码错还是账号密码错 */
  readErrorText?: () => Promise<string | null>;
  /**
   * 每次重试前调用（第 2 次起）。表单提交失败会整页重刷，账号密码等非验证码字段会被清空，
   * 在这里重新填一遍，否则重试必然失败。
   */
  beforeAttempt?: (attempt: number) => Promise<void>;
}

export interface SolveCaptchaResult {
  attempts: number;
  confidence: number;
  /** 最后一次成功提交时识别出的字符；不写日志、不落盘 */
  text: string;
}

/**
 * 提交后等结果：成功立刻返回。表单提交会整页刷新，页面换了之后看到失败提示就结束，
 * 不必等满 settleMs；既不刷新也不成功的（前端校验拦住），最多等到 settleMs。
 * 不等页面 load 事件——后台首页图片、统计等子资源慢，等它会白等好几秒。
 */
async function waitOutcome(
  opts: Pick<SolveCaptchaOptions, 'isSolved' | 'readErrorText'>,
  nav0: number,
  navs: () => number,
  settleMs: number,
): Promise<boolean> {
  const deadline = Date.now() + settleMs;
  let navigated = false;
  for (;;) {
    if (await opts.isSolved().catch(() => false)) return true;
    if (!navigated && navs() > nav0) navigated = true;
    if (navigated && (await opts.readErrorText?.().catch(() => null))) return false;
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 150));
  }
}

/**
 * 识别 → 填写 → 提交 → 判定；没通过就换一张验证码重试。
 * 识别不确定（置信度低 / 长度不符）时直接换图，不提交，省掉一次失败尝试。
 */
export async function solveCaptcha(opts: SolveCaptchaOptions): Promise<SolveCaptchaResult> {
  const maxAttempts = opts.maxAttempts ?? 3;
  const settleMs = opts.settleMs ?? 10_000;
  const page = opts.image.page();
  let navs = 0;
  const onNavigate = (frame: Frame) => {
    if (frame === page.mainFrame()) navs += 1;
  };
  page.on('framenavigated', onNavigate);

  let lastError = '';
  let submitted = 0;
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        if (attempt > 1) await opts.beforeAttempt?.(attempt);
        // 页面可能整页换掉（被限制登录、维护页）：没有验证码图片时把页面上的原因报出来，
        // 不要当成定位失败干等超时
        if ((await opts.image.count().catch(() => 0)) === 0) {
          lastError =
            (await opts.readErrorText?.().catch(() => null)) || '页面上已经没有验证码图片（登录表单不在了）';
          break;
        }
        const read = opts.ask ? { text: await opts.ask(await captchaPng(opts.image)), confidence: 1 } : await readCaptcha(opts.image, opts);
        await fillCaptcha(opts.input, read.text);
        // 提交前记下导航次数：click() 自己可能已经等过这次跳转，不能等点完再记
        const nav0 = navs;
        await opts.submit.click();
        submitted += 1;
        if (await waitOutcome(opts, nav0, () => navs, settleMs)) {
          return { attempts: attempt, confidence: read.confidence, text: read.text };
        }
        lastError = (await opts.readErrorText?.().catch(() => null)) || '提交后仍未通过';
        // 凭据错误或后台限频时立即停止，不刷新重试。
        if (LOGIN_STOP.test(lastError)) break;
      } catch (e) {
        if (!(e instanceof CaptchaUnusableError)) throw e;
        lastError = e.message;
      }
      if (attempt < maxAttempts) {
        // 表单都没了（被限制登录 / 维护页）或刷新不出来：别再重试，把已经读到的原因报出去
        if ((await opts.image.count().catch(() => 0)) === 0) break;
        try {
          await refreshCaptcha(opts.image);
        } catch {
          break;
        }
      }
    }
  } finally {
    page.off('framenavigated', onNavigate);
  }

  const hint = /次数过多|已锁定|稍后再试|限制登录/.test(lastError)
    ? '（后台按失败次数限制了登录，不是验证码识别的问题：等限制解除再跑；限制期内反复重试会把锁定期延长）'
    : lastError.includes('密码') || lastError.includes('账号')
      ? '（页面提示账号 / 密码错误：先核对 test-env.toml 的账号密码，再怀疑验证码）'
      : '';
  const tried = submitted === 0 ? '一次都没能提交' : `连续 ${submitted} 次提交未通过`;
  throw new Error(`图片验证码${tried}（上限 ${maxAttempts} 次）：${lastError}${hint}`);
}
