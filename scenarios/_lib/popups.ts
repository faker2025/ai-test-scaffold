// 遮挡弹窗兜底（三层）。场景脚本共用，避免不定时弹窗把整条链路卡死。
//
//   第 1 层 已知弹窗登记表：installPopupGuard() 用 page.addLocatorHandler 注册，
//          Playwright 每次点击 / 填写前若发现它们可见，先按登记的方式关掉。
//   第 2 层 未登记弹窗：dismissPopups()（页面入口处调用）和 recoverFromPopup()（某步失败后调用）
//          找出盖在页面上的浮层，只点「否定类」按钮（关闭 / 跳过 / 取消 / 我知道了…），
//          并把弹窗文字记入日志，便于之后登记到第 1 层。
//   第 3 层 关不掉：describeBlocker() 给出挡路的弹窗文字，拼进失败信息，快速失败而不是空等超时。
//
// 安全约束：永远不点 确定 / 确认 / 前往 / 同意 / 提交 / 立即充值 这类肯定按钮；
// 含输入框的浮层（表单、密码框）一律不动；浮层里有「完成」（选择器）也不动。
// 第 2 层不在每步操作前自动运行：脚本自己打开的弹层（注意事项、选择器、绑定弹层）会被误关。

import { test, type Locator, type Page } from '@playwright/test';
import { production } from './testenv';

export interface KnownPopup {
  /** 日志里的名字 */
  name: string;
  /** 弹窗里一定出现的文字（精确匹配） */
  marker: string;
  /** 关闭它要点的文字（精确匹配，可见的最后一个） */
  close: string;
  /** 实跑出处 */
  source: string;
}

/** 已登记弹窗。新发现的弹窗按「未登记弹窗」日志补到这里。 */
export const KNOWN_POPUPS: KnownPopup[] = [
  { name: '重要提醒', marker: '重要提醒', close: '我知道了', source: '首页「OP7下载地址」公告，每次进首页出现（2026-12-11 截图：底部「我知道了」，右上 × 无文字）' },
  { name: '平台公告', marker: '平台公告', close: '我知道了', source: 'UAT 首页轮播公告，注册到完善个人资料 2026-12-12：盖住「注册」，第 2 层没识别到' },
  { name: '开启微软令牌', marker: '开启微软令牌', close: '下次再说', source: '注册到完善个人资料 2026-12-11：盖住支付密码页「确定」' },
  { name: '新手指引', marker: '新手指引', close: '跳过', source: '注册到完善个人资料 2026-12-09' },
  { name: '资金与资金管理引导', marker: '资金与资金管理', close: '跳过', source: '注册到完善个人资料 2026-12-12 UAT：同下一条，UAT 文案不同' },
  { name: '资产与资金管理引导', marker: '资产与资金管理', close: '跳过', source: '存取款 2026-12-11 预演：我的页新手引导，第 2 层首次捕获后登记' },
];

/** 否定类按钮文字（只点这些） */
const NEGATIVE = ['关闭', '跳过', '下次再说', '我知道了', '知道了', '稍后', '稍后再说', '以后再说', '暂不', '暂不需要', '取消', '不再提示', '×', '✕', '╳'];
/** 浮层里出现这些按钮说明是脚本主动打开的弹层，不动 */
const EXPECTED_INSIDE = ['完成'];

export interface PopupEvent {
  layer: 1 | 2;
  name: string;
  action: string;
}

const logs = new WeakMap<Page, PopupEvent[]>();

/** 本页处理过的弹窗（第 1 层和第 2 层），供脚本写进测试注释 */
export function popupLog(page: Page): PopupEvent[] {
  if (!logs.has(page)) logs.set(page, []);
  return logs.get(page)!;
}

/** 弹窗文字脱敏：长数字串（卡号、订单号、手机号）只留后 4 位，截断到 60 字 */
function scrub(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/\d{7,}/g, (m) => `…${m.slice(-4)}`)
    .trim()
    .slice(0, 60);
}

// 2026-12-14 UAT：首次进入首页时，“登录已过期”与“重要提醒”会互相遮挡。
// 仅在打开登录/注册入口的短时间内允许关闭一次。提交后仍可能停在首页，不能单凭 URL 判断。
interface HomeEntry {
  origin: string;
  handled: boolean;
  error?: unknown;
}
const homeEntries = new WeakMap<Page, HomeEntry>();
const expiredTitle = (page: Page) => page.getByText('登录已过期', { exact: true }).filter({ visible: true }).first();

/** 生产的 h5_url 可以填会自动跳转的入口。等跳到有登录、注册按钮的首页就停在那里，本进程后面都用实际域名。
 *  不再打开 /zh/：2026-12-26 生产实测直接打开入口的 /zh/ 不跳转，按钮是英文 Login / Register */
async function followEntry(page: Page, home: string, timeout: number): Promise<void> {
  const from = new URL(home);
  await page.goto(from.origin).catch((e) => {
    if (!/interrupted by another navigation|ERR_ABORTED/.test(String(e))) throw e; // 跳得快时会打断本次打开
  });
  // 用 DOM 轮询：locator.waitFor 会触发过期提示的处理器，并一直等弹窗自己消失
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>('button, [role="button"]')]
    .some((b) => /^(登录|注册)$/.test(b.innerText.trim()) && b.getClientRects().length > 0), undefined, { timeout }).catch(() => {
    throw new Error(`生产入口停在 ${new URL(page.url()).host}，${timeout / 1000} 秒内没看到「登录」「注册」按钮，请核对 h5_url`);
  });
  const to = new URL(page.url());
  if (to.protocol !== 'https:') throw new Error(`生产入口跳到了不是 https 的地址 ${to.host}，已停止`);
  if (to.origin !== from.origin) {
    process.env.TESTENV_H5_URL = to.origin;
    console.log(`[入口] ${from.host} 跳转到 ${to.host}`);
    test.info().annotations.push({ type: '生产实际域名', description: to.host });
  }
}

export async function openHomeAuth(page: Page, home: string, entry: '登录' | '注册', entryTimeout = 60_000): Promise<void> {
  if (production()) await followEntry(page, home, entryTimeout);
  else await page.goto(home);
  const state: HomeEntry = { origin: new URL(production() ? page.url() : home).origin, handled: false };
  homeEntries.set(page, state);
  try {
    // UAT 先渲染入口，过期提示与公告可能在填写密码时才到。先等首页提示加载；
    // DOM 轮询不触发 locator handler，避免等待已经被自动关闭的文案。
    await page.waitForFunction(() => /重要提醒|登录已过期/.test(document.body?.innerText ?? ''),
      undefined, { timeout: 15_000 }).catch((error) => {
      if (error.name !== 'TimeoutError') throw error;
    });
    const button = page.getByRole('button', { name: entry, exact: true }).first();
    await button.waitFor({ state: 'visible' });
    await dismissPopups(page);
    if (state.error) throw state.error;
    await button.click();
  } catch (error) {
    throw state.error ?? error;
  } finally {
    homeEntries.delete(page);
  }
}

async function closeExpiredOnEntry(page: Page, origin: string): Promise<void> {
  const url = new URL(page.url());
  if (url.origin !== origin || !/^\/(zh\/?)?$/.test(url.pathname)) {
    throw new Error('会话失效：登录已过期，保留弹窗并停止当前操作');
  }

  // 两层都有“关闭”按钮，按标题限定弹窗。只操作唯一匹配的按钮，不强制穿透遮罩。
  // UAT 的弹窗同时包含多层容器。取包含标题和对应按钮的最内层，排除页面根容器。
  const dialogs = page.locator('div, section, [role="dialog"], [aria-modal="true"]').filter({
    visible: true, hasNot: page.getByRole('button', { name: /^(登录|注册)$/ }),
  });
  const expired = dialogs.filter({ has: expiredTitle(page) })
    .filter({ has: page.getByRole('button', { name: '关闭', exact: true }) }).last();
  const notice = dialogs.filter({ has: page.getByText('重要提醒', { exact: true }) })
    .filter({ has: page.getByRole('button', { name: '我知道了', exact: true }) }).last();
  const close = expired.getByRole('button', { name: '关闭', exact: true });
  const assertSafe = async (box: Locator) => {
    if (await box.count() !== 1) throw new Error('无法唯一识别首页提示弹窗');
    if (await box.locator('input:visible, textarea:visible, select:visible').count() ||
        await box.getByText('完成', { exact: true }).isVisible()) {
      throw new Error('首页提示含输入框或选择器，停止操作');
    }
  };

  const dismissNotice = async () => {
    await assertSafe(notice);
    await notice.getByRole('button', { name: '我知道了', exact: true }).click({ timeout: 2_500 });
    await notice.waitFor({ state: 'hidden', timeout: 3_500 });
    popupLog(page).push({ layer: 1, name: '重要提醒', action: '点「我知道了」' });
  };

  await assertSafe(expired);
  try {
    await close.click({ timeout: 2_300 });
  } catch (error) {
    if (!(await notice.isVisible())) throw error;
    await dismissNotice();
    if (await expiredTitle(page).isVisible()) {
      await assertSafe(expired);
      await close.click({ timeout: 2_500 });
    }
  }
  await expiredTitle(page).waitFor({ state: 'hidden', timeout: 3_500 });
  popupLog(page).push({ layer: 1, name: '登录已过期', action: '首页关闭会话过期提示' });
  test.info().annotations.push({ type: '首页已关闭会话过期提示', description: '登录或注册入口前的遮罩' });
  if (await notice.isVisible()) await dismissNotice();
}

/** 第 1 层：注册已知弹窗处理器。每个页面调用一次。 */
export async function installPopupGuard(page: Page, extra: KnownPopup[] = []): Promise<void> {
  // 优先于普通公告，防止“重要提醒”处理器在下层反复尝试点击。
  await page.addLocatorHandler(expiredTitle(page), async () => {
    const state = homeEntries.get(page);
    if (!state || state.handled) return; // 保留过期提示，Playwright 会等待其消失，不继续点击
    state.handled = true;
    try {
      await closeExpiredOnEntry(page, state.origin);
    } catch (error) {
      // 回调直接抛错会关闭测试页面。保留现场，由入口步骤报告原因。
      state.error = error;
    }
  });
  for (const p of [...KNOWN_POPUPS, ...extra]) {
    // noWaitAfter：关不掉时不卡住等它消失（2026-12-11：关闭文字登记错，每步都在等，整条链路超时），
    // 交给后续步骤失败后的第 2 / 3 层处理
    const marker = page.getByText(p.marker, { exact: true }).first();
    let disabled = false;
    await page.addLocatorHandler(
      marker,
      async () => {
        if (disabled) return;
        const ok = await page
          .getByText(p.close, { exact: true })
          .filter({ visible: true })
          .last()
          .click({ timeout: 3_000 })
          .then(() => true)
          .catch(() => false);
        await page.getByText(p.marker, { exact: true }).first().waitFor({ state: 'hidden', timeout: 3_000 }).catch(() => {});
        popupLog(page).push({ layer: 1, name: p.name, action: ok ? `点「${p.close}」` : `没找到「${p.close}」，本页停用这条登记，请核对登记表` });
        // 找不到登记的关闭按钮：本页停用这条，否则每次操作前都会重复触发、拖到超时
        // （在处理器内部注销处理器会卡死，所以只置标记：之后再触发直接返回）
        if (!ok) disabled = true;
      },
      { noWaitAfter: true },
    );
  }
}

interface Overlay {
  idx: number;
  text: string;
  hasInput: boolean;
  expected: boolean;
  closeIdx: number | null;
  closeLabel: string;
}

/**
 * 找盖在页面上的浮层：position:fixed 的可见元素，高度 ≥ 视口 15%（排除顶栏、底部导航、toast），
 * 有文字。给浮层和它里面第一个否定按钮打上 data-pw-ov / data-pw-ovclose 标记，供 Playwright 点击。
 */
async function findOverlays(page: Page): Promise<Overlay[]> {
  return page
    .evaluate(
      ({ negative, expectedInside }) => {
        document.querySelectorAll('[data-pw-ov],[data-pw-ovclose]').forEach((e) => {
          e.removeAttribute('data-pw-ov');
          e.removeAttribute('data-pw-ovclose');
        });
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const visible = (e: Element) => {
          const r = e.getBoundingClientRect();
          const s = getComputedStyle(e);
          return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
        };
        const fixed = Array.from(document.body.querySelectorAll('*')).filter((e) => {
          if (getComputedStyle(e).position !== 'fixed' || !visible(e)) return false;
          const r = e.getBoundingClientRect();
          return r.height >= vh * 0.15 && r.width >= vw * 0.5 && ((e as HTMLElement).innerText ?? '').trim().length > 0;
        });
        const alpha = (e: Element) => {
          const m = getComputedStyle(e).backgroundColor.match(/rgba?\(([^)]+)\)/);
          if (!m) return 0;
          const parts = m[1].split(',').map((x) => Number(x.trim()));
          return parts.length === 4 ? parts[3] : 1;
        };
        const full = (e: Element) => {
          const r = e.getBoundingClientRect();
          return r.width >= vw * 0.9 && r.height >= vh * 0.9;
        };
        // 弹窗的标志：半透明遮罩（铺满视口、背景透明度 0.05～0.95）或 role=dialog / aria-modal。
        // 没有这些标志的全屏 fixed 面板是页面本身（如「添加银行卡」），它右上角的 × 不能点
        const allFixed = Array.from(document.body.querySelectorAll('*')).filter((e) => getComputedStyle(e).position === 'fixed' && visible(e));
        const hasBackdrop = allFixed.some((e) => full(e) && alpha(e) > 0.05 && alpha(e) < 0.95);
        const isDialog = (e: Element) => e.matches('[role="dialog"],[aria-modal="true"]') || !!e.querySelector('[role="dialog"],[aria-modal="true"]');
        // 只保留最外层（内层 fixed 元素归到外层）
        const roots = fixed
          .filter((e) => !fixed.some((o) => o !== e && o.contains(e)))
          .filter((e) => (hasBackdrop || isDialog(e)) && !(full(e) && alpha(e) >= 0.95));
        return roots.map((root, idx) => {
          root.setAttribute('data-pw-ov', String(idx));
          const text = (root as HTMLElement).innerText ?? '';
          const hasInput = Array.from(root.querySelectorAll('input, textarea, select')).some(
            (i) => visible(i) && (i as HTMLInputElement).type !== 'checkbox' && (i as HTMLInputElement).type !== 'hidden',
          );
          const leafTexts = Array.from(root.querySelectorAll('*'))
            .filter((e) => visible(e) && e.children.length === 0)
            .map((e) => (e.textContent ?? '').trim());
          const expected = leafTexts.some((t) => expectedInside.includes(t));
          let closeIdx: number | null = null;
          let closeLabel = '';
          const cands = Array.from(root.querySelectorAll('*')).filter((e) => visible(e));
          for (const [i, e] of cands.entries()) {
            const t = (e.textContent ?? '').trim();
            const aria = e.getAttribute('aria-label') ?? '';
            const cls = typeof e.className === 'string' ? e.className : '';
            const r = e.getBoundingClientRect();
            const iconClose = !t && /close|guanbi/i.test(`${cls} ${aria}`) && r.width <= 80 && r.height <= 80;
            if ((e.children.length === 0 && negative.includes(t)) || /^(关闭|close)$/i.test(aria) || iconClose) {
              e.setAttribute('data-pw-ovclose', `${idx}-${i}`);
              closeIdx = i;
              closeLabel = t || aria || '关闭图标';
              break;
            }
          }
          return { idx, text, hasInput, expected, closeIdx, closeLabel };
        });
      },
      { negative: NEGATIVE, expectedInside: EXPECTED_INSIDE },
    )
    .catch(() => [] as Overlay[]);
}

/**
 * 第 2 层：关掉未登记的遮挡弹窗（只点否定按钮，不碰含输入框或「完成」的浮层）。
 * 返回关掉的弹窗文字列表。页面入口处调用；也被 recoverFromPopup 使用。
 */
export async function dismissUnknownPopups(page: Page): Promise<string[]> {
  const closed: string[] = [];
  for (let round = 0; round < 3; round++) {
    // 过期提示由专用处理器判断。不能将其作为普通遮挡清掉并触发整段重试。
    if (await expiredTitle(page).isVisible()) return [];
    const ovs = (await findOverlays(page)).filter((o) => !o.hasInput && !o.expected && o.closeIdx !== null);
    if (!ovs.length) break;
    for (const o of ovs) {
      const btn = page.locator(`[data-pw-ovclose="${o.idx}-${o.closeIdx}"]`);
      const ok = await btn
        .click({ timeout: 3_000 })
        .then(() => true)
        .catch(() => false);
      if (!ok) continue;
      const name = scrub(o.text);
      closed.push(name);
      popupLog(page).push({ layer: 2, name: `未登记弹窗「${name}」`, action: `点「${o.closeLabel}」` });
      console.log(`[弹窗] 未登记弹窗「${name}」→ 点「${o.closeLabel}」（请登记到 scenarios/_lib/popups.ts）`);
    }
    await page.waitForTimeout(400);
  }
  return closed;
}

/** 页面入口处的清扫：已登记弹窗 + 未登记弹窗 */
export async function dismissPopups(page: Page): Promise<void> {
  if (await expiredTitle(page).isVisible()) {
    if (!homeEntries.has(page)) throw new Error('会话失效：登录已过期，保留弹窗并停止当前操作');
    return; // 下一次操作先触发专用处理器
  }
  for (const p of KNOWN_POPUPS) {
    const m = page.getByText(p.marker, { exact: true }).first();
    if (await m.isVisible().catch(() => false)) {
      await page.getByText(p.close, { exact: true }).filter({ visible: true }).last().click({ timeout: 3_000 }).catch(() => {});
      popupLog(page).push({ layer: 1, name: p.name, action: `点「${p.close}」` });
    }
  }
  await dismissUnknownPopups(page);
}

/**
 * 某步失败后调用：有可关的遮挡弹窗就关掉并返回 true（调用方可决定是否重试那一步）。
 * 只在「重试不会重复提交」的地方重试；涉及资金的步骤不要重试。
 */
export async function recoverFromPopup(page: Page): Promise<boolean> {
  return (await dismissUnknownPopups(page)).length > 0;
}

/**
 * 第 3 层：描述挡路的东西，拼进失败信息。来源：Playwright 报错里的「intercepts pointer events」元素，
 * 以及当前页面上关不掉的浮层文字。没有发现时返回空串。
 */
export async function describeBlocker(page: Page, err?: unknown): Promise<string> {
  const parts: string[] = [];
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const m = msg.match(/<([a-z0-9-]+)[^>]*?(?:class="([^"]*)")?[^>]*>[^\n]*?intercepts pointer events/i);
  if (m) parts.push(`点击被 <${m[1]}${m[2] ? ` class="${m[2].slice(0, 40)}"` : ''}> 挡住`);
  const ovs = (await findOverlays(page)).filter((o) => o.text.trim());
  for (const o of ovs.slice(0, 2)) {
    const why = o.hasInput ? '含输入框，未自动关闭' : o.expected ? '脚本打开的弹层' : o.closeIdx === null ? '找不到关闭按钮' : '可关闭';
    parts.push(`浮层「${scrub(o.text)}」（${why}）`);
  }
  return parts.length ? `疑似被弹窗挡住：${parts.join('；')}` : '';
}
