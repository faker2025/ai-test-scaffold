// 保存后台登录态（手动输入验证码）。入口：python scripts/test-env.py save-admin-session
//
// 调用现有 loginAdmin（manualCaptcha）：自动填账号密码和动态码，图片验证码由测试人员在窗口里输入并点「登录」；
// 登录成功后写到 .playwright-mcp/storage/，按环境和后台账号分文件（含 Cookie：不入库、不发给 AI 读取），场景脚本直接复用。
// 只在 SAVE_SESSION=1 时运行，跑全部场景时自动跳过。
//
// SAVE_SESSION=ask（test-env.py admin-login）：没有窗口可操作时，把验证码图存到 .playwright-mcp/admin-login/，
// 由 AI 发给发起人看，发起人回复后用 test-env.py admin-code 填回。不识别图片，只限测试环境
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from '../_lib/browser';
import { adminSession, DEFAULT_ADMIN_STORAGE, loginAdmin, saveAdminSession } from '../_lib/admin-login';
import { lockRun } from '../_lib/run-lock';
import { env } from '../_lib/testenv';

test.use({ screenshot: 'off' }); // 失败截图会带上登录名和验证码

const dir = path.resolve('.playwright-mcp/admin-login');
const tell = (state: object) => {
  writeFileSync(path.join(dir, 'state.tmp'), JSON.stringify(state));
  renameSync(path.join(dir, 'state.tmp'), path.join(dir, 'state.json'));
};

test('保存后台登录态', async ({ page }) => {
  test.skip(process.env.SAVE_SESSION !== '1', '只通过 test-env.py save-admin-session 运行');
  test.setTimeout(6 * 60 * 1000);
  const r = await loginAdmin(page, { manualCaptcha: true });
  console.log(r.alreadyLoggedIn ? `[OK] 后台本来就是登录态，已沿用 ${DEFAULT_ADMIN_STORAGE}` : `[OK] 后台登录态已保存到 ${DEFAULT_ADMIN_STORAGE}`);
});

test('看图登录后台', async ({ browser }) => {
  test.skip(process.env.SAVE_SESSION !== 'ask', '只通过 test-env.py admin-login 运行');
  const waitMs = Number(process.env.ADMIN_CODE_WAIT_MS) || 10 * 60_000;
  test.setTimeout(3 * waitMs + 3 * 60_000);
  let n = 0;
  const askCaptcha = async (png: Buffer) => {
    n++;
    const image = path.join(dir, `captcha-${n}.png`), answer = path.join(dir, `answer-${n}.txt`);
    writeFileSync(image, png);
    tell({ status: 'ask', n, image });
    try {
      for (const end = Date.now() + waitMs; !existsSync(answer); await new Promise(r => setTimeout(r, 300))) {
        if (Date.now() > end) throw new Error(`${Math.ceil(waitMs / 60_000)} 分钟内没有收到验证码，登录已停止`);
      }
      return readFileSync(answer, 'utf8').trim();
    } finally {
      rmSync(image, { force: true });
      rmSync(answer, { force: true });
    }
  };
  let release: (() => void) | undefined;
  try {
    release = await lockRun([env('TESTENV_ACCOUNTS_ADMIN_USERNAME')]);
    const page = await (await browser.newContext(adminSession())).newPage();
    const { alreadyLoggedIn } = await loginAdmin(page, { askCaptcha });
    if (alreadyLoggedIn) await saveAdminSession(page);
    tell({ status: 'done', text: alreadyLoggedIn ? '后台登录状态有效，不用重新登录' : '后台登录成功，状态已保存' });
  } catch (e) {
    tell({ status: 'fail', text: (e as Error).message.split('\n')[0] });
    throw e;
  } finally {
    release?.();
  }
});
