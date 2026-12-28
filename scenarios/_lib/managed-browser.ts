import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Browser, Page } from '@playwright/test';

const run = promisify(execFile);
const disconnected = '浏览器连接已断开';
const closed = '页面已关闭';
const crashed = '页面已崩溃';
const lost = '受管浏览器活动登记失败';

// 只保留固定类别。原始异常可能包含 CDP 地址、页面内容或账号。
class BrowserInterrupted extends Error {}

export function connectionProblem(error: unknown): string | undefined {
  if (error instanceof BrowserInterrupted) return error.message;
  const message = (error instanceof Error ? error.message : String(error)).split('\n', 1)[0];
  if (/browser has disconnected|browser (?:has been |is )?disconnected|connection closed|websocket (?:error|closed)|browser closed unexpectedly/i.test(message)) return disconnected;
  if (/target page, context or browser has been closed|target closed|browser has been closed|context (?:was |has been )?closed/i.test(message)) return '页面或浏览器已关闭';
  if (/page (?:was |has )?crashed|target crashed/i.test(message)) return crashed;
  if (/page (?:was |has been |is )?closed/i.test(message)) return closed;
  if (/connectOverCDP/i.test(message)) return '受管浏览器连接失败';
}

// 只有显式直连才用 touch。run 的生命周期由宿主跟踪，普通本机 Chrome 不调用宿主。
async function touchHost(raw: string) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    !/^(?:TESTENV_|SCENARIO_|AI_TEST_|ADMIN_|CAIO_TEST_|QA_VENUE_)/i.test(k)));
  const { stdout } = await run('caio-test-resources', ['touch', raw], {
    env, timeout: 5000, maxBuffer: 64 * 1024, windowsHide: true,
  });
  return stdout;
}

export async function registerActivity(raw: string, touch = touchHost): Promise<void> {
  const ref = JSON.parse(raw);
  if (!ref?.actor?.teamId || !ref.actor.userId || !ref.id || !ref.generation) throw new Error(lost);
  const started = Date.now();
  const receipt = JSON.parse(await touch(raw));
  if (receipt.id !== ref.id || receipt.generation !== ref.generation ||
      !Number.isSafeInteger(receipt.lastUsedAt) || receipt.lastUsedAt < started - 5000 ||
      receipt.lastUsedAt > Date.now() + 5000) throw new Error(lost);
}

/** 在相邻页面动作和 AI 等待处检查。没有定时续期，只有成功的页面动作会触发登记。 */
export function watchBrowser(browser: Browser, page: Page, touch = registerActivity) {
  const direct = process.env.QA_VENUE_DIRECT_REF;
  let failure: string | undefined;
  let last = -Infinity;
  let pending: Promise<void> | undefined;
  const onDisconnect = () => { failure = disconnected; };
  const onClose = () => { failure ??= closed; };
  const onCrash = () => { failure ??= crashed; };
  browser.on('disconnected', onDisconnect);
  page.on('close', onClose);
  page.on('crash', onCrash);

  function check() {
    if (!browser.isConnected()) onDisconnect();
    if (page.isClosed()) onClose();
    if (failure) throw new BrowserInterrupted(failure);
  }
  async function activity() {
    check();
    if (!direct) return;
    if (!pending && performance.now() - last >= 30_000) {
      pending = touch(direct).then(() => { last = performance.now(); })
        .catch(() => { failure ??= lost; })
        .finally(() => { pending = undefined; });
    }
    await pending;
    check();
  }
  function dispose() {
    browser.off('disconnected', onDisconnect);
    page.off('close', onClose);
    page.off('crash', onCrash);
  }
  return { check, activity, dispose };
}
