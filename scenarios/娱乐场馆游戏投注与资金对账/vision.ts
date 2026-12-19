// 仅用于 PP 电子的游戏画布，其他控件都有页面元素。找不到、画面缩放或出现多处匹配时不提供点击位置。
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
