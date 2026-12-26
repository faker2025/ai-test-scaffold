// 登录页 GeeTest v4 滑块：读取背景和滑块小图 → 本地 OCR 算缺口 → 鼠标拖动滑块按钮。
// 识别与拖动结果只在内存中使用，不落盘、不打印。失败换一张重试，最多 3 次。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { pythonExecutable } from './captcha';

const SCRIPT = path.resolve(__dirname, '..', '..', 'scripts', 'ocr-slider.py');
const SEL = {
  bg: '.geetest_bg',
  piece: ['.geetest_slice_bg', '.geetest_slice'],
  handle: ['.geetest_btn', '.geetest_slider_button'],
  start: '.geetest_btn_click',
  box: '.geetest_box, .geetest_panel',
} as const;
const PROMPT = '请拖动滑块完成拼图';
const START_TEXT = '点击按钮开始验证';

export interface GapLocation {
  gapLeft: number;
  bgWidth: number;
  targetWidth: number;
  confidence?: number;
}

export interface SliderOptions {
  /** 最多尝试次数，默认 3 */
  maxAttempts?: number;
  /** 拖动后等结果的最长时间，默认 10 秒 */
  settleMs?: number;
  /** Python 可执行文件，默认取 PYTHON 环境变量或 python */
  python?: string;
  /** 登录已经完成（进入下一步或登录表单消失） */
  isDone?: () => Promise<boolean>;
  /** 离线自检注入；默认调用 scripts/ocr-slider.py */
  locateGap?: () => Promise<GapLocation>;
  onProgress?: (message: string) => void;
}

interface SliderJson {
  gap_left?: number;
  bg_width?: number;
  target_width?: number;
  confidence?: number;
}

/** 按优先级逐个找可见元素；避免并集选择器按 DOM 顺序命中外层空壳 */
async function pick(page: Page, selectors: readonly string[]): Promise<Locator> {
  for (const selector of selectors) {
    const locator = page.locator(selector).filter({ visible: true }).first();
    if (await locator.count().catch(() => 0) > 0) return locator;
  }
  return page.locator(selectors[0]).first();
}

const bgLocator = (page: Page) => pick(page, [SEL.bg]);
const pieceLocator = (page: Page) => pick(page, SEL.piece);
const handleLocator = (page: Page) => pick(page, SEL.handle);

function startLocator(page: Page): Locator {
  return page.locator(SEL.start).or(page.getByText(START_TEXT, { exact: true })).filter({ visible: true }).first();
}

async function startPresent(page: Page): Promise<boolean> {
  const start = startLocator(page);
  return (await start.count().catch(() => 0)) > 0 && (await start.isVisible().catch(() => false));
}

async function sliderStillVisible(page: Page): Promise<boolean> {
  const bg = page.locator(SEL.bg).filter({ visible: true });
  const handles = page.locator(SEL.handle.join(', ')).filter({ visible: true });
  const prompt = page.getByText(PROMPT, { exact: true }).filter({ visible: true });
  return (await bg.count().catch(() => 0)) > 0
    || (await handles.count().catch(() => 0)) > 0
    || (await prompt.count().catch(() => 0)) > 0;
}

/** 页面是否出现滑块验证（包括初始的「点击按钮开始验证」） */
export async function sliderChallengePresent(page: Page): Promise<boolean> {
  if (await sliderStillVisible(page)) return true;
  return startPresent(page);
}

async function readImageBytes(page: Page, locator: Locator, name: string): Promise<Buffer> {
  const src = await locator.evaluate((el) => {
    const fromNode = (node: Element): string => {
      for (const style of [
        getComputedStyle(node).backgroundImage,
        getComputedStyle(node, '::before').backgroundImage,
        getComputedStyle(node, '::after').backgroundImage,
      ]) {
        const m = style && style !== 'none' ? style.match(/url\(["']?(.*?)["']?\)/) : null;
        if (m?.[1]) return m[1];
      }
      if (node instanceof HTMLImageElement) return node.currentSrc || node.src || '';
      if (node instanceof HTMLCanvasElement) return node.toDataURL('image/png');
      return '';
    };
    const root = el as Element;
    for (const node of [root, ...Array.from(root.querySelectorAll('*'))]) {
      const found = fromNode(node);
      if (found) return found;
    }
    return '';
  });
  if (!src) throw new Error(`${name}图片地址为空`);
  if (src.startsWith('data:')) return Buffer.from(src.slice(src.indexOf(',') + 1), 'base64');
  const res = await page.request.get(new URL(src, page.url()).toString());
  if (!res.ok()) throw new Error(`${name}图片下载失败（HTTP ${res.status()}）`);
  return res.body();
}

function locateGapWithPython(payload: { target: string; background: string }, python?: string): GapLocation {
  if (!existsSync(SCRIPT)) throw new Error(`找不到滑块识别脚本：${SCRIPT}`);
  const res = spawnSync(pythonExecutable(python), [SCRIPT, '--stdin', '--json'], {
    input: JSON.stringify(payload),
    timeout: 20_000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });
  if (res.error) {
    const err = res.error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') throw new Error(`找不到 Python（${pythonExecutable(python)}）`);
    throw new Error(`调用滑块识别脚本失败：${err.code ?? err.message}`);
  }
  if (res.status === 3) throw new Error('滑块识别缺少依赖，请检查 scripts/requirements-ocr.txt');
  if (res.status !== 0) {
    const detail = res.stderr.toString('utf8').split('\n').find((l) => l.startsWith('[FAIL]'))?.replace('[FAIL]', '').trim();
    throw new Error(`滑块识别不可用${detail ? `（${detail}）` : ''}`);
  }
  let parsed: SliderJson;
  try {
    parsed = JSON.parse(res.stdout.toString('utf8')) as SliderJson;
  } catch {
    throw new Error('滑块识别脚本输出不是 JSON');
  }
  if (parsed.gap_left === undefined || !parsed.bg_width) throw new Error('滑块识别脚本没有给出缺口位置');
  return {
    gapLeft: parsed.gap_left,
    bgWidth: parsed.bg_width,
    targetWidth: parsed.target_width ?? 0,
    confidence: parsed.confidence,
  };
}

async function locateGapFromPage(page: Page, bg: Locator, piece: Locator, opts: SliderOptions): Promise<GapLocation> {
  if (opts.locateGap) return opts.locateGap();
  const [target, background] = await Promise.all([
    readImageBytes(page, piece, '滑块'),
    readImageBytes(page, bg, '背景'),
  ]);
  return locateGapWithPython({ target: target.toString('base64'), background: background.toString('base64') }, opts.python);
}

async function dragSlider(page: Page, handleBox: { x: number; y: number; width: number; height: number }, delta: number): Promise<void> {
  const startX = handleBox.x + handleBox.width / 2;
  const startY = handleBox.y + handleBox.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  const steps = 28;
  const durationMs = 750;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const eased = t * t * (3 - 2 * t);
    const jitterX = i < steps ? (Math.random() - 0.5) * 1.5 : 0;
    const jitterY = i < steps ? (Math.random() - 0.5) * 1.2 : 0;
    await page.mouse.move(
      startX + delta * eased + jitterX,
      startY + Math.sin(t * Math.PI) * 1.5 + jitterY,
    );
    await page.waitForTimeout(Math.max(8, durationMs / steps + (Math.random() - 0.5) * 12));
  }
  await page.waitForTimeout(120);
  await page.mouse.up();
}

async function waitSliderResult(page: Page, opts: SliderOptions, settleMs: number): Promise<boolean> {
  const deadline = Date.now() + settleMs;
  while (Date.now() < deadline) {
    if (opts.isDone && (await opts.isDone().catch(() => false))) return true;
    if (!(await sliderStillVisible(page))) {
      if (await startPresent(page)) return false; // 验证失败，回到「点击按钮开始验证」
      if (!opts.isDone) return true;
    }
    await page.waitForTimeout(200);
  }
  return opts.isDone ? await opts.isDone().catch(() => false) : !(await sliderStillVisible(page)) && !(await startPresent(page));
}

/**
 * 页面出现滑块验证时自动识别缺口并拖动；没有滑块返回 false。
 * 通过或滑块消失返回 true；重试用尽抛错，由调用方写入登录失败原因。
 */
export async function solveSliderIfVisible(page: Page, opts: SliderOptions = {}): Promise<boolean> {
  // 极验侧封禁（Error code: 60500）时立即停止，继续点击重试只会加重风控
  const blocked = page.getByText(/极验封禁|Error code:\s*60500/).filter({ visible: true });
  if ((await blocked.count().catch(() => 0)) > 0) {
    throw new Error('极验封禁（Error code: 60500），已停止重试');
  }
  if (!(await sliderChallengePresent(page))) return false;
  const maxAttempts = opts.maxAttempts ?? 3;
  const settleMs = opts.settleMs ?? 10_000;
  opts.onProgress?.('[登录滑块] 检测到滑块验证，开始识别');

  // 先点「点击按钮开始验证」，等背景和滑块按钮出现
  const readyBy = Date.now() + 15_000;
  while (Date.now() < readyBy) {
    const bg = await bgLocator(page);
    const handle = await handleLocator(page);
    if ((await bg.count().catch(() => 0)) > 0 && (await handle.count().catch(() => 0)) > 0) break;
    if (await startPresent(page)) await startLocator(page).click({ timeout: 3_000 }).catch(() => {});
    await page.waitForTimeout(300);
  }

  let lastError = '';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    opts.onProgress?.(`[登录滑块] 第 ${attempt}/${maxAttempts} 次识别并拖动`);
    try {
      const bg = await bgLocator(page);
      const piece = await pieceLocator(page);
      const handle = await handleLocator(page);
      await bg.waitFor({ state: 'visible', timeout: 10_000 });
      await handle.waitFor({ state: 'visible', timeout: 10_000 });
      const bgBox = await bg.boundingBox();
      const handleBox = await handle.boundingBox();
      const pieceBox = await piece.boundingBox().catch(() => null);
      if (!bgBox || !handleBox) throw new Error('滑块元素没有位置');
      const gap = await locateGapFromPage(page, bg, piece, opts);
      if (!gap.bgWidth || gap.bgWidth <= 0) throw new Error('滑块背景尺寸无效');
      const gapLeftDisplayed = gap.gapLeft * (bgBox.width / gap.bgWidth);
      const pieceLeft = pieceBox ? Math.max(0, pieceBox.x - bgBox.x) : 0;
      const delta = Math.max(0, Math.min(bgBox.width, gapLeftDisplayed - pieceLeft));
      if (delta < 5) throw new Error('滑块缺口距离无效');
      await dragSlider(page, handleBox, delta);
      if (await waitSliderResult(page, opts, settleMs)) return true;
      lastError = '拖动后滑块验证未通过';
    } catch (e) {
      lastError = (e as Error).message;
    }
    if (!(await sliderChallengePresent(page))) return true;
    if (await startPresent(page)) await startLocator(page).click({ timeout: 3_000 }).catch(() => {});
    await page.waitForTimeout(500);
  }
  throw new Error(`登录滑块验证未通过（重试 ${maxAttempts} 次）：${lastError}`);
}
