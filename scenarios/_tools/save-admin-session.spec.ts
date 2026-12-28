// 保存后台登录态。入口：python scripts/test-env.py save-admin-session
//
// 默认调用 loginAdmin 自动填账号密码、动态码和本地 OCR 图片验证码；加 --manual 才由人在窗口里输入验证码；
// 登录成功后写到 .playwright-mcp/storage/，按环境和后台账号分文件（含 Cookie：不入库、不发给 AI 读取），场景脚本直接复用。
// 只在 SAVE_SESSION=1 时运行，跑全部场景时自动跳过。
//
// SAVE_SESSION=check：确认后台登录态，失效时自动登录并保存（test-env.py check-admin-session）
// SAVE_SESSION=check-cookie 且 SAVE_ADMIN_COOKIE_VERIFY=1：只检查，不自动登录（save-admin-cookie 校验 Cookie 时用）
// 仅有 check-cookie、没有 SAVE_ADMIN_COOKIE_VERIFY 时仍走登录预检，避免 /qa 误入只校验模式
import { test } from '../_lib/browser';
import { checkAdminSession, DEFAULT_ADMIN_STORAGE, loginAdmin, verifyAdminSession } from '../_lib/admin-login';

test.use({ screenshot: 'off' }); // 失败截图会带上登录名

test('保存后台登录态', async ({ page }) => {
  test.skip(process.env.SAVE_SESSION !== '1', '只通过 test-env.py save-admin-session 运行');
  test.setTimeout(6 * 60 * 1000);
  const manual = process.env.SAVE_SESSION_MANUAL === '1';
  const r = await loginAdmin(page, manual ? { manualCaptcha: true } : { manualFallback: false });
  console.log(r.alreadyLoggedIn
    ? `[OK] 后台本来就是登录态，已沿用 ${DEFAULT_ADMIN_STORAGE}`
    : `[OK] 后台登录态已保存到 ${DEFAULT_ADMIN_STORAGE}${manual ? '' : '（自动识别）'}`);
});

test('检查后台登录态', async ({ headless }) => {
  const mode = process.env.SAVE_SESSION;
  test.skip(mode !== 'check' && mode !== 'check-cookie', '只通过 test-env.py 运行');
  if (mode === 'check-cookie' && process.env.SAVE_ADMIN_COOKIE_VERIFY === '1') await verifyAdminSession(headless);
  else await checkAdminSession(headless);
});
