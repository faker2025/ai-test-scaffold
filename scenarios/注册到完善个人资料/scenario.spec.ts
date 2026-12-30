// 场景回归脚本：注册到完善个人资料（由 scenarios/注册到完善个人资料/scenario.md 生成，修改场景后同步更新本文件）
//
// 运行（每次会在测试环境注册一个新账号并绑定测试数据，只在测试环境运行）：
//   python scripts/test-env.py run npx playwright test --config scenarios/playwright.config.ts "scenarios/注册到完善个人资料" --project=h5
// 后台验证码由 loginAdmin 处理，UAT、SIT 优先 OCR。
//
// 给已保存的会员补绑资料（不注册）：设置 SCENARIO_ACCOUNT=<用户名>，已绑定的自动跳过；只补某几段时再加 SCENARIO_ONLY=S9,S5
// 只注册：SCENARIO_ONLY=S1；只登录已保存的会员：SCENARIO_ACCOUNT=<用户名> SCENARIO_ONLY=LOGIN。这两种都不用后台账号
//
// 只读 TESTENV_* 变量；2FA 密钥、邮件 / 短信验证码不打印、不截图。注册成功后和提交绑定前把新账号存进本人的账号文件（仓库外或不入库）。
// 后台只查询，不点「编辑」「删除」「冻结」。
import { expect, type Browser, type Frame, type Locator, type Page, type TestInfo } from '@playwright/test';
import { watchBackend } from '../_lib/backend';
import { test } from '../_lib/browser';
import { boundStates, clickAdd, nameBound, pickCode } from '../_lib/binding';
import { fillAccountPage, fillIdentityPage, handleRegisterCaptcha, IDENTITY } from '../_lib/register-form';
import { envLabel, failLevel, reportMeta, reportRow } from '../_lib/final-report';
import { countMismatch } from '../_lib/security-count';
import { planResume, resumeFrom, saveAccount } from '../_lib/registered-account';
import { loginMember } from '../娱乐场馆游戏投注与资金对账/wallet';
import { checkpointShot, env, fakeTronAddress, production, totpFromSecret, uniqueSuffix } from '../_lib/testenv';
import { clearToasts, installToastRecorder, readToasts } from '../_lib/toasts';
import { adminSession, checkAdminSession, loginAdmin } from '../_lib/admin-login';
import { lockRun } from '../_lib/run-lock';
import { describeBlocker, dismissPopups, installPopupGuard, openHomeAuth, popupLog, recoverFromPopup } from '../_lib/popups';

const REAL_NAME = IDENTITY.name;
const BANK_BRANCH = '朝阳支行';

const base = () => env('TESTENV_H5_URL').replace(/\/?$/, '/');

// ---------- 参数 ----------
function makeParams(existing?: string) {
  const suffix = uniqueSuffix(); // 小写字母 + 数字，10 位
  // UAT 的用户名必须以 uat 开头（测试人员 2026-12-12 说明）
  const username = existing ?? `${process.env.TESTENV_NAME === 'uat' ? 'uat' : 'auto'}${suffix}`.slice(0, 16);
  const email = `${username.toLowerCase()}@example.com`;
  const digits = String(Date.now()).slice(-11);
  return {
    username,
    email,
    alipayAccount: email,
    bankCardNo: `6222${digits}`, // 15 位，每次不同（同一卡号不可重复绑定）
    vcAddress: fakeTronAddress(), // UAT 会校验格式（2026-12-19 实跑提示「请输入正确的虚拟币地址」）
    dcAddress: `rhf${suffix}`,
  };
}

// ---------- 页面公共 ----------
/** 瞬时提示：出现返回 true；没捕获到返回 false（按场景规则记「不稳定」，不判失败） */
async function sawToast(page: Page, text: string, timeoutMs = 8_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = await page
      .evaluate((t) => ((window as unknown as { __toasts?: string[] }).__toasts ?? []).some((x) => x.includes(t)), text)
      .catch(() => false);
    if (hit || (await page.getByText(text, { exact: true }).first().isVisible().catch(() => false))) return true;
    await page.waitForTimeout(200);
  }
  return false;
}

const visibleLast = (page: Page, role: 'button' | 'textbox', name: string) =>
  page.getByRole(role, { name, exact: true }).filter({ visible: true }).last();

/**
 * 点提交并等请求结束：表单元素 gone 消失返回 true；按钮恢复可点（被拒绝）返回 false；按钮转圈期间最多等 60 秒
 * （2026-12-12 实跑：接口 20 秒以上才返回，固定等几秒会在提交中途往下走）。
 */
async function submitAndWait(page: Page, button: string, gone: Locator): Promise<boolean> {
  const btn = visibleLast(page, 'button', button);
  const hidden = (timeout: number) => gone.waitFor({ state: 'hidden', timeout }).then(() => true).catch(() => false);
  await btn.click();
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await hidden(1_000)) return true;
    const idle = await btn.click({ trial: true, timeout: 500 }).then(() => true).catch(() => false);
    if (idle) return hidden(3_000); // 请求刚结束、页面还没切走时按钮也可点，再等 3 秒
  }
  throw new Error(`点「${button}」后 60 秒接口仍未返回（按钮一直在加载）`);
}

/** 选择器取默认项：点占位文字，再点弹出的「完成」 */
async function pickDefault(page: Page, placeholder: string): Promise<void> {
  // 表单底部也有「完成」提交按钮（未填完时禁用）。先给已有的「完成」打标记，打开选择器后只点新出现的那个
  // （2026-12-11 实跑：点成了禁用的提交按钮，三个下拉都没选上）
  // 选项列表异步加载：列表还没回来就点「完成」，选择器会关掉但什么也没选（2026-12-11 发版后实跑）。
  // 选不上就重开，等待时间逐次加长，最多 3 次
  const done = page.getByText('完成', { exact: true });
  const holder = page.getByText(placeholder, { exact: true });
  for (let attempt = 1; ; attempt++) {
    // 占位文字不在 = 已有选中值（页面默认选好，或上次选上了但更新慢），不再去点它（2026-12-12 实跑：S6 因此超时）
    if (!(await holder.first().waitFor({ timeout: attempt === 1 ? 10_000 : 1_000 }).then(() => true).catch(() => false))) return;
    // 只在首次打开前标记：选择器关闭后 DOM 可能保留，重开时再标记会把它自己的「完成」也当成旧的（2026-12-12 实跑：S5）
    if (attempt === 1) await done.evaluateAll((els) => els.forEach((e) => e.setAttribute('data-pw-old-done', '1')));
    await holder.first().click();
    const fresh = done.and(page.locator(':not([data-pw-old-done])')).filter({ visible: true }).first();
    await fresh.waitFor({ timeout: 10_000 });
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
    await page.waitForTimeout(400 + attempt * 600); // 选项加载 + 滚动动画
    await fresh.click();
    if (await holder.first().waitFor({ state: 'hidden', timeout: 3_000 }).then(() => true).catch(() => false)) return;
    if (attempt >= 3) throw new Error(`选择器「${placeholder}」试了 3 次都没选上`);
    await fresh.waitFor({ state: 'hidden', timeout: 3_000 }).catch(() => {});
  }
}

/** 从安全中心进入账户管理的某个标签页（「虚拟币(0/5)」这类入口），每段独立进入，不依赖上一段停在哪 */
async function gotoAccountTab(page: Page, name: '银行卡' | '虚拟币' | '数字货币' | '支付宝'): Promise<void> {
  await gotoSecurityCenter(page);
  await page.getByText(new RegExp(`^${name}\\(\\d/5\\)$`)).first().click();
  const tab = page.getByRole('tab', { name, exact: true });
  await tab.waitFor({ timeout: 15_000 });
  await tab.click();
}

/**
 * 填密码类字段后让输入框失焦：本机安全软件（卡巴斯基）会在获得焦点的密码框旁注入「密码强度」浮层，
 * 盖住下方按钮（2026-12-11 实跑挡住了「注册」）。失焦后浮层收起。
 */
async function fillSecret(locator: import('@playwright/test').Locator, value: string): Promise<void> {
  await locator.fill(value);
  await locator.evaluate((el) => (el as HTMLElement).blur()).catch(() => {});
  await locator.page().waitForTimeout(200);
}

/**
 * 读 2FA 绑定页的 26 位密钥：页面文字、输入框值、复制按钮 / 二维码链接属性里找，允许空格或短横线分组，最多等 10 秒。
 * 读不到时只返回各候选串的长度信息（不含内容），用于诊断。
 */
async function readTotpSecret(page: Page): Promise<{ secret: string | null; diag: string }> {
  const collect = () =>
    page.evaluate(() => {
      const out: string[] = [document.body.innerText];
      document.querySelectorAll('input, textarea').forEach((e) => out.push((e as HTMLInputElement).value ?? ''));
      document.querySelectorAll('*').forEach((e) => {
        for (const a of Array.from(e.attributes)) if (/otpauth|clipboard|secret|copy/i.test(`${a.name} ${a.value}`)) out.push(a.value);
      });
      return out;
    });
  const pick = (s: string): string | null => {
    const o = s.match(/otpauth:\/\/[^\s"'<>]+/i);
    if (o) {
      const sec = new URL(o[0]).searchParams.get('secret');
      if (sec) return sec.replace(/[\s-]/g, '').toUpperCase();
    }
    const m = s.match(/(?<![A-Z2-7])(?:[A-Z2-7][ -]?){25}[A-Z2-7](?![A-Z2-7])/);
    return m ? m[0].replace(/[ -]/g, '') : null;
  };
  let sources: string[] = [];
  for (let i = 0; i < 20; i++) {
    sources = await collect().catch(() => []);
    for (const s of sources) {
      const sec = pick(s);
      if (sec && sec.length === 26) return { secret: sec, diag: '' };
    }
    await page.waitForTimeout(500);
  }
  const runs = sources.flatMap((s) => (s.match(/[A-Za-z2-7][A-Za-z2-7 -]{14,}[A-Za-z2-7]/g) ?? []).map((r) => `${r.length}${/[ -]/.test(r) ? '含分隔' : ''}${/[a-z]/.test(r) ? '含小写' : ''}`));
  return { secret: null, diag: `候选串长度：${runs.slice(0, 10).join('、') || '无'}；输入框 ${sources.length - 1} 个/属性` };
}

/** 安全中心的安全工具行：文字是「支付密码尚未绑定」这类连写 */
const tool = (page: Page, name: string, state: '尚未绑定' | '已完成') => page.getByText(`${name}${state}`).first();

async function gotoSecurityCenter(page: Page): Promise<void> {
  await page.goto(base() + 'zh/mine/mine_h5');
  await dismissPopups(page);
  await page.getByRole('button', { name: '安全中心', exact: true }).click();
  await page.getByText('安全工具').first().waitFor({ timeout: 20_000 }).catch(() => {});
  // 「开启微软令牌」进安全中心后延迟弹出（2026-12-11 实跑：弹在已打开的支付密码页上，和提交撞车导致没设上）。
  // 未绑定 2FA 时先等它出现并关掉，再进行下一步
  const sheet = page.getByText('开启微软令牌', { exact: true });
  if (await page.getByText('微软安全令牌尚未绑定').first().isVisible().catch(() => false)) {
    if (await sheet.waitFor({ timeout: 6_000 }).then(() => true).catch(() => false)) {
      await page.getByText('下次再说', { exact: true }).click().catch(() => {});
      await sheet.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {});
    }
  }
  await dismissPopups(page);
}

/** 补绑前读出各段是否已绑定（只看不改）。数量可能晚加载，连续两次读到相同结果才算数 */
async function readBound(page: Page): Promise<Record<string, boolean>> {
  await page.goto(base() + 'zh/mine/mine_h5');
  await dismissPopups(page);
  await page.getByRole('button', { name: '查看个人资料', exact: true }).click();
  let named: boolean | undefined;
  await expect.poll(async () => (named = nameBound(await page.locator('body').innerText())), { timeout: 20_000, message: '个人资料页没认出姓名状态' }).toBeDefined();
  await gotoSecurityCenter(page);
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  let last = '';
  await expect.poll(async () => {
    const before = last;
    last = JSON.stringify(boundStates(await page.locator('body').innerText()));
    return last === before;
  }, { timeout: 30_000, intervals: [2_000], message: '安全中心的绑定状态一直在变' }).toBe(true);
  return { S2: named!, ...JSON.parse(last) };
}

/** 最近出现的短提示文字（诊断用，不含输入值） */
async function recentToasts(page: Page): Promise<string> {
  const list = await readToasts(page);
  return [...new Set(list.filter((t) => t.length <= 40 && !/[A-Za-z0-9]{16,}/.test(t)))].slice(-8).join(' / ').replace(/\s+/g, ' ');
}

/**
 * 2FA 动态码：剩余有效期不足 12 秒先等下一个码；同一个 30 秒周期的码不重复使用
 * （2026-12-11 实跑：S7、S8 连续验证用了同一周期的码，S8 被拒停在验证页）。
 */
let lastTotpWindow = -1;
async function freshTotp(secret: string): Promise<string> {
  const windowOf = () => Math.floor(Date.now() / 1000 / 30);
  const left = () => 30 - (Math.floor(Date.now() / 1000) % 30);
  if (windowOf() === lastTotpWindow || left() < 12) await new Promise((r) => setTimeout(r, left() * 1000 + 500));
  if (left() < 12) await new Promise((r) => setTimeout(r, left() * 1000 + 500));
  lastTotpWindow = windowOf();
  return totpFromSecret(secret);
}

/** 安全验证 V1～V5：支付密码 → 下一步 → 微软安全令牌 → 动态码 → 提交 */
async function securityVerify(page: Page, totpSecret: string, payPassword: string): Promise<void> {
  await fillSecret(visibleLast(page, 'textbox', '请输入支付密码'), payPassword);
  await visibleLast(page, 'button', '下一步').click();
  await page.getByRole('button', { name: '微软安全令牌', exact: true }).click();
  const verifyPage = page.getByText('微软安全令牌验证', { exact: true });
  for (let attempt = 1; ; attempt++) {
    await visibleLast(page, 'textbox', '请输入验证码').fill(await freshTotp(totpSecret));
    // 提交后应离开「微软安全令牌验证」页；还停着说明码被拒，等新码重试一次
    if (await submitAndWait(page, '提交', verifyPage)) return;
    if (attempt >= 2) {
      const tip = (await readToasts(page)).slice(-3).join(' / ') || '无';
      throw new Error(`安全验证：动态码提交 2 次仍停在验证页（最近提示：${tip}）`);
    }
  }
}

// ---------- 后台查验证码（只读） ----------
async function newAdminPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...adminSession() });
  return ctx.newPage();
}

/** 依次点左侧菜单，等到出现含指定筛选框的 iframe；点了没反应就重点（后台 openTab 刚登录时会忽略点击） */
async function openAdminList(page: Page, menu: string[], inputName: string): Promise<Frame> {
  await page.waitForLoadState('load').catch(() => {});
  const find = async () => {
    for (const f of page.frames()) {
      if ((await f.locator(`input[name="${inputName}"]`).count().catch(() => 0)) > 0) return f;
    }
    return null;
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    const before = page.frames().length;
    for (const item of menu) {
      await page.getByText(item, { exact: true }).filter({ visible: true }).first().click().catch(() => {});
      await page.waitForTimeout(600);
    }
    // 标签页已打开（多出 iframe）就只等内容，最多 45 秒，不重点菜单；5 秒内没打开才重点
    // （2026-12-12 实跑：「短信记录」已打开但一直空白，每次只等 5 秒）
    const start = Date.now();
    while (Date.now() - start < (page.frames().length > before ? 45_000 : 5_000)) {
      const f = await find();
      if (f) return f;
      await page.waitForTimeout(500);
    }
    if (page.frames().length > before) break;
  }
  // 只报路径和是否空白，不带页面文字（后台列表含会员信息）
  const diag: string[] = [];
  for (const f of page.frames()) {
    const text = (await f.locator('body').innerText({ timeout: 1_000 }).catch(() => '')).trim();
    diag.push(`${f.url().replace(/^https?:\/\/[^/]+/, '').split('?')[0]}（${text ? '有内容' : '空白'}）`);
  }
  throw new Error(`后台点「${menu.join(' → ')}」后没找到筛选框 ${inputName}。各 frame：${diag.join('、')}`);
}

/** 表头：包含 marker 的那一行各格文字 */
async function headersOf(frame: Frame, marker: string): Promise<string[]> {
  const row = frame.locator('tr').filter({ has: frame.getByText(marker, { exact: true }) }).first();
  return (await row.locator('th, td').allInnerTexts()).map((s) => s.replace(/\s+/g, ''));
}

/**
 * 查最新验证码：邮件按「接收邮箱」、短信按「接收手机号」筛选，取「时间」不早于点击时间（留 60 秒时钟误差）的第 1 行。
 * 60 秒内查不到时返回原因（段记 BLOCKED，不判失败）。验证码只返回给调用方，不打印。
 */
async function adminCode(admin: Page, kind: 'email' | 'sms', key: string, since: number): Promise<{ code?: string; why: string }> {
  const cfg =
    kind === 'email'
      ? { menu: ['邮件管理', '邮件信息'], input: 'search_EQ_email', marker: '内容' }
      : { menu: ['手机短信管理', '短信记录'], input: 'search_EQ_mobile', marker: '验证码' };
  const frame = await openAdminList(admin, cfg.menu, cfg.input);
  let found: { code?: string; why: string } = { why: '没有完成查询' };
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    await frame.locator(`input[name="${cfg.input}"]`).fill(key);
    await frame.getByRole('button', { name: '查询', exact: true }).click();
    await admin.waitForTimeout(2_000);
    const headers = await headersOf(frame, cfg.marker).catch(() => [] as string[]);
    const rows: string[][] = [];
    for (const row of await frame.locator('tr').filter({ has: frame.locator('td') }).all()) {
      rows.push((await row.locator('td').allInnerTexts()).map((s) => s.trim()));
    }
    found = pickCode(kind, headers, rows, key, since);
    if (found.code) return found;
    await admin.waitForTimeout(3_000);
  }
  return found;
}

/** 失败信息：首行 + Playwright 正在等的元素（否则只剩「Timeout exceeded」，看不出卡在哪一步） */
function errorLine(e: unknown): string {
  const msg = (e as Error).message;
  const waiting = msg.match(/waiting for .+/)?.[0];
  return msg.split('\n')[0] + (waiting ? `（${waiting}）` : '');
}

// ---------- 段落调度 ----------
type SegResult = 'PASS' | 'FAIL' | 'BLOCKED' | 'SKIP';
/** 最终报告里的步骤和预期，与 scenario.md 的检查点一致 */
const STEPS: Record<string, [string, string]> = {
  S1: ['注册新账号', '提示「注册成功」，「我的」页显示新用户名和 0 天入会天数'],
  S2: ['完善真实姓名', '个人资料页姓名显示为首字母加 **'],
  S3: ['设置支付密码', '提示「设置成功」，安全中心显示支付密码「已完成」'],
  S4: ['绑定微软安全令牌', '提示「绑定成功」，安全中心显示微软安全令牌「已完成」'],
  S5: ['绑定银行卡', '提示「添加成功」，列表显示工商银行、储蓄卡和本次卡号后 2 位'],
  S6: ['绑定虚拟币', '提示「添加成功」，列表显示 USDT-TRC20 和本次地址后 2 位'],
  S7: ['绑定数字货币', '提示「添加成功」，列表显示 TOPAY 和本次地址后 4 位'],
  S8: ['绑定支付宝', '提示「添加成功」，列表显示 Alipay 和本次账号'],
  S9: ['绑定邮箱', '后台查到验证码，提示「绑定成功」，安全中心显示安全邮箱「已完成」'],
};

// ---------- 场景 ----------
// 后台同账号重复登录会互相挤掉，先登记占用再打开页面
let release: (() => void) | undefined;
const registerOnly = process.env.SCENARIO_ONLY === 'S1';
const loginOnly = process.env.SCENARIO_ONLY === 'LOGIN';
test.beforeEach(async () => {
  const member = process.env.SCENARIO_ACCOUNT ? [process.env.SCENARIO_ACCOUNT] : [];
  // 只注册、只登录和生产不进后台，不占用后台账号
  release = await lockRun(registerOnly || loginOnly || production() ? [...member, `only/${uniqueSuffix()}`] : [env('TESTENV_ACCOUNTS_ADMIN_USERNAME'), ...member]);
});
test.afterEach(() => release?.());

test('注册到完善个人资料', async ({ page, browser, headless }, testInfo: TestInfo) => {
  watchBackend(page, testInfo);
  test.setTimeout(20 * 60 * 1000);
  const resume = resumeFrom(process.env);
  const front = production();
  if (front && resume && !loginOnly) {
    resume.only = resume.only.filter((id) => id !== 'S9');
    if (!resume.only.length) throw new Error('生产不登录后台，查不到邮箱验证码，不能补绑邮箱');
  }
  const p = makeParams(resume?.username);
  const password = resume?.password ?? env('TESTENV_ACCOUNTS_NEW_USER_PASSWORD');
  const payPassword = resume?.payPassword || (registerOnly || loginOnly) ? resume?.payPassword ?? '' : env('TESTENV_ACCOUNTS_NEW_USER_PAY_PASSWORD');
  // 预检：支付密码规则（6 位数字、不能 6 位全相同）。不符合时不注册账号，直接报配置问题（2026-12-11 实跑因此失败 3 次）
  if (!registerOnly && !loginOnly && (!/^\d{6}$/.test(payPassword) || new Set(payPassword).size === 1)) {
    throw new Error('配置问题：test-env.toml 的 accounts.new_user.pay_password 必须是 6 位数字且不能 6 位全相同（页面提示「支付密码不能由六个相同数字组成」）；改好后运行 python scripts/test-env.py mcp-refresh');
  }
  let totpSecret = resume?.totpSecret ?? ''; // 敏感：不打印
  let admin: Page | null = null;
  const results: Record<string, SegResult> = {};
  const unstable: string[] = [];
  const failures: string[] = [];
  const noFailShot = new Set<string>();
  const countFailed = new Set<string>();
  console.log(`[账号] ${loginOnly ? '登录已有账号' : resume ? '补绑已有账号' : '本次注册的用户名'}：${p.username}`); // 失败时也能按名字找到账号

  const who = `${envLabel()} ${p.username}`;
  reportMeta(testInfo, {
    mode: loginOnly ? '只登录' : registerOnly ? '只注册' : resume ? '补绑' : '完整流程', account: p.username,
    next: loginOnly ? '看截图停在哪一步，处理后重新登录' : resume ? `处理后发送 /qa 补绑 ${who}，已完成的会自动跳过` : '没有提交注册，不会产生会员，可以直接重新执行',
  });
  let submitted = false; // 点过会提交注册的按钮
  const submitting = () => {
    submitted = true;
    reportMeta(testInfo, { next: '注册没有确认成功，处理后可以直接重新执行' });
  };
  if (front && !registerOnly && !loginOnly) reportMeta(testInfo, { notice: '生产不登录后台，查不到邮箱验证码，本次没有绑定邮箱' });
  if (loginOnly) reportRow(testInfo, { id: 'LOGIN', name: '登录已有账号', expected: '「我的」页显示该用户名', match: '^(?:FAIL )?LOGIN|^CP1-2' });
  else for (const id of registerOnly ? ['S1'] : resume ? resume.only : Object.keys(STEPS).filter((id) => !front || id !== 'S9')) reportRow(testInfo, { id, name: STEPS[id][0], expected: STEPS[id][1] });

  // 只有绑定邮箱（S9）要进后台
  if (!front && !registerOnly && !loginOnly && (!resume || resume.only.includes('S9'))) await checkAdminSession(headless);

  testInfo.annotations.push(
    { type: 'username', description: p.username },
    { type: 'bankCardNo', description: `6222…${p.bankCardNo.slice(-2)}` },
  );

  const toast = async (cp: string, text: string) => {
    if (!(await sawToast(page, text))) unstable.push(`${cp}「${text}」未捕获`);
  };

  /** 待优化数量与页面未绑定项数对不上才记失败：绑定本身已成功，后面的段照常跑 */
  const count = async (cp: string) => {
    const why = await countMismatch(page, cp);
    if (!why) return;
    countFailed.add(cp.replace(/^CP(\d+)-.*/, 'S$1'));
    if (!failures.includes(why)) failures.push(why);
  };

  /** 跑一段：依赖段没通过就 BLOCKED；失败记录后继续下一段 */
  const seg = async (id: string, title: string, deps: string[], fn: () => Promise<void>) => {
    if (front && id === 'S9' || (registerOnly ? id !== 'S1' : resume && !resume.only.includes(id))) {
      results[id] = 'SKIP';
      return;
    }
    const blockedBy = deps.filter((d) => results[d] !== 'PASS' && results[d] !== 'SKIP');
    if (blockedBy.length) {
      results[id] = 'BLOCKED';
      testInfo.annotations.push({ type: `${id} BLOCKED`, description: `依赖 ${blockedBy.join('、')} 未通过` });
      return;
    }
    await test.step(`${id} ${title}`, async () => {
      try {
        try {
          await fn();
        } catch (first) {
          // 弹窗兜底第 2 层：有未登记的遮挡弹窗就关掉，整段重试一次（每段从入口重新进入，被挡住的那步没生效）
          // 注册提交过就不能整段重来，否则可能重复注册
          if ((id === 'S1' && submitted) || !(await recoverFromPopup(page))) throw first;
          testInfo.annotations.push({ type: `${id} 弹窗重试`, description: `首次失败：${errorLine(first)}` });
          await fn();
        }
        results[id] = results[id] ?? 'PASS';
        const missed = unstable.filter((t) => t.startsWith(`CP${id.slice(1)}-`));
        const odd = countFailed.has(id) && failures.find((t) => t.startsWith(`CP${id.slice(1)}-`));
        if (results[id] === 'PASS') reportRow(testInfo, { id, status: odd ? 'FAIL' : 'PASS', actual: odd ? `绑定成功，但 ${odd}` : `与预期一致${missed.length ? `。瞬时提示没捕获到：${missed.join('、')}` : ''}` });
        // 会员已经建好，之后没做完的都用同一个账号补，不再注册新的
        if (id === 'S1' && !registerOnly) reportMeta(testInfo, { next: `用同一个账号接着做，发送 /qa 补绑 ${who}，已完成的会自动跳过，不要重新注册` });
      } catch (e) {
        results[id] = 'FAIL';
        // 第 3 层：说明挡路的弹窗
        // S4 的页面文字里有 2FA 密钥，不取提示
        const tips = id === 'S4' ? '' : await recentToasts(page);
        const blocker = noFailShot.has(id) ? '' : await describeBlocker(page, e);
        failures.push(`${id}：${errorLine(e)}${blocker ? `｜${blocker}` : ''}${tips ? `｜页面提示：${tips}` : ''}`);
        reportRow(testInfo, { id, status: failLevel(e), actual: failures.at(-1) });
        if (!noFailShot.has(id)) await checkpointShot(page, testInfo, `FAIL ${id}`).catch(() => {});
      }
    });
  };

  await installToastRecorder(page);
  // 弹窗兜底第 1 层：已登记弹窗（开启微软令牌、新手指引…）在每次操作前自动关闭，登记表见 _lib/popups.ts
  if (resume && loginOnly) {
    await seg('LOGIN', '登录已有账号', [], async () => {
      await loginMember(page, resume.roles[0]); // 出错时写明卡在哪一步并附截图
      await checkpointShot(page, testInfo, 'CP1-2 我的页');
    });
  } else if (resume) {
    await test.step('登录已有账号', () => loginMember(page, resume.roles[0])); // 内部已装弹窗兜底
    lastTotpWindow = Math.floor(Date.now() / 1000 / 30); // 登录可能刚用过本周期的动态码
    await test.step('读取绑定状态', async () => {
      const bound = await readBound(page);
      const skipped = resume.only.filter((id) => bound[id]);
      for (const id of skipped) reportRow(testInfo, { id, status: 'SKIP', actual: '以前已绑定，本轮在页面上看到了，没有重新测' });
      resume.only = planResume(resume, bound);
      console.log(`[补绑] 要补 ${resume.only.join('、') || '无'}；已绑定跳过 ${skipped.join('、') || '无'}`);
      await page.goto(base() + 'zh/mine/mine_h5'); // S2 从「我的」页开始
    });
  } else await installPopupGuard(page);

  /** 存进账号文件；补绑的会员可能有多个账号键，全部更新 */
  const save = (pay = payPassword) => (resume ? resume.roles.map((r) => r.toLowerCase()) : [p.username])
    .map((key) => saveAccount({ username: p.username, password, totpSecret, payPassword: pay }, key)).find(Boolean);
  const saveNew = (pay?: string) => {
    const unsaved = save(pay);
    console.log(unsaved ? `[WARN] 新账号未保存，登录资料会丢失：${unsaved}` : `[账号] 已存入账号文件，账号键 ${p.username}`);
    if (unsaved) testInfo.annotations.push({ type: '新账号未保存', description: unsaved });
  };

  const add = async (id: string, name: string) => {
    await clearToasts(page);
    const hits = await clickAdd(page.getByRole('button', { name, exact: true }), () => sawToast(page, '已超出最大绑定数量', 2_000).finally(() => clearToasts(page)));
    if (!hits) return;
    const note = `${id} 点「${name}」时 ${hits} 次提示「已超出最大绑定数量」`;
    testInfo.annotations.push({ type: '超限提示', description: note });
    console.log(`[提示] ${note}`);
  };

  await seg('S1', '注册新账号', [], async () => {
    await openHomeAuth(page, base() + 'zh/', '注册');
    const secret = (hint: string) => fillSecret(page.getByRole('textbox', { name: hint, exact: true }), password);
    let twoPages = false;
    if (front) {
      twoPages = await fillAccountPage(page, p.username, secret);
      if (twoPages) await fillIdentityPage(page);
    } else {
      await page.getByRole('textbox', { name: '请输入用户名', exact: true }).fill(p.username);
      await secret('请输入密码 8-16位数字+字母');
      await secret('请再次输入密码');
    }
    await clearToasts(page);
    submitting();
    await page.getByRole('button', { name: '注册', exact: true }).nth(1).click();
    // 生产注册可能弹「请输入图案的值」图形验证码：本地脚本自动识别、填写并提交，失败换一张重试
    await handleRegisterCaptcha(page, {
      isDone: () => page.getByRole('textbox', { name: front ? '请输入证件上的姓名' : '请输入用户名', exact: true }).isHidden(),
      onProgress: (text) => console.log(text),
    });
    await toast('CP1-1', '注册成功');
    await expect(page.getByRole('textbox', { name: twoPages ? '请输入证件上的姓名' : '请输入用户名', exact: true }), '注册表单未关闭').toBeHidden({ timeout: 60_000 });
    saveNew(''); // 此时还没有支付密码
    await dismissPopups(page);
    await page.getByRole('button', { name: '我的', exact: true }).click();
    // CP1-2
    await expect(page.getByText(p.username, { exact: true }).first(), 'CP1-2 用户名').toBeVisible({ timeout: 20_000 });
    // 2026-12-26 生产页面文案改为「已加入大家庭 0 天」，测试环境仍可能是旧文案
    await expect(page.locator('body'), 'CP1-2 入会天数').toContainText(/加入(?:OP7\s*已|大家庭)\s*0\s*天/);
    await checkpointShot(page, testInfo, 'CP1-2 我的页');
  });

  await seg('S2', '完善真实姓名', ['S1'], async () => {
    await dismissPopups(page);
    await page.getByRole('button', { name: '查看个人资料', exact: true }).click();
    let named: boolean | undefined;
    // 生产两页表单注册时已填过姓名，这里只核对；一页表单没填过，照常填
    if (front) await expect.poll(async () => (named = nameBound(await page.locator('body').innerText())), { timeout: 20_000, message: '个人资料页没认出姓名状态' }).toBeDefined();
    if (!named) {
      await page.getByText('完善信息，获取生日福利').first().click();
      await page.getByRole('textbox', { name: '请输入您的真实姓名', exact: true }).fill(REAL_NAME);
      await visibleLast(page, 'button', '提交').click();
    }
    // CP2-1：姓名一行显示首字母 + **（实跑 a**）
    await expect(page.locator('body'), 'CP2-1 姓名脱敏').toContainText(new RegExp(`姓名\\s*${REAL_NAME[0]}\\*\\*`), { timeout: 15_000 });
    await checkpointShot(page, testInfo, 'CP2-1 个人资料');
  });

  await seg('S3', '设置支付密码', ['S1'], async () => {
    await gotoSecurityCenter(page);
    await tool(page, '支付密码', '尚未绑定').click();
    await fillSecret(page.getByRole('textbox', { name: '请输入登录密码', exact: true }), password);
    await visibleLast(page, 'button', '下一步').click();
    await fillSecret(page.getByRole('textbox', { name: '请输入支付密码', exact: true }), payPassword);
    await fillSecret(page.getByRole('textbox', { name: '重复输入支付密码', exact: true }), payPassword);
    if (!resume) saveNew();
    else { // 提交前先存
      const unsaved = save();
      if (unsaved) throw new Error(`支付密码未能存入账号文件，没有提交：${unsaved}`);
    }
    await clearToasts(page);
    await submitAndWait(page, '确定', page.getByRole('textbox', { name: '重复输入支付密码', exact: true }).last());
    await toast('CP3-1', '设置成功');
    testInfo.annotations.push({ type: 'S3 提交后页面提示', description: (await recentToasts(page)) || '（无）' });
    await checkpointShot(page, testInfo, 'S3 提交后');
    await gotoSecurityCenter(page);
    // CP3-2
    await expect(tool(page, '支付密码', '已完成'), 'CP3-2 支付密码').toBeVisible({ timeout: 15_000 });
    await count('CP3-2');
    await checkpointShot(page, testInfo, 'CP3-2 安全中心');
  });

  await seg('S4', '绑定微软安全令牌', ['S3'], async () => {
    await tool(page, '微软安全令牌', '尚未绑定').click();
    await fillSecret(page.getByRole('textbox', { name: '请输入支付密码', exact: true }), payPassword);
    await visibleLast(page, 'button', '下一步').click();
    // Authenticator 下载说明页
    await visibleLast(page, 'button', '下一步').click();
    await page.getByText(/复制26位密钥/).first().waitFor({ timeout: 15_000 });
    const { secret, diag } = await readTotpSecret(page);
    if (!secret) {
      noFailShot.add('S4'); // 当前页显示密钥，失败时不截图
      throw new Error(`绑定页没读到 26 位密钥（${diag}）`);
    }
    totpSecret = secret; // 不打印、不截图
    // 账号要留着长期用时：停在密钥页，由人把密钥存进 test-env.toml，再点 Inspector 的 Resume 继续（需 --headed）
    if (process.env.SCENARIO_PAUSE_2FA === '1') {
      console.log('[等待] 2FA 密钥页：请自行保存密钥，然后点 Playwright Inspector 的 Resume 继续');
      await page.pause();
    }
    await visibleLast(page, 'button', '下一步').click();
    await visibleLast(page, 'textbox', '请输入验证码').fill(await freshTotp(totpSecret));
    await clearToasts(page);
    // 提交前就保存：提交后卡住或报错时，密钥也不会丢
    if (!resume) saveNew();
    else {
      const unsaved = save();
      if (unsaved) throw new Error(`令牌密钥未能存入账号文件，没有提交绑定：${unsaved}`);
    }
    await submitAndWait(page, '确认', page.getByRole('textbox', { name: '请输入验证码', exact: true }).last());
    await toast('CP4-1', '绑定成功');
    await gotoSecurityCenter(page);
    // CP4-2（绑定完成后才截图，不截密钥页）
    await expect(tool(page, '微软安全令牌', '已完成'), 'CP4-2 微软安全令牌').toBeVisible({ timeout: 15_000 });
    await count('CP4-2');
    await checkpointShot(page, testInfo, 'CP4-2 安全中心');
  });

  // 绑定银行卡要求已设置支付密码（2026-12-11 实跑：未设置时提示「为了您的账号安全，请先绑定支付密码。」）
  // 2026-12-11 实跑：未绑 2FA 时提示「为了您的账号安全，请至少绑定 1 种安全验证。」，所以也依赖 S4
  await seg('S5', '绑定银行卡', ['S2', 'S3', 'S4'], async () => {
    await gotoAccountTab(page, '银行卡');
    await add('S5', '添加本人银行卡');
    await pickDefault(page, '请选择开户银行');
    await pickDefault(page, '请选择省份');
    await pickDefault(page, '请选择城市');
    await page.getByRole('textbox', { name: '请输入开户支行', exact: true }).fill(BANK_BRANCH);
    await page.getByRole('textbox', { name: '请输入银行卡号', exact: true }).fill(p.bankCardNo);
    await page.getByRole('textbox', { name: '请再次输入银行卡号', exact: true }).fill(p.bankCardNo);
    await clearToasts(page);
    await submitAndWait(page, '完成', page.getByRole('textbox', { name: '请再次输入银行卡号', exact: true }).last());
    await toast('CP5-1', '添加成功');
    // CP5-2：工商银行 / 储蓄卡 / 尾号: ****{后 2 位}
    const body = page.locator('body');
    await expect(body, 'CP5-2 银行').toContainText('工商银行', { timeout: 15_000 });
    await expect(body, 'CP5-2 卡类型').toContainText('储蓄卡');
    await expect(body, 'CP5-2 尾号').toContainText(new RegExp(`\\*{4}\\s*${p.bankCardNo.slice(-2)}`));
    await checkpointShot(page, testInfo, 'CP5-2 银行卡');
  });

  await seg('S6', '绑定虚拟币地址', ['S3', 'S4'], async () => {
    await gotoAccountTab(page, '虚拟币');
    await add('S6', '添加虚拟币');
    await securityVerify(page, totpSecret, payPassword);
    await pickDefault(page, '请选择交易所');
    await page.getByRole('textbox', { name: '请输入账户地址', exact: true }).fill(p.vcAddress);
    await page.getByRole('textbox', { name: '请再次输入账户地址', exact: true }).fill(p.vcAddress);
    await clearToasts(page);
    await submitAndWait(page, '提交', page.getByRole('textbox', { name: '请再次输入账户地址', exact: true }).last());
    await toast('CP6-1', '添加成功');
    // CP6-2：USDT-TRC20 / ****{后 2 位}
    await expect(page.locator('body'), 'CP6-2 币种').toContainText('USDT-TRC20', { timeout: 15_000 });
    await expect(page.locator('body'), 'CP6-2 地址').toContainText(new RegExp(`\\*{4}\\s*${p.vcAddress.slice(-2)}`));
    await checkpointShot(page, testInfo, 'CP6-2 虚拟币');
  });

  await seg('S7', '绑定数字货币地址', ['S3', 'S4'], async () => {
    await gotoAccountTab(page, '数字货币');
    await add('S7', '添加数字货币');
    await securityVerify(page, totpSecret, payPassword);
    await page.getByRole('textbox', { name: '请输入收币地址', exact: true }).fill(p.dcAddress);
    await page.getByRole('textbox', { name: '请再次输入收币地址', exact: true }).fill(p.dcAddress);
    await pickDefault(page, '请选择所属币商');
    await clearToasts(page);
    await submitAndWait(page, '完成', page.getByRole('textbox', { name: '请再次输入收币地址', exact: true }).last()); // 「数字币绑定」弹层
    await toast('CP7-1', '添加成功');
    // CP7-2：TOPAY / 数字货币 / {后 4 位}
    await expect(page.locator('body'), 'CP7-2 币商').toContainText('TOPAY', { timeout: 15_000 });
    await expect(page.locator('body'), 'CP7-2 地址').toContainText(p.dcAddress.slice(-4));
    await checkpointShot(page, testInfo, 'CP7-2 数字货币');
  });

  await seg('S8', '绑定支付宝', ['S3', 'S4'], async () => {
    await gotoAccountTab(page, '支付宝');
    await add('S8', '添加本人支付宝');
    await securityVerify(page, totpSecret, payPassword);
    await page.getByRole('textbox', { name: '请输入支付宝账号', exact: true }).fill(p.alipayAccount);
    await clearToasts(page);
    await submitAndWait(page, '完成', page.getByRole('textbox', { name: '请输入支付宝账号', exact: true }).last());
    await toast('CP8-1', '添加成功');
    // CP8-2：支付宝 / Alipay / 账号: ****{@ 前后 4 位}@example.com
    const local = p.alipayAccount.split('@')[0];
    await expect(page.locator('body'), 'CP8-2 Alipay').toContainText('Alipay', { timeout: 15_000 });
    await expect(page.locator('body'), 'CP8-2 账号').toContainText(`${local.slice(-4)}@example.com`);
    await checkpointShot(page, testInfo, 'CP8-2 支付宝');
  });

  const ensureAdmin = async (): Promise<Page> => {
    if (admin) return admin;
    admin = await newAdminPage(browser);
    try {
      await loginAdmin(admin, { manualFallback: !headless });
    } catch (e) {
      await checkpointShot(admin, testInfo, 'FAIL 后台登录').catch(() => {});
      throw e;
    }
    return admin;
  };

  await seg('S9', '绑定邮箱', ['S3', 'S4'], async () => {
    await gotoSecurityCenter(page);
    await tool(page, '安全邮箱', '尚未绑定').click();
    await securityVerify(page, totpSecret, payPassword);
    await page.getByRole('textbox', { name: '请输入邮箱', exact: true }).fill(p.email);
    await clearToasts(page);
    const since = Date.now();
    await page.getByRole('button', { name: '获取验证码', exact: true }).click();
    await toast('CP9-1', '验证码已发送');
    const { code, why } = await adminCode(await ensureAdmin(), 'email', p.email, since);
    if (!code) {
      results.S9 = 'BLOCKED';
      testInfo.annotations.push({ type: 'S9 BLOCKED', description: `后台 60 秒内未查到邮件验证码：${why}` });
      console.log(`[S9 BLOCKED] 后台 60 秒内未查到邮件验证码：${why}`);
      return;
    }
    await visibleLast(page, 'textbox', '请输入验证码').fill(code);
    await clearToasts(page);
    await submitAndWait(page, '确定', page.getByRole('textbox', { name: '请输入验证码', exact: true }).last());
    await toast('CP9-2', '绑定成功');
    await gotoSecurityCenter(page);
    // CP9-3
    await expect(tool(page, '安全邮箱', '已完成'), 'CP9-3 安全邮箱').toBeVisible({ timeout: 15_000 });
    await count('CP9-3');
    await checkpointShot(page, testInfo, 'CP9-3 安全中心');
  });

  if (admin) await (admin as Page).context().close().catch(() => {});

  const summary = Object.entries(results)
    .filter(([, v]) => !(registerOnly || loginOnly) || v !== 'SKIP')
    .map(([k, v]) => `${k} ${v === 'PASS' && countFailed.has(k) ? 'FAIL（绑定成功，页面数量自相矛盾）' : v}`)
    .join('；');
  testInfo.annotations.push({ type: '段结果', description: summary });
  if (countFailed.size && Object.values(results).every((v) => v === 'PASS' || v === 'SKIP')) reportMeta(testInfo, { next: '资料都已绑定，不用重跑。请人工核对安全中心的待优化数量' });
  console.log(`[段结果] ${summary}`);
  const pops = popupLog(page).filter((e) => e.layer === 2);
  if (pops.length) testInfo.annotations.push({ type: '未登记弹窗（请登记到 _lib/popups.ts）', description: pops.map((e) => `${e.name} → ${e.action}`).join('；') });
  if (unstable.length) testInfo.annotations.push({ type: '不稳定（toast 未捕获）', description: unstable.join('；') });
  expect(failures, '失败的段').toEqual([]);
});
