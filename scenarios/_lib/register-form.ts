// 生产的注册表单：按访问地区显示一页，或带身份核验的两页。SIT、UAT 是一页表单，仍写在场景脚本里。
// 资料全部是测试资料，公司已允许在生产使用（测试人员 2026-12-26 说明）。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { pythonExecutable } from './captcha';

export const IDENTITY = { name: 'autotest', address: '测试地址1号', country: '中国', birthday: '1990-01-01' };

const COUNTRY = '请选择国家/地区', BIRTHDAY = '请选择出生日期';
export const REGISTER_CAPTCHA_TITLE = '请输入图案的值';
const REGISTER_CAPTCHA_INPUT = '请输入';
const REGISTER_CAPTCHA_SCRIPT = path.resolve(__dirname, '..', '..', 'scripts', 'ocr-register-captcha.py');
const last = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).last();
const holder = (page: Page, hint: string) => page.getByText(hint, { exact: true }).or(page.getByPlaceholder(hint, { exact: true })).filter({ visible: true });

/** 弹层收起后提示文字不再出现，且页面回显所选的值，才算选上 */
async function picked(page: Page, hint: string, value: string): Promise<void> {
  await expect(holder(page, hint), `「${hint}」没有选上`).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll('input')].map((e) => e.value)].join('\n').split('\n').map((s) => s.trim())),
    { message: `「${hint}」回显的不是 ${value}` }).toContain(value);
}

/**
 * 填账号和密码。有「下一页」就点进身份信息页，返回 true；一页表单填完返回 false，不点「注册」。
 * secret 由场景传入，填完会让输入框失焦
 */
export async function fillAccountPage(page: Page, username: string, secret: (hint: string) => Promise<void>): Promise<boolean> {
  const next = last(page, '下一页');
  // 「正在确认所在地区…」期间还没有「下一页」，等它结束再判断是哪种表单
  await page.getByRole('textbox', { name: '请输入密码 8-16位数字+字母', exact: true }).waitFor({ timeout: 60_000 });
  await expect(page.getByText('正在确认所在地区'), '一直在确认所在地区').toBeHidden({ timeout: 60_000 });
  await next.or(page.getByRole('textbox', { name: '请再次输入密码', exact: true })).first().waitFor({ timeout: 60_000 });
  if (!(await next.isVisible())) {
    await page.getByRole('textbox', { name: '请输入用户名', exact: true }).fill(username);
    await secret('请输入密码 8-16位数字+字母');
    await secret('请再次输入密码');
    return false;
  }
  await page.getByRole('textbox', { name: '请输入您的账号', exact: true }).fill(username);
  await secret('请输入密码 8-16位数字+字母');
  await secret('请确认密码 8-16位数字+字母');
  await next.click();
  await page.getByRole('textbox', { name: '请输入证件上的姓名', exact: true }).waitFor({ timeout: 60_000 });
  return true;
}

/** 第 2 页：填身份信息并核对回显，不点「注册」 */
export async function fillIdentityPage(page: Page, id = IDENTITY): Promise<void> {
  await page.getByRole('textbox', { name: '请输入证件上的姓名', exact: true }).fill(id.name);
  await page.getByRole('textbox', { name: '请输入常住地址', exact: true }).fill(id.address);

  await holder(page, COUNTRY).first().click();
  await last(page, id.country).click(); // 点选后弹层自动收起，没有确认按钮
  await picked(page, COUNTRY, id.country);

  await holder(page, BIRTHDAY).first().click();
  await last(page, '完成').waitFor();
  // 年、月、日三列滚轮。目标项在可视区外，鼠标点不到，直接派发点击；选完一列等滚轮停下，再选下一列
  const columns = page.locator('.adm-picker-view-column').filter({ visible: true });
  await expect(columns, '出生日期不是年、月、日三列').toHaveCount(3);
  for (const [i, part] of id.birthday.split('-').entries()) {
    await columns.nth(i).getByText(part, { exact: true }).dispatchEvent('click');
    await page.waitForTimeout(600);
  }
  await last(page, '完成').click();
  await picked(page, BIRTHDAY, id.birthday);
}

export interface RegisterCaptchaOptions {
  /** 注册已经完成（表单关闭 / 进入登录态） */
  isDone: () => Promise<boolean>;
  /** 点「注册」后等验证码弹层出现的时间，默认 10 秒 */
  detectMs?: number;
  /** 自动识别最多尝试次数，默认 3 */
  maxAttempts?: number;
  /** 每次提交后等结果的最长时间，默认 8 秒 */
  settleMs?: number;
  /** Python 可执行文件，默认取 PYTHON 环境变量或 python */
  python?: string;
  /** 单次识别超时，默认 30 秒 */
  timeoutMs?: number;
  /** 离线自检注入；默认调用 scripts/ocr-register-captcha.py */
  recognize?: (png: Buffer) => Promise<string>;
  onProgress?: (message: string) => void;
}

interface PatternOcrJson {
  answer?: string;
}

/** 验证码图片加载时弹层会显示「加载中...」，等到它消失再截图，否则截到空占位图。 */
async function waitCaptchaReady(page: Page, timeoutMs = 15_000): Promise<void> {
  const loading = page.getByText(/加载中/).filter({ visible: true });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await loading.count().catch(() => 0)) === 0) {
      await page.waitForTimeout(200); // 等画布绘制完成
      return;
    }
    await page.waitForTimeout(200);
  }
  throw new Error('注册图形验证码一直显示加载中');
}

/** 调用本地脚本识别当前截图里的算式验证码，返回要填入的答案。答案不写日志。 */
export function recognizeRegisterCaptchaPng(
  png: Buffer,
  opts: Pick<RegisterCaptchaOptions, 'python' | 'timeoutMs'> = {},
): string {
  if (!existsSync(REGISTER_CAPTCHA_SCRIPT)) {
    throw new Error(`找不到注册验证码识别脚本：${REGISTER_CAPTCHA_SCRIPT}`);
  }
  const res = spawnSync(pythonExecutable(opts.python), [REGISTER_CAPTCHA_SCRIPT, '--stdin', '--json'], {
    input: png,
    timeout: opts.timeoutMs ?? 30_000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });
  if (res.error) {
    const err = res.error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      throw new Error(`找不到 Python（${pythonExecutable(opts.python)}）：安装 Python 3.9+，或设置 PYTHON 环境变量`);
    }
    const detail = res.stderr?.toString('utf8').split('\n').find((l) => l.startsWith('[FAIL]'))?.replace('[FAIL]', '').trim();
    throw new Error(`调用注册验证码识别脚本失败：${err.code ?? err.message}${detail ? `（${detail}）` : ''}`);
  }
  if (res.status === null) {
    throw new Error(`注册验证码识别脚本异常退出${res.signal ? `（${res.signal}）` : ''}`);
  }
  if (res.status === 3) throw new Error('注册图形验证码识别缺少依赖，请检查 scripts/requirements-ocr.txt');
  if (res.status === 4) {
    const detail = res.stderr.toString('utf8').split('\n').find((l) => l.startsWith('[FAIL]'))?.replace('[FAIL]', '').trim();
    throw new Error(`注册图形验证码识别不可用${detail ? `（${detail}）` : ''}`);
  }
  if (res.status !== 0) throw new Error(`注册验证码识别脚本退出码 ${res.status}`);
  let parsed: PatternOcrJson;
  try {
    parsed = JSON.parse(res.stdout.toString('utf8')) as PatternOcrJson;
  } catch {
    throw new Error('注册验证码识别脚本输出不是 JSON');
  }
  const answer = String(parsed.answer ?? '').trim();
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(answer)) throw new Error('注册验证码识别脚本没有给出有效答案');
  return answer;
}

/**
 * 点「注册」后若出现图形验证码「请输入图案的值」，自动识别、填写并提交；失败换一张重试。
 * 返回 true 表示验证码通过且注册完成；false 表示没有出现验证码，交回原流程继续判断。
 */
export async function handleRegisterCaptcha(page: Page, opts: RegisterCaptchaOptions): Promise<boolean> {
  const title = page.getByText(REGISTER_CAPTCHA_TITLE, { exact: true }).filter({ visible: true }).first();
  const detectUntil = Date.now() + (opts.detectMs ?? 10_000);
  let seen = false;
  while (Date.now() < detectUntil) {
    if (await title.isVisible().catch(() => false)) {
      seen = true;
      break;
    }
    if (await opts.isDone().catch(() => false)) return false;
    await page.waitForTimeout(200);
  }
  if (!seen) return false;

  const maxAttempts = opts.maxAttempts ?? 3;
  const settleMs = opts.settleMs ?? 8_000;
  const recognize = opts.recognize ?? ((png: Buffer) => Promise.resolve(recognizeRegisterCaptchaPng(png, opts)));
  let lastError = '';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (await opts.isDone().catch(() => false)) return true;
    opts.onProgress?.(`[注册验证码] 第 ${attempt}/${maxAttempts} 次自动识别`);
    let answer: string;
    try {
      await waitCaptchaReady(page);
      const png = await page.screenshot({ type: 'png', animations: 'disabled' });
      answer = await recognize(png);
    } catch (e) {
      lastError = (e as Error).message;
      await page.waitForTimeout(800);
      continue;
    }

    const input = page.getByPlaceholder(REGISTER_CAPTCHA_INPUT, { exact: true }).filter({ visible: true }).first();
    await input.fill(answer);
    const actual = await input.inputValue();
    if (actual !== answer) {
      lastError = '验证码未写入输入框';
      continue;
    }
    const submit = page.getByRole('button', { name: '提交', exact: true }).filter({ visible: true }).last();
    await submit.click();

    const deadline = Date.now() + settleMs;
    while (Date.now() < deadline) {
      if (await opts.isDone().catch(() => false)) return true;
      await page.waitForTimeout(200);
    }
    lastError = '提交后未通过';
  }
  throw new Error(`注册图形验证码自动识别 ${maxAttempts} 次未通过：${lastError}`);
}
