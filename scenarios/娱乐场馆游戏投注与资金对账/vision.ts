// 无文字控件只由本次截图匹配。找不到、画面缩放或出现多处匹配时不提供点击位置。
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// 使用项目已锁定的 Playwright PNG 解码器。只在 Node 端处理截图，不向页面发送图像。
const { PNG } = require('playwright-core/lib/utilsBundle');
export type Raster = { width: number; height: number; data: Buffer };
export type Box = [number, number, number, number];
type Point = { x: number; y: number };
export const decode = (bytes: Buffer): Raster => PNG.sync.read(bytes);

// 参考图保持 393×659 原画布，只留用于比对的图标，其余涂灰，不含账号和页面内容。
export const refs = join(__dirname, 'refs');
const references = new Map<string, Raster>();
function template(name: string) {
  if (!references.has(name)) references.set(name, decode(readFileSync(join(refs, name))));
  return references.get(name)!;
}

export function findPatch(image: Raster, reference: Raster, box: Box, radius = 8): Point | null {
  const [x, y, w, h] = box;
  if (image.width !== reference.width || image.height !== reference.height ||
      ![x, y, w, h, radius].every(Number.isInteger) || Math.min(x, y, radius) < 0 || radius > 120 ||
      w < 5 || h < 5 || x + w > image.width || y + h > image.height) return null;
  const { width, height } = image;
  const expected = reference.data, actual = image.data;
  const index = (col: number, row: number) => (row * width + col) * 4;
  // 平坦色块不可作为按钮。优先检验与背景反差大的像素，排除只有背景相似的图块。
  const background = index(x, y);
  const details: number[] = [];
  const flat: number[] = [];
  for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) {
    const i = index(c, r);
    const contrast = [0, 1, 2].some(k => Math.abs(expected[i + k] - expected[background + k]) > 45);
    (contrast ? details : flat).push(i);
  }
  if (details.length < 10) return null;
  function score(offset: number, pixels: number[], tolerance: number) {
    let error = 0;
    const limit = pixels.length * tolerance * 3;
    for (const i of pixels) {
      const j = i + offset;
      error += Math.abs(actual[j] - expected[i]) + Math.abs(actual[j + 1] - expected[i + 1]) + Math.abs(actual[j + 2] - expected[i + 2]);
      if (error > limit) return Infinity;
    }
    return error;
  }
  let best = Infinity, hit: Point | null = null;
  for (let row = Math.max(y - radius, 0); row <= Math.min(y + radius, height - h); row++) {
    for (let col = Math.max(x - radius, 0); col <= Math.min(x + radius, width - w); col++) {
      const offset = index(col, row) - background;
      let error = score(offset, details, 13);
      if (!Number.isFinite(error)) continue;
      error += score(offset, flat, 10);
      if (!Number.isFinite(error)) continue;
      const center = { x: col + Math.floor(w / 2), y: row + Math.floor(h / 2) };
      if (hit && (Math.abs(hit.x - center.x) > 3 || Math.abs(hit.y - center.y) > 3)) return null;
      if (error < best) { best = error; hit = center; }
    }
  }
  return hit;
}

export async function visiblePatch(page: Page, reference: string, box: Box, radius = 8): Promise<Point | null> {
  return findPatch(decode(await page.screenshot({ scale: 'css' })), template(reference), box, radius);
}

// 非 DOM 卡片的稀疏颜色特征。分别取自 12/15 体育入口、12/14 小丑珠宝列表，5×5 网格间隔 10 CSS 像素。
// 不保存整张截图或旧点击位置。卡片改版、缓存未加载或缩放时停下重新核对。
const signatures = {
  OP体育: [
    0x1795de, 0x6dbcea, 0x1795de, 0x30a0e1, 0x2d9fe1,
    0x158fdf, 0x158fdf, 0x2195e1, 0x158fdf, 0xddeffa,
    0xdeeefa, 0x9bcdf1, 0xffffff, 0x1289df, 0x168be0,
    0x469fe7, 0x0f84e0, 0x0f83e0, 0x0f84e0, 0xffffff,
    0xd9ebfa, 0xffffff, 0x0c7ee1, 0xb1d6f5, 0x0c7ee1,
  ],
  EB体育: [
    0x9c31ee, 0xf8f0fe, 0xb462f2, 0x9c31ee, 0x9c31ee,
    0x942fe9, 0x942ee9, 0xaf62ef, 0xf5ebfd, 0x942ee9,
    0xcca1f3, 0x8c2ae3, 0x8c2ae3, 0xeedffb, 0x8c2be3,
    0xbe8bed, 0x8526de, 0x8526de, 0xe8d6f9, 0x8526de,
    0x832cdb, 0xa96ee6, 0x7d23d9, 0x7d23d9, 0x8a39dd,
  ],
  小丑珠宝: [
    0x1d1bd9, 0x383a39, 0x3d0a15, 0x262626, 0x7d031d,
    0xdfc2b1, 0xf8f8cd, 0xffffff, 0xb08004, 0xa17608,
    0xc7ccca, 0x8d8d8c, 0xffffff, 0x8b8b8b, 0xb3b4b1,
    0xb4b7ba, 0xfefefd, 0xfffdfd, 0xffffff, 0xb7bab9,
    0xf00000, 0xfcfef8, 0xd2644a, 0xf9fafa, 0xfad107,
  ],
};

export async function visibleCard(page: Page, name: keyof typeof signatures | 'OP电竞'): Promise<Point | null> {
  if (name === 'OP电竞') {
    return visiblePatch(page, 'card-op-esports.png',
      [39, 358, 68, 106], 76);
  }
  const { data, width, height } = decode(await page.screenshot({ scale: 'css' }));
  if (width !== 393 || height !== 659) return null;
  const sample = signatures[name].map((pixel, i) => ({
    offset: ((Math.floor(i / 5) - 2) * width + i % 5 - 2) * 40,
    r: pixel >> 16, g: pixel >> 8 & 255, b: pixel & 255,
  }));
  let hit: Point | null = null;
  let best = Infinity;
  for (let y = 90; y < height - 85; y++) {
    for (let x = 20; x < width - 20; x++) {
      const base = (y * width + x) * 4;
      let error = 0;
      for (const { offset, r, g, b } of sample) {
        const at = base + offset;
        error += Math.abs(data[at] - r) + Math.abs(data[at + 1] - g) + Math.abs(data[at + 2] - b);
        if (error > 25 * 3 * 12) break;
      }
      if (error > 25 * 3 * 12) continue;
      if (hit && (Math.abs(hit.x - x) > 3 || Math.abs(hit.y - y) > 3)) return null;
      if (error < best) { hit = { x, y }; best = error; }
    }
  }
  return hit;
}
