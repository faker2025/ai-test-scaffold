// 保存后台登录态（手动输入验证码）。入口：python scripts/test-env.py save-admin-session
//
// 调用现有 loginAdmin（manualCaptcha）：自动填账号密码和动态码，图片验证码由测试人员在窗口里输入并点「登录」；
// 登录成功后写到 .playwright-mcp/storage/，按环境和后台账号分文件（含 Cookie：不入库、不发给 AI 读取），场景脚本直接复用。
// 只在 SAVE_SESSION=1 时运行，跑全部场景时自动跳过。
//
// SAVE_SESSION=check：只确认保存的登录态还能用，不登录（test-env.py save-admin-cookie、check-admin-session）
import { test } from '../_lib/browser';
import { checkAdminSession, DEFAULT_ADMIN_STORAGE, loginAdmin } from '../_lib/admin-login';

test.use({ screenshot: 'off' }); // 失败截图会带上登录名

test('保存后台登录态', async ({ page }) => {
  test.skip(process.env.SAVE_SESSION !== '1', '只通过 test-env.py save-admin-session 运行');
  test.setTimeout(6 * 60 * 1000);
  const r = await loginAdmin(page, { manualCaptcha: true });
  console.log(r.alreadyLoggedIn ? `[OK] 后台本来就是登录态，已沿用 ${DEFAULT_ADMIN_STORAGE}` : `[OK] 后台登录态已保存到 ${DEFAULT_ADMIN_STORAGE}`);
});

test('检查后台登录态', async ({ headless }) => {
  test.skip(process.env.SAVE_SESSION !== 'check', '只通过 test-env.py 运行');
  await checkAdminSession(headless);
});
