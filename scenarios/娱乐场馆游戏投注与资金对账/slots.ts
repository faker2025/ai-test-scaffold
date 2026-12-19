// S4 · PP 电子。Canvas 无可访问的金额控件。只识别录制中核实过的 4.00 元单转界面。
// 平台「转账」只读弹窗可能隐藏尾款。保留原始读数，派彩由后台唯一注单提供。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, type Page } from '@playwright/test';
import type { PlayContext, Receipt } from './model';
import { decode, findPatch, refs, type Raster } from './vision';
import { readGameBalance } from './wallet';

// 中文字体随系统不同，Windows 和 Mac 各留一张参考图。每次须与同一张的全部特征相符。
const names = ['slot-stake.png', 'slot-stake-mac.png'];
let samples: Raster[] | undefined;
const references = () => samples ??= names.map(name => decode(readFileSync(join(refs, name))));
// 只比对旋转箭头。按钮上方的提示文字时有时无。
const spin = (image: Raster, ref: Raster, radius: number) => findPatch(image, ref, [172, 490, 52, 44], radius);
const betting = (image: Raster, ref: Raster, radius: number) => findPatch(image, ref, [170, 411, 48, 20], radius);

// 进场后判断游戏画面是否已加载
export const slotLoaded = (image: Raster) => references().some(ref => !!spin(image, ref, 8) && !!betting(image, ref, 8));

type Ready = { state: 'ready'; point: { x: number; y: number }; digits: Buffer };
type View = Ready | { state: 'spinning' } | null;

// 同一个画面内同时识别游戏名、完整赌注栏和金额“4”，不能把 14.00 等当作 4.00。
// 坐标框只用于比对参考图。实际点击点必须来自当次旋转按钮的唯一匹配。
export function slotView(image: Raster): View {
  for (const ref of references()) {
    const view = viewBy(image, ref);
    if (view) return view;
  }
  return null;
}

function viewBy(image: Raster, ref: Raster): View {
  const stake = findPatch(image, ref, [221, 627, 91, 20], 2);
  if (!stake || !findPatch(image, ref, [39, 18, 62, 19], 2)) return null;
  // 金额整块的相似度会稀释小数位的差别。再逐像素核对 ¥4.00 的白色字形，
  // 包括小数点和右侧留白。有一个字形不符就拒绝，不能由余额倒推本笔金额。
  for (let y = 629; y < 647; y++) for (let x = 257; x < 309; x++) {
    const from = (y * ref.width + x) * 4;
    const to = ((y + stake.y - 637) * image.width + x + stake.x - 266) * 4;
    if ((ref.data[from + 1] >= 150) !== (image.data[to + 1] >= 150)) return null;
  }

  const point = spin(image, ref, 4);
  const ready = betting(image, ref, 4);
  if (!point && !ready) {
    // 录制中旋转时按钮会变为红色方形停止键，不能只依据“下注！”暂时消失判定已转。
    let red = 0;
    for (let y = 493; y < 530; y++) for (let x = 179; x < 216; x++) {
      const i = (y * image.width + x) * 4;
      if (image.data[i] > 145 && image.data[i + 1] < 80 && image.data[i + 2] < 115) red++;
    }
    return red >= 280 && red <= 450 ? { state: 'spinning' } : null;
  }
  if (!point || !ready || !findPatch(image, ref, [110, 597, 53, 31], 3)) return null;
  // 余额字形只用来检测画面是否变化，不据此猜金额。数值在同一场馆的只读弹窗内核实。
  const digits = Buffer.alloc(100 * 14);
  let ink = 0;
  for (let y = 0; y < 14; y++) for (let x = 0; x < 100; x++) {
    const i = ((y + 631) * image.width + x + 120) * 4;
    const white = Math.min(image.data[i], image.data[i + 1], image.data[i + 2]) > 155;
    if (white) { digits[y * 100 + x] = 1; ink++; }
  }
  return ink > 70 ? { state: 'ready', point, digits } : null;
}

async function view(page: Page) {
  return slotView(decode(await page.screenshot({ scale: 'css' })));
}

async function readyView(page: Page): Promise<Ready> {
  let result: Ready | undefined;
  await expect.poll(async () => {
    const current = await view(page);
    if (current?.state === 'ready') result = current;
    return !!result;
  }, { timeout: 12000, message: 'PP 电子 · 未确认小丑珠宝、4 元赌注和单次旋转就绪' }).toBe(true);
  return result!;
}

// 每次重新打开只读弹窗。派奖可能晚于转轮停止，单个瞬时读数不能作为结算余额。
async function stableBalance(page: Page): Promise<number> {
  let prior: number | undefined;
  for (let i = 0; i < 4; i++) {
    if (i) await delay(350);
    const current = await readGameBalance(page);
    if (current === prior) return current;
    prior = current;
  }
  throw Error('PP 电子 · 游戏余额持续变化，停止操作并查账');
}

// 两次同额旋转的 ±60 秒查单窗口不能重叠。已花在后台核单的时间计入间隔。
export function slotWaitMs(lastAt: number, now: number): number {
  if (!Number.isSafeInteger(lastAt) || lastAt <= 0 || !Number.isSafeInteger(now) || now < lastAt) {
    throw Error('PP 电子 · 上笔时间异常');
  }
  return Math.max(0, 125_000 - (now - lastAt));
}

export async function playSlots(ctx: PlayContext): Promise<Receipt> {
  const { page, venue, amount, previous, shot } = ctx;
  if (venue !== 'PP电子' || amount !== 4 || previous.some(a => a.status !== 'accepted')) {
    throw Error('PP 电子 · 场馆、授权金额或上次受理状态不符');
  }
  const last = previous.at(-1);
  const lastAt = last?.at ?? ctx.previousSlotAt;
  if (lastAt !== undefined) {
    const remaining = slotWaitMs(lastAt, Date.now());
    if (remaining > 0) await delay(remaining);
  }
  await readyView(page);
  const before = await stableBalance(page);
  // 两次显示可能一次带角分、一次不带
  const continuous = last?.after === undefined || Math.abs(before - last.after) < 1;
  if (!Number.isFinite(before) || before < amount || !continuous) {
    throw Error('PP 电子 · 游戏余额不足或与上次不一致');
  }
  const initial = await readyView(page);
  await shot('cp-4-1-ready');
  const event = '小丑珠宝';
  const now = await view(page);
  if (now?.state !== 'ready' || !now.digits.equals(initial.digits)) {
    throw Error('PP 电子 · 旋转前画面或余额变化，停止点击');
  }
  const { x, y } = now.point;
  const inGame = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y) instanceof HTMLIFrameElement, { x, y });
  if (!inGame) throw Error('PP 电子 · 游戏画面被遮挡');
  if (lastAt !== undefined && slotWaitMs(lastAt, Date.now()) > 0) throw Error('PP 电子 · 距上次旋转未满 125 秒，停止点击');
  await ctx.submit({ event, before }, () => page.mouse.click(x, y));
  await expect.poll(async () => (await view(page))?.state, {
    intervals: [100, 150, 200], timeout: 4000, message: 'PP 电子 · 未确认转动，禁止再点',
  }).toBe('spinning');
  await shot('cp-4-1-spinning');
  await readyView(page);
  await shot('cp-4-2-result');
  const after = await stableBalance(page);
  return { before, after, event };
}
