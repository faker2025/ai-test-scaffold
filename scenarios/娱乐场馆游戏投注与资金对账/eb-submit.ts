import type { Locator } from '@playwright/test';

// 从 EB 当前「投注」文字向上找到唯一的 .bet-info。截图中的圆箭头不能单独证明需滑动。
function inspect(label: HTMLElement | SVGElement) {
  const shown = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible' &&
    +getComputedStyle(e).opacity > 0;
  const group = label.closest<HTMLElement>('.bet-info');
  if (!group || !shown(label) || label.textContent?.trim() !== '投注' ||
      [...document.querySelectorAll('.bet-info')].filter(shown).length !== 1) {
    throw Error('EB 体育投注区域不唯一或不可见，未提交');
  }
  const nodes = [group, ...group.querySelectorAll<HTMLElement>('*')].filter(shown);
  const markers = nodes.map(e => (e.getAttribute('class') || '') + ' ' + (e.getAttribute('aria-label') || '')).join(' ');
  if (/验证|校验|人机|拼图|captcha|geetest|verify|puzzle/i.test(group.innerText + markers) ||
      group.closest('[inert],[aria-disabled=true],[aria-hidden=true]') ||
      nodes.some(e => e.matches(':disabled,[disabled],[aria-disabled=true],[aria-busy=true],.disabled'))) {
    throw Error('EB 体育控件受限或不可操作，未提交');
  }
  const presses = nodes.filter(e => e.matches('button,[role=button]'));
  const tracks = nodes.filter(e => e.matches('[role=slider],[data-submit-mode=slide],.slide-to-bet,.slide-to-submit'));
  const grips = nodes.filter(e => e.matches('.slide-handle,.slider-handle,.slide-thumb,.slider-thumb,[data-slide-handle]'));
  if (tracks.length || grips.length) {
    const track = tracks[0], grip = grips[0];
    if (presses.length || tracks.length !== 1 || grips.length !== 1 || track === grip ||
        !track.contains(label) || !track.contains(grip) || grip.contains(label) ||
        (track.getAttribute('aria-orientation') ?? 'horizontal') !== 'horizontal' ||
        getComputedStyle(track).direction !== 'ltr' || getComputedStyle(grip).pointerEvents === 'none' ||
        (track.hasAttribute('aria-valuenow') && Number(track.getAttribute('aria-valuenow')) !==
          Number(track.getAttribute('aria-valuemin') ?? 0)) || navigator.maxTouchPoints < 1) {
      throw Error('EB 体育滑动轨道、手柄或起点不明确，未提交');
    }
    const box = grip.getBoundingClientRect();
    if (!grip.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))) {
      throw Error('EB 体育滑动手柄被遮挡或不在视口内，停止操作');
    }
    return { kind: 'slide' as const, label, track, target: grip };
  }
  if (/[>＞›»→❯➜]|滑动|拖动/.test(group.innerText) || /slide|swipe|drag|arrow|chevron/i.test(markers) ||
      nodes.some(e => e.matches('svg,img,canvas'))) {
    throw Error('EB 体育投注条疑似滑动控件，没有可核验的滑动语义，未提交');
  }
  const plain = presses.length === 1 && presses[0].contains(label);
  // 已录制点击的旧版有独立余额、已输入金额及专用数字键盘。新版不能凭一处「投注」文字回退到点击。
  const legacy = !presses.length && ['.nonebox4-first-right-window-nums', '.money-number', '.nonebox4-fourth-num-sun']
    .every(selector => [...document.querySelectorAll(selector)].some(shown));
  if (!plain && !legacy) throw Error('EB 体育无法确认投注控件操作方式，未提交');
  return { kind: 'click' as const, label, track: group, target: plain ? presses[0] : label };
}

// Playwright 的 boundingBox 使用主页面 CSS 坐标，包含嵌套场馆的 iframe 偏移。
type Box = { x: number; y: number; width: number; height: number };
function path(track: Box | null, grip: Box | null, viewport: { width: number; height: number } | null) {
  if (!track || !grip || !viewport || track.x < 0 || track.y < 0 ||
      track.x + track.width > viewport.width || track.y + track.height > viewport.height ||
      grip.width < 16 || grip.height < 16 || track.width < grip.width * 3 || track.width < track.height * 3 ||
      grip.height > track.height + 2 || grip.x < track.x - 1 || grip.x - track.x > grip.width / 3 ||
      Math.abs(grip.y + grip.height / 2 - track.y - track.height / 2) > grip.height / 4) {
    throw Error('EB 体育滑动控件不完整或手柄不在左端，未提交');
  }
  return { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2, end: track.x + track.width - grip.width / 2 };
}

export async function ebSubmission(button: Locator): Promise<{ kind: 'click' | 'slide'; execute: () => Promise<void> }> {
  if (await button.count() !== 1) throw Error('EB 体育投注入口不唯一，未提交');
  const page = button.page();
  // 展开数字键盘后，投注条可能落在 iframe 可视区域之外。先滚动，再检查手柄是否被遮挡。
  await button.scrollIntoViewIfNeeded({ timeout: 2000 });
  const saved = await button.evaluateHandle(inspect, undefined, { timeout: 2000 });
  const kind = await saved.evaluate(s => s.kind);
  const target = await saved.evaluateHandle(s => s.target);
  const track = await saved.evaluateHandle(s => s.track);
  const position = async () => path(await track.boundingBox(), await target.boundingBox(), page.viewportSize());
  await target.click({ trial: true, timeout: 3000 });
  const start = kind === 'slide' ? await position() : undefined;
  let used = false;
  return { kind, async execute() {
    if (used) throw Error('EB 体育本笔已尝试，禁止重复提交');
    used = true;
    // 不允许重绘后的另一控件继承同一次提交授权。任何失败都不再尝试另一种手势。
    const now = await button.evaluateHandle(inspect, undefined, { timeout: 2000 });
    const same = await saved.evaluate((a, b) => a.kind === b.kind && a.label === b.label &&
      a.target === b.target && a.track === b.track, now);
    if (!same) throw Error('EB 体育提交控件已变化，停止操作');
    if (!start) return target.click({ timeout: 3000 });
    await target.click({ trial: true, timeout: 1500 });
    const session = await page.context().newCDPSession(page);
    try {
      const { x, y, end } = await position();
      if (x !== start.x || y !== start.y || end !== start.end) throw Error('EB 体育滑动位置已变化，停止操作');
      const touch = (x: number) => [{ x, y, id: 1 }];
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touch(x) });
      for (let i = 1; i <= 12; i++) {
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touch(x + (end - x) * i / 12) });
      }
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } catch (error) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }).catch(() => {});
      throw error;
    } finally {
      await session.detach().catch(() => {});
    }
  } };
}
