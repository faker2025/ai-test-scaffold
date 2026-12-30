// 场景回归脚本：存取款（含会员互转，由 scenarios/存取款/scenario.md 生成，修改场景后同步更新本文件）
//
// 运行（会真实生成存款、取款、互转订单，只在测试环境）：付款会员默认 cash_user，互转默认给 user
//   python scripts/test-env.py run npx playwright test --config scenarios/playwright.config.ts "scenarios/存取款" --project=h5
// 只读预演（不提交任何存款 / 取款，不登录后台）：设置 SCENARIO_DRY_RUN=1。
//   存取款走到「立即充值」「立即提现」前、互转走到支付密码弹层即停（不输密码），用来提前检查定位。
// 互转前置：付款会员必须有一笔已完成的银行卡提现。没有时，等测试人员在后台通过本次的银行卡提现（最多 10 分钟），脚本自己不审核。
// 只跑互转（跳过存款、取款，可与预演同用）：设置 SCENARIO_TRANSFER_ONLY=1。
// 只跑存款（S0、S1、S3，跳过取款、互转，可与预演同用）：设置 SCENARIO_DEPOSIT_ONLY=1。
// 定向提现：SCENARIO_WITHDRAW_ONLY=虚拟币,数字人民币 只走 S0、S2、S4。首次先配合 SCENARIO_DRY_RUN=1 预演。
// 自己指定会员：SCENARIO_PAYER=<已保存的付款会员> SCENARIO_PAYEE=<收款会员用户名>。查单时也要带上相同的会员。
// 复现某次的随机渠道：设置 SCENARIO_SEED=<执行记录里的 seed>
//
// 只读 TESTENV_* 变量，不写明文；后台只查询，不点任何审核 / 冲正 / 锁定按钮。
import { expect, type Page, type Frame, type Browser, type Locator } from '@playwright/test';
import { test } from '../_lib/browser';
import { env, checkpointShot, production, totpFromSecret } from '../_lib/testenv';
import { lockRun } from '../_lib/run-lock';
import { failLevel, reportMeta, reportProblem, reportRow } from '../_lib/final-report';
import { adminSession, checkAdminSession, loginAdmin, preferAdminOcr } from '../_lib/admin-login';
import { describeBlocker, dismissPopups, installPopupGuard, openHomeAuth, popupLog } from '../_lib/popups';
import { installToastRecorder } from '../_lib/toasts';
import { chooseAmount, findTab, isNewDeposit, parseDepositOnly, readNewChannels, submitDeposit } from './deposits';
import { watchApi } from '../_lib/api-watch';
import { watchBackend } from '../_lib/backend';
import { resolveMembers, type Members } from './members';
import { WITHDRAWALS, WITHDRAW_AMOUNT, affordable, checkMethod, parseWithdrawOnly, prepareWithdrawal, visibleTab, withdrawalFor, withdrawalText, type Withdrawal } from './withdrawals';

const DEPOSIT_AMOUNT = 100;
const TRANSFER_AMOUNT = 200; // 页面「最低互转金额为100」
const DEPOSIT_TABS = [['虚拟币充值'], ['银行卡充值', '人民币充值'], ['数字币充值']] as const; // 新版充值页把银行卡叫「人民币充值」
const ORDER_RE = /^\d{24}$/;

interface Channel { tab: string; name: string; min: number; max: number; pageIndex: number }
type Kind = 'deposit' | 'withdraw' | 'transfer';
/** 交易记录页的地址参数、详情标题和字段名 */
const RECORD: Record<Kind, { type: string; title: string; amount: string; method: string }> = {
  deposit: { type: 'deposit', title: '充值详情', amount: '充值金额', method: '充值方式' },
  withdraw: { type: 'withdraw', title: '提现详情', amount: '提现金额', method: '提现方式' },
  transfer: { type: 'memberTransferWithdraw', title: '会员互转详情', amount: '转出金额', method: '收款账号' },
};
interface Order { kind: Kind; label: string; orderId: string; amount: string; method: string; status: string; createdAt: string }

// ---------- 随机（可复现） ----------
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function pick<T>(items: T[], rand: () => number, min = 2, max = 3): T[] {
  const pool = [...items];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const n = Math.min(pool.length, min + Math.floor(rand() * (max - min + 1)));
  return pool.slice(0, n);
}

// ---------- 公共 ----------
let members: Members; // 每次运行前由 resolveMembers 确定
let apiError: ReturnType<typeof watchApi> = () => '';
const RECORD_API = /^\/api\/history\//;
const base = () => env('TESTENV_H5_URL').replace(/\/?$/, '/');

/** 登录时的「身份验证」：选微软安全令牌，按配置的密钥现算动态码；只提交一次，不重试，避免触发锁定 */
async function verifyByToken(page: Page, form: Locator): Promise<void> {
  await page.getByRole('button', { name: '微软安全令牌', exact: true }).click();
  const code = page.getByRole('textbox', { name: '请输入验证码' }).last();
  await code.waitFor({ timeout: 30_000 });
  await code.fill(await totpFromSecret(members.secret('TOTP_SECRET')));
  await page.getByRole('button', { name: /^(提交|验证并继续|确认|下一步)$/ }).last().click();
  try {
    await expect(form).toBeHidden({ timeout: 120_000 });
  } catch (e) {
    await code.fill('', { timeout: 2_000 }).catch(() => {}); // 动态码不进失败截图
    throw e;
  }
}

async function loginH5(page: Page): Promise<void> {
  await openHomeAuth(page, base() + 'zh/', '登录');
  await page.getByRole('textbox', { name: '请输入用户名', exact: true }).fill(members.payer);
  await page.getByRole('textbox', { name: '请输入密码', exact: true }).fill(members.secret('PASSWORD'));
  await page.getByRole('button', { name: '登录', exact: true }).nth(1).click();
  // 等登录表单关闭再继续；固定等 2 秒后跳页会打断还没完成的登录（2026-12-10 预演实测）
  const form = page.getByRole('textbox', { name: '请输入用户名', exact: true });
  try {
    // 测试环境登录接口有时 20 秒以上才返回（按钮停在「登录中...」，2026-12-10 实测），UAT 有过 56～59 秒（2026-12-12 实测），给 120 秒
    // 非常用网络或设备登录时要先验证支付密码（2026-12-12 实测）；只验证一次，不重试，避免输错锁定
    const verify = page.getByRole('button', { name: '验证并继续', exact: true });
    await expect.poll(async () => (await verify.isVisible()) || !(await form.isVisible()), { timeout: 120_000 }).toBe(true);
    if (await verify.isVisible()) {
      await page.getByPlaceholder('请输入支付密码').fill(members.secret('PAY_PASSWORD'));
      await verify.click();
      await expect(verify, '登录时的支付密码验证未通过').toBeHidden({ timeout: 120_000 });
    }
    // 之后还可能要求邮箱 / 令牌身份验证（2026-12-12 实测）
    const identity = page.getByText('请选择一种已绑定的安全方式完成验证');
    await expect.poll(async () => (await identity.isVisible()) || !(await form.isVisible()), { timeout: 120_000 }).toBe(true);
    if (await identity.isVisible()) {
      await test.step('登录身份验证（微软安全令牌）', () => verifyByToken(page, form));
    }
  } catch (e) {
    if (await page.getByRole('button', { name: '登录中...' }).isVisible().catch(() => false)) {
      throw new Error('H5 登录未完成：120 秒内按钮一直是「登录中...」，测试环境登录接口无响应，稍后重跑');
    }
    const msg = (await page.locator('body').innerText())
      .split('\n')
      .map((s) => s.trim())
      .find((s) => s !== '记住密码' && s !== '忘记密码' && /密码错误|账号|错误|失败|锁定|频繁|不存在/.test(s));
    throw new Error(`H5 登录未完成${msg ? `：页面提示「${msg.slice(0, 60)}」` : ''}（${errorLine(e)}）`);
  }
  await page.waitForTimeout(1_000);
  await dismissPopups(page);
}

/** 打开页面并等关键元素。接口偶尔整体卡约 1 分钟，期间是骨架屏（2026-12-12 UAT 实测 56～59 秒）：等 75 秒，不行刷新再等 75 秒 */
async function gotoReady(page: Page, path: string, ready: () => Promise<void>): Promise<void> {
  await page.goto(base() + path);
  try {
    await ready();
  } catch {
    await page.reload();
    await ready();
  }
}

async function readWallets(page: Page): Promise<{ center: number; locked: number }> {
  // 标签先出现、金额晚几秒才加载（2026-12-10 实测），等到金额出现再读
  // 用和解析相同的 innerText + 正则轮询；toContainText 看的是 textContent，会提前放行（2026-12-10 预演实测）
  const walletRe = /[\d,]+\.\d{2}\s*\n\s*中心钱包[\s\S]*?[\d,]+\.\d{2}\s*\n\s*锁定钱包|[\d,]+\.\d{2}\s*\n\s*锁定钱包/;
  await gotoReady(page, 'zh/mine/mine_h5', () => expect
    .poll(async () => walletRe.test(await page.locator('body').innerText()) && /[\d,]+\.\d{2}\s*\n\s*中心钱包/.test(await page.locator('body').innerText()), {
      message: '我的页钱包金额未加载出来',
      timeout: 75_000,
    })
    .toBe(true));
  await dismissPopups(page);
  const text = await page.locator('body').innerText();
  const num = (label: string) => {
    const m = text.match(new RegExp(`([\\d,]+\\.\\d{2})\\s*\\n\\s*${label}`));
    if (!m) throw new Error(`我的页未找到「${label}」金额`);
    return Number(m[1].replace(/,/g, ''));
  };
  return { center: num('中心钱包'), locked: num('锁定钱包') };
}

async function openDeposit(page: Page): Promise<void> {
  const btn = page.getByRole('button', { name: /^立即充值/ }).first();
  await gotoReady(page, 'zh/mine/deposit', () => btn.waitFor({ timeout: 75_000 }));
}

/**
 * 读当前标签页的渠道：找到限额文字（如「100-500000」），同一渠道块的第一行是渠道名。
 * 不依赖渠道列表的布局（虚拟币页不是轮播，银行卡 / 数字币页是 Swiper 分页）。2026-12-10 实测三页共 55 个渠道全部读出。
 */
async function readChannels(page: Page, tab: string): Promise<Channel[]> {
  await page.getByText(tab, { exact: true }).click();
  await page.waitForTimeout(1_500);
  if (await isNewDeposit(page)) return (await readNewChannels(page)).map((c) => ({ tab, ...c }));
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('body *')]
      .filter((e) => e.children.length === 0 && /^\d+-\d+$/.test((e.textContent ?? '').trim()))
      .map((e) => {
        const lines = (e.parentElement as HTMLElement).innerText.split('\n').map((s) => s.trim()).filter(Boolean);
        const slide = e.closest('.swiper-slide');
        const pageIndex = slide && slide.parentElement ? [...slide.parentElement.children].indexOf(slide) : 0;
        return { name: lines[0] ?? '', range: (e.textContent ?? '').trim(), pageIndex };
      }),
  );
  return rows
    .filter((r) => r.name)
    .map((r) => {
      const [min, max] = r.range.split('-').map(Number);
      return { tab, name: r.name, min, max, pageIndex: r.pageIndex };
    });
}

/** 打开记录页，点开最新一条，读详情弹层 */
async function latestRecord(page: Page, kind: Kind, label: string, index = 0, since = 0): Promise<Order> {
  await page.goto(`${base()}zh/mine/transaction_record?type=${RECORD[kind].type}`);
  await page.getByText('笔数').first().waitFor({ timeout: 20_000 });
  const times = page.getByText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  // 当天没有订单时显示「暂无数据」（SIT 2026-12-18），和加载不出来是两回事。刚提交的单可能晚入库，空列表也刷新到 150 秒
  const empty = page.getByText('暂无数据', { exact: true }).first();
  const emptyUntil = Date.now() + (since ? 150_000 : 0);
  for (;;) {
    await times.or(empty).first().waitFor({ timeout: 75_000 }).catch(() => {});
    if (!(await empty.isVisible())) break;
    if (Date.now() >= emptyUntil) {
      const bad = apiError(RECORD_API);
      throw new Error(`${label}：${bad ? `交易记录接口失败（${bad}），页面显示的「暂无数据」不可信` : '交易记录显示「暂无数据」'}${since ? '；提交后 150 秒没有读到订单，是否生成请到后台确认' : ''}`);
    }
    await page.waitForTimeout(5_000);
    await page.reload();
  }
  // 测试环境接口慢时列表一直是骨架屏（2026-12-10 实测 40 秒未返回）：等 75 秒，不行刷新一次再等
  for (let attempt = 1; ; attempt++) {
    try {
      await times.first().waitFor({ timeout: 75_000 });
      break;
    } catch (e) {
      if (attempt >= 2) throw new Error(`${label}：交易记录列表 2 次各 75 秒都没加载出来（骨架屏），测试环境接口慢，稍后重跑`);
      await page.reload();
    }
  }
  // 订单入库比页面慢：提交后马上看，列表第一条还是上一笔（2026-12-12 实跑：两笔存款都读成了前一笔）。
  // 给了 since 就刷新到新记录出现，最多 150 秒；5 秒是本机与服务器的时钟误差余量
  const deadline = Date.now() + 150_000;
  while (since && toTime(await times.first().innerText()) < since - 5_000) {
    if (Date.now() > deadline) throw new Error(`${label}：提交后 150 秒交易记录里仍没有新订单`);
    await page.waitForTimeout(3_000);
    await page.reload();
    await times.first().waitFor({ timeout: 75_000 });
  }
  await times.nth(index).click();
  const title = RECORD[kind].title;
  const panel = page.locator('.global-overlay-body').filter({ hasText: title });
  await expect(panel).toBeVisible({ timeout: 10_000 });
  // 弹层先出现、内容晚加载（2026-12-10 实测读到空订单号）：等到 24 位订单号出现再读
  try {
    await expect(panel).toContainText(/订单号\s*\d{24}/, { timeout: 15_000 });
  } catch {
    throw new Error(`${label}：${title}里 15 秒内没有出现 24 位订单号`);
  }
  const lines = (await panel.innerText()).split('\n').map((s) => s.trim()).filter(Boolean);
  const after = (key: string) => {
    const i = lines.indexOf(key);
    return i >= 0 && i + 1 < lines.length ? lines[i + 1] : '';
  };
  return {
    kind,
    label,
    orderId: after('订单号'),
    amount: after(RECORD[kind].amount),
    method: after(RECORD[kind].method),
    status: lines[3] ?? '', // 金额、元之后是状态，如「已拒绝」「处理中」
    createdAt: after('创建时间'),
  };
}

/** 互转前置：近 90 天有没有已完成的银行卡提现（只看列表首屏）。列表已显示但没有时，最多看 giveUpMs 就返回；列表没加载出来仍等满 75 秒 */
async function hasCompletedBankWithdraw(page: Page, giveUpMs = 75_000): Promise<boolean> {
  await page.goto(`${base()}zh/mine/transaction_record?type=withdraw`);
  await page.getByText('笔数').first().waitFor({ timeout: 20_000 });
  await page.getByText('今天', { exact: true }).first().click(); // 列表默认只看今天
  await page.getByText('90天', { exact: true }).click(); // 选中即生效，弹层自动关闭
  const row = /银行卡提现\s+\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\s+[\d,.]+\s+已完成/;
  const start = Date.now();
  let found = false;
  await expect
    .poll(async () => {
      const text = await page.locator('body').innerText();
      found = row.test(text);
      return found || (Date.now() - start > giveUpMs && /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(text));
    }, { timeout: 75_000 })
    .toBe(true)
    .catch(() => {});
  return found;
}

/** 金额只留数字，去掉币种符号和千分位；读不到返回「无金额」，避免两边都空时误判相等 */
const money = (s = '') => s.match(/\d[\d,]*\.\d{2}/)?.[0].replace(/,/g, '') ?? '无金额';

/** 失败信息首行 + 正在等待的元素；否则只有「Timeout」，看不出卡在哪一步 */
const errorLine = (e: unknown) => {
  const msg = (e as Error).message;
  const waiting = msg.match(/waiting for .*/)?.[0];
  return msg.split('\n')[0] + (waiting ? `（${waiting.slice(0, 120)}）` : '');
};

const toTime = (s: string) => new Date(s.replace(' ', 'T') + '+08:00').getTime();

// ---------- 后台（只读） ----------
async function findListFrame(page: Page, marker: string): Promise<Frame | null> {
  for (const f of page.frames()) {
    const hasSearch = (await f.locator('input[name="search_EQ_orderId"]').count().catch(() => 0)) > 0;
    // 表头不一定是 th / columnheader，按文字找
    if (hasSearch && (await f.getByText(marker, { exact: true }).count().catch(() => 0)) > 0) return f;
  }
  return null;
}

async function adminFrame(page: Page, menuText: RegExp, marker: string): Promise<Frame> {
  // 2026-12-10 测试人员录制：顶栏是主页面里的链接 <a href="javascript:openTab('28')">存款(13)</a>，
  // 点击后在页内新开 iframe（含 search_EQ_orderId）。登录后马上点会被忽略（openTab 还没就绪），所以等加载完、没反应就重点
  const link = page.getByRole('link', { name: menuText }).first();
  await page.waitForLoadState('load').catch(() => {});
  for (let attempt = 1; attempt <= 3; attempt++) {
    await link.click();
    for (let i = 0; i < 10; i++) {
      const f = await findListFrame(page, marker);
      if (f) return f;
      await page.waitForTimeout(500);
    }
  }
  const diag: string[] = [];
  for (const f of page.frames()) {
    const search = (await f.locator('input[name="search_EQ_orderId"]').count().catch(() => 0)) > 0;
    const text = (await f.locator('body').innerText({ timeout: 1_000 }).catch(() => '')).replace(/\s+/g, ' ').slice(0, 120);
    diag.push(`[${f.url().replace(/^https?:\/\/[^/]+/, '')}] 订单号搜索框=${search} 「${text}」`);
  }
  throw new Error(`后台点了 3 次「${menuText.source}」仍未打开含「${marker}」列的列表。各 frame：\n${diag.join('\n')}`);
}

/** 表头行：包含 marker 文字的那一行的各格文字，用来算列号 */
async function adminHeaders(frame: Frame, marker: string): Promise<string[]> {
  const row = frame.locator('tr').filter({ has: frame.getByText(marker, { exact: true }) }).first();
  return (await row.locator('th, td').allInnerTexts()).map((s) => s.replace(/\s+/g, '').trim());
}

async function adminRow(frame: Frame, orderId: string): Promise<{ total: string; cells: string[] }> {
  const tail = orderId.slice(-9);
  const input = frame.locator('input[name="search_EQ_orderId"]');
  await input.waitFor({ timeout: 15_000 });
  // 点「查询」后列表整页刷新；刷新前读会读到未筛选的列表（2026-12-10 实测读到「共1页9条」），等到筛成 1 条再读
  const totalLink = frame.getByRole('link', { name: /^共\d+页\d+条$/ }).first();
  let total = '';
  const filtered = async () => {
    total = (await totalLink.innerText().catch(() => '')).trim();
    const hit = await frame.getByRole('link', { name: tail, exact: true }).count().catch(() => 0);
    return hit > 0 && /^共\d+页1条$/.test(total);
  };
  // 列表刚打开时第一次查询可能不生效，等 45 秒也没筛选（2026-12-12 实跑「共1页4条」）；查询只读，重查最多 3 次。
  // 3 次都没筛成 1 条也不在这里失败：下面按实际条数断言，报告里能看到真实值
  for (let attempt = 1; attempt <= 3; attempt++) {
    await input.fill(orderId);
    await frame.getByRole('button', { name: '查询', exact: true }).click();
    if (await expect.poll(filtered, { timeout: 20_000 }).toBe(true).then(() => true).catch(() => false)) break;
  }
  const row = frame.locator('tr').filter({ has: frame.getByRole('link', { name: tail, exact: true }) }).first();
  await expect(row, `后台按订单号 …${tail} 查询无结果（当前「${total}」）`).toBeVisible({ timeout: 5_000 });
  const cells = (await row.locator('td').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
  return { total, cells };
}

async function newAdminPage(browser: Browser): Promise<Page> {
  // 复用已保存的后台登录态（loginAdmin 成功后写入）；没有时 loginAdmin 再走完整登录
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...adminSession() });
  return ctx.newPage();
}

// ---------- 场景 ----------
// 后台同账号重复登录会互相挤掉，先登记占用再打开页面
let release: (() => void) | undefined;
test.beforeEach(async () => {
  const e = process.env, orders = e.SCENARIO_ORDERS;
  // 缺收款会员时在登录前就停，不等存取款都提交了才发现
  members = resolveMembers(e, orders ? /(^|,)\s*T:/.test(orders) : !e.SCENARIO_VERIFY_ONLY && e.SCENARIO_WITHDRAW_ONLY === undefined && !parseDepositOnly(e));
  console.log(`[账号] 付款会员 ${members.payer}，收款会员 ${members.payee ?? '无'}`);
  if (production() && (orders || e.SCENARIO_VERIFY_ONLY)) throw new Error('生产不登录后台，不能查单，请在前台「交易记录」按订单号核对');
  release = await lockRun([members.payer, ...(production() ? [] : [env('TESTENV_ACCOUNTS_ADMIN_USERNAME')])]);
});
test.afterEach(() => release?.());

test('存取款', async ({ page, browser, headless }, testInfo) => {
  test.setTimeout(30 * 60 * 1000); // 含互转前最多 10 分钟的人工审核等待
  const frontOnly = production(); // 不登录后台，订单只在 S1、S2、S5 里按前台「交易记录」核对
  const dryRun = process.env.SCENARIO_DRY_RUN === '1';
  const transferOnly = process.env.SCENARIO_TRANSFER_ONLY === '1';
  // 只核对：不存不取，读前台交易记录里最近 N 笔已有订单，再去后台只读对比。格式「存款笔数,取款笔数」，如 3,2
  // 按订单号核对：不打开 H5，直接拿已知订单号去后台查。格式「D:订单号,W:订单号:银行卡,W:订单号:支付宝,W:订单号:虚拟币,W:订单号:数字人民币,T:互转订单号」
  const ordersArg = process.env.SCENARIO_ORDERS ?? '';
  // 已指定订单时即使 VERIFY_ONLY 为空字符串也必须只读。
  const verifyOnly = ordersArg ? 'orders' : process.env.SCENARIO_VERIFY_ONLY;
  const withdrawOnly = parseWithdrawOnly(process.env.SCENARIO_WITHDRAW_ONLY);
  if (withdrawOnly && (transferOnly || verifyOnly)) throw new Error('定向提现不能与只查订单或只跑互转混用');
  const depositOnly = parseDepositOnly(process.env);
  const seed = Number(process.env.SCENARIO_SEED) || Math.floor(Date.now() / 1000);
  const rand = rng(seed);
  testInfo.annotations.push({ type: 'seed', description: String(seed) });
  // 弹窗兜底第 1 层：已登记弹窗在每次操作前自动关闭（登记表见 _lib/popups.ts）；
  // 第 2 层只在页面入口 dismissPopups() 处清扫，不在提交步骤上自动关弹窗
  await installPopupGuard(page);
  apiError = watchApi(page);
  watchBackend(page, testInfo);
  await installToastRecorder(page);

  /** 失败马上输出，运行中就能看到，不等到最后 */
  const withApi = (msg: string) => msg + (apiError() && !msg.includes('接口失败') ? `｜接口失败：${apiError()}` : '');
  const fail = (msg: string, e?: unknown) => {
    failures.push(withApi(msg));
    console.log(`[失败] ${withApi(msg)}`);
    reportProblem(testInfo, failLevel(e), withApi(msg));
  };
  // 最终报告的步骤。match 把 D1、W1、T1 这类笔号归到存款、取款、互转
  const front = '^(?:FAIL |BLOCKED |DRY )?(?:';
  const listed = (kind: 'D' | 'W', i: number) => ordersArg ? new RegExp(`(^|,)\\s*${kind}:`).test(ordersArg) : Number(verifyOnly?.split(',')[i]) > 0;
  const plan: [string, string, string, string, boolean][] = [
    ['S0', '登录与准备', '付款会员登录成功，读到钱包余额、存款渠道和提现方式', front + 'S0|CP0)', !verifyOnly],
    ['S1', '存款', `随机 2 个渠道各存 ${DEPOSIT_AMOUNT}，前台交易记录有对应订单号，金额一致`, front + 'S1 |CP1 |D\\d)', !verifyOnly && !transferOnly && !withdrawOnly],
    ['S2', '取款', `${withdrawOnly ? '指定方式' : '随机 2 种方式'}各取 ${WITHDRAW_AMOUNT}，前台记录有对应订单号，状态「处理中」，钱包金额变化一致`, front + 'S2 |CP2|W\\d)', !verifyOnly && !transferOnly && !depositOnly],
    ['S3', '后台核对存款', '每笔存款按订单号查到唯一一条，会员、金额、收款方式一致', front + 'S3 |CP3)', verifyOnly ? listed('D', 0) : !transferOnly && !withdrawOnly],
    ['S4', '后台核对取款', '每笔取款按订单号查到唯一一条，会员、金额、取款方式一致', front + 'S4 |CP4)', verifyOnly ? listed('W', 1) : !transferOnly && !depositOnly],
    ['S5', '会员互转', `向收款会员转 ${TRANSFER_AMOUNT}，前台记录有对应订单号，金额和收款账号一致`, front + 'S5 |CP5|T\\d)', !verifyOnly && !withdrawOnly && !depositOnly],
    ['S6', '后台核对互转', '按订单号查到唯一一条，付款会员、收款会员、金额一致', front + 'S6 |CP6)', verifyOnly ? /T:/.test(ordersArg) : !withdrawOnly && !depositOnly],
  ];
  reportMeta(testInfo, {
    mode: (dryRun ? '复核，不提交' : verifyOnly ? '只核对已有订单' : withdrawOnly ? '只取款' : depositOnly ? '只存款' : transferOnly ? '只互转' : '完整流程') + (frontOnly ? '（只核对前台交易记录，未查后台）' : ''),
    account: `付款 ${members.payer}，收款 ${members.payee ?? '无'}`,
    next: `不要直接重跑，先拿上面的订单号到${frontOnly ? '前台「交易记录」' : '后台'}查清楚，再决定补哪一项`,
  });
  for (const [id, name, expected, match, on] of plan) {
    if (on && !(frontOnly && /S[346]/.test(id))) reportRow(testInfo, { id, name, expected, match, ...(dryRun && /S[346]/.test(id) ? { status: 'SKIP' as const, actual: '复核不提交，没有新订单' } : {}) });
  }
  if (!frontOnly && !dryRun && !verifyOnly) await checkAdminSession(headless);
  const done = (id: string, actual: string) => reportRow(testInfo, { id, status: 'PASS', actual: dryRun ? '表单检查完成，没有提交' : actual });
  const numbers = (orders: Order[]) => `${orders.length} 笔：${orders.map((o) => `${o.label} 订单号 ${o.orderId} 金额 ${o.amount}`).join('；') || '无'}`;
  /** 会员登录失效，或交易记录接口一直失败时，提交了也核对不了，不再继续提交 */
  let lost = '';
  const checkLogin = async () => {
    const text = await page.locator('body').innerText({ timeout: 3_000 }).catch(() => '');
    console.log(`[页面] ${new URL(page.url()).pathname}：${withdrawalText(text)}`); // 便于远程判断停在哪里
    const seen = (l: Locator) => l.filter({ visible: true }).first().isVisible().catch(() => false);
    const out = await seen(page.getByText('登录已过期', { exact: true }))
      || ((await seen(page.getByRole('button', { name: '登录', exact: true }))) && (await seen(page.getByRole('button', { name: '注册', exact: true }))));
    if (!lost && out) fail(lost = '会员登录已失效（可能在别处登录了同一账号），后面的存取款和互转没有执行');
    else if (!lost && apiError(RECORD_API)) fail(lost = `交易记录接口失败（${apiError(RECORD_API)}），提交后无法核对，后面的存取款和互转没有执行`);
  };
  /** 一段出错只记下来，后面的段照常跑；测试结束时仍判失败 */
  const keepGoing = async (what: string, fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { fail(`${what}：${errorLine(e)}`, e); }
  };

  let depositChannels: Channel[] = [];
  let withdrawMethods: Withdrawal[] = [];
  let wallets0 = { center: 0, locked: 0 };
  let withdrawBlocked = '';
  const depositOrders: Order[] = [];
  const withdrawOrders: (Order & { channel?: Withdrawal })[] = [];
  const transferOrders: Order[] = [];
  const failures: string[] = [];

  if (ordersArg) {
    for (const [i, item] of ordersArg.split(',').map((x) => x.trim()).filter(Boolean).entries()) {
      const [kind, orderId, method = ''] = item.split(':');
      expect(orderId, `SCENARIO_ORDERS 第 ${i + 1} 项订单号`).toMatch(ORDER_RE);
      const base = { orderId, method, status: '', createdAt: '' };
      if (kind === 'D') depositOrders.push({ ...base, kind: 'deposit', label: `D${depositOrders.length + 1} …${orderId.slice(-9)}`, amount: '¥100.00' });
      else if (kind === 'W') {
        const channel = withdrawalFor(method);
        if (method && !channel) throw new Error('取款订单方式无效，请使用银行卡、支付宝、虚拟币或数字人民币');
        withdrawOrders.push({
          ...base, kind: 'withdraw', channel,
          label: `W${withdrawOrders.length + 1} ${channel?.name ?? '方式待确认'}提现 …${orderId.slice(-9)}`,
          amount: `¥${WITHDRAW_AMOUNT.toFixed(2)}`,
        });
      } else if (kind === 'T') transferOrders.push({ ...base, kind: 'transfer', label: `T${transferOrders.length + 1} 会员互转 …${orderId.slice(-9)}`, amount: '¥200.00' });
      else throw new Error(`SCENARIO_ORDERS 第 ${i + 1} 项要以 D:、W: 或 T: 开头`);
    }
  } else if (verifyOnly) {
    const [nd, nw] = verifyOnly.split(',').map((x) => Number(x) || 0);
    await test.step('V 读前台已有订单', async () => {
      await loginH5(page);
      for (let i = 0; i < nd; i++) {
        const o = await latestRecord(page, 'deposit', `D${i + 1}`, i);
        o.label = `D${i + 1} ${o.method}`;
        expect(o.orderId, `${o.label} 订单号`).toMatch(ORDER_RE);
        depositOrders.push(o);
      }
      for (let i = 0; i < nw; i++) {
        const o = await latestRecord(page, 'withdraw', `W${i + 1}`, i);
        const channel = withdrawalFor(o.method);
        o.label = `W${i + 1} ${channel?.name ?? '方式待确认'}提现`;
        expect(o.orderId, `${o.label} 订单号`).toMatch(ORDER_RE);
        withdrawOrders.push({ ...o, channel });
      }
    });
  }

  if (!verifyOnly) await test.step('S0 登录与准备', async () => {
    await loginH5(page);
    done('S0', '登录成功');
    if (transferOnly) return;
    await keepGoing('S0 读余额', async () => void (wallets0 = await readWallets(page)));
    const walletsRead = !failures.length;

    if (!withdrawOnly) await keepGoing('S1 读存款渠道', async () => {
      await openDeposit(page);
      const all: Channel[] = [];
      const missing: string[] = [];
      for (const names of DEPOSIT_TABS) {
        const tab = await findTab(page, names);
        if (tab) all.push(...(await readChannels(page, tab)));
        else missing.push(names.join(' / '));
      }
      if (missing.length) {
        reportProblem(testInfo, '告警', `S1 存款页没有显示：${missing.join('、')}，已跳过`);
        await checkpointShot(page, testInfo, 'CP1 存款页缺少标签');
      }
      const eligible = all.filter((c) => c.min <= DEPOSIT_AMOUNT && DEPOSIT_AMOUNT <= c.max);
      if (eligible.length < 2) testInfo.annotations.push({ type: eligible.length ? '存款渠道不足' : 'S1 BLOCKED', description: `限额包含 100 的存款渠道只有 ${eligible.length} 个` });
      depositChannels = eligible.length < 2 ? eligible : pick(eligible, rand);
      testInfo.annotations.push({ type: '存款渠道', description: depositChannels.map((c) => `${c.tab}/${c.name}`).join('、') });
    });
    if (depositOnly) return;

    await keepGoing('S2 打开取款页', async () => {
      await gotoReady(page, 'zh/mine/withdrawal', () => page.getByRole('button', { name: '立即提现' }).first().waitFor({ timeout: 75_000 }));
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {}); // 入口可能比按钮晚出现
      const available: Withdrawal[] = [];
      for (const method of withdrawOnly ?? WITHDRAWALS) {
        if (await visibleTab(page, method)) available.push(method);
        else testInfo.annotations.push({
          type: withdrawOnly ? 'S2 BLOCKED' : '取款入口未显示',
          description: `${method.name}提现未找到唯一可见入口`,
        });
      }
      let chosen = withdrawOnly || available.length < 2 ? available : pick(available, rand);
      const left = (await page.locator('body').innerText()).match(/今日可提现次数\s*\n?\s*(\d+)\/(\d+)次/);

      // CP0-1、CP0-2：余额或次数不够时能取几笔取几笔，取不了的记 BLOCKED，不算失败
      await checkpointShot(page, testInfo, 'CP0 取款页');
      // 互转要求 90 天内有已完成的银行卡提现。没有又没抽到银行卡时，换掉最后一种，否则互转必然被挡
      const bank = available.find((m) => m.name === '银行卡');
      const needBank = !withdrawOnly && !!bank && !(await hasCompletedBankWithdraw(page, 15_000));
      if (needBank && !chosen.includes(bank!)) chosen = [...chosen.slice(0, -1), bank!];

      if (!chosen.length) withdrawBlocked = withApi('没有可用的提现方式');
      else if (!walletsRead) withdrawBlocked = '没读到钱包余额，无法核对取款';
      else {
        const { run, skipped } = affordable(chosen, wallets0.center, left ? Number(left[1]) : Infinity, needBank);
        if (!dryRun) chosen = run; // 预演仍检查全部方式的表单
        if (!run.length) withdrawBlocked = skipped;
        else if (skipped) testInfo.annotations.push({ type: 'S2 BLOCKED', description: skipped });
      }
      withdrawMethods = chosen;

      testInfo.annotations.push(
        { type: '提现可用次数', description: left ? `${left[1]}/${left[2]}` : '页面未识别' },
        { type: '取款方式', description: chosen.map((w) => w.name + '提现').join('、') },
        { type: '初始余额', description: walletsRead ? `中心钱包 ${wallets0.center.toFixed(2)}，锁定钱包 ${wallets0.locked.toFixed(2)}` : '没读到' },
      );
    });
  });

  if (!verifyOnly && !transferOnly && !withdrawOnly) await test.step('S1 存款', async () => {
    for (const [i, ch] of depositChannels.entries()) {
      if (lost) return;
      const label = `D${i + 1} ${ch.tab}/${ch.name}`;
      let tip = '';
      try {
        await openDeposit(page);
        await page.getByText(ch.tab, { exact: true }).click();
        await page.waitForTimeout(1_000);
        const tile = page.getByText(ch.name, { exact: true }).first();
        if (ch.pageIndex > 0 && !(await tile.isVisible().catch(() => false))) {
          // 渠道在轮播的后几页：先点对应分页圆点（Swiper 标准类名）
          await page.locator('.swiper').first().locator('xpath=..').locator('.swiper-pagination-bullet').nth(ch.pageIndex).click();
          await page.waitForTimeout(500);
        }
        await tile.click();
        await chooseAmount(page, DEPOSIT_AMOUNT);
        if (dryRun) {
          await expect(page.getByRole('button', { name: /^立即充值/ }).first(), `${label} 立即充值可点`).toBeEnabled();
          await checkpointShot(page, testInfo, `DRY ${label}`);
          testInfo.annotations.push({ type: 'DRY 存款', description: `${label}：已选渠道、金额 100，未提交` });
          continue;
        }

        const submittedAt = Date.now();
        console.log(`[提交] ${label}：金额 ${DEPOSIT_AMOUNT}，之后中断须先查记录，不要直接重跑`);
        tip = await submitDeposit(page);
        if (tip) console.log(`[提示] ${label}：${tip}`);

        const order = await latestRecord(page, 'deposit', label, 0, submittedAt);
        // CP1-1 新订单
        expect(toTime(order.createdAt), `${label} 最新记录不是本次提交`).toBeGreaterThanOrEqual(Math.floor(submittedAt / 1000) * 1000 - 5_000);
        expect(depositOrders.map((o) => o.orderId)).not.toContain(order.orderId);
        // CP1-2 订单号
        expect(order.orderId, `${label} 订单号`).toMatch(ORDER_RE);
        // CP1-3 金额、渠道
        expect(order.amount.replace(/\s/g, ''), `${label} 充值金额`).toBe('¥100.00');
        // 充值方式和渠道名没有固定对应（「GoPay」记成「GOPAY数字币-代收」，「银联YT」记成「支付宝YT银联」，2026-12-12 实跑），
        // 只记录；S3 会核对后台收款方式与前台记录一致
        testInfo.annotations.push({ type: '充值方式', description: `${label} → ${order.method}` });
        depositOrders.push(order);
        console.log(`[订单] ${label}=${order.orderId}`);
        await checkpointShot(page, testInfo, `CP1 ${label}`);
      } catch (e) {
        // 弹窗兜底第 3 层：只说明挡路的弹窗，不重试（重试可能重复提交订单）
        const blocker = await describeBlocker(page, e);
        fail(`${label}：${errorLine(e)}${tip ? `｜充值时${tip}` : ''}${blocker ? `｜${blocker}` : ''}`, e);
        await checkpointShot(page, testInfo, `FAIL ${label}`);
        await checkLogin();
      }
    }
    if (depositChannels.length) done('S1', numbers(depositOrders));
  });

  if (!verifyOnly && !transferOnly && !depositOnly) await test.step('S2 取款', async () => {
    if (lost) return reportProblem(testInfo, 'BLOCKED', `S2 ${lost}`);
    if (withdrawBlocked) {
      testInfo.annotations.push({ type: 'S2 BLOCKED', description: withdrawBlocked });
      // 预演仍可检查收款区和表单，但始终停在提交前。
      if (!dryRun) return;
    }
    for (const [i, method] of withdrawMethods.entries()) {
      if (lost) return;
      const label = `W${i + 1} ${method.name}提现`;
      try {
        await gotoReady(page, 'zh/mine/withdrawal', () => page.getByRole('button', { name: '立即提现' }).first().waitFor({ timeout: 75_000 }));
        const result = await prepareWithdrawal(page, method, dryRun);
        if (result.blocked) {
          testInfo.annotations.push({ type: 'S2 BLOCKED', description: `${label}：${result.blocked}` });
          await checkpointShot(page, testInfo, `BLOCKED ${label}`);
          continue;
        }
        if (result.preview) {
          await checkpointShot(page, testInfo, `DRY ${label}`);
          testInfo.annotations.push({ type: 'DRY 取款', description: `${label}：已选方式、金额 ${WITHDRAW_AMOUNT}，未提交` });
          continue;
        }
        const pay = result.pay;
        if (!pay || dryRun) throw new Error('没有确认支付金额，停止提现');
        const submittedAt = Date.now();
        console.log(`[提交] ${label}：金额 ${WITHDRAW_AMOUNT}，之后中断须先查记录，不要直接重跑`);
        await pay.getByRole('textbox').fill(members.secret('PAY_PASSWORD'));
        // CP2-0 提现提交通知是瞬时提示，没捕获到不代表提交失败，记「不稳定」后继续查订单
        // （2026-12-12 实跑：两笔都已提交，页面直接跳到提现详情，10 秒内没有通知）
        const notice = page.getByText(`提现¥${WITHDRAW_AMOUNT}.0申请已提交，请等待审核处理～`);
        if (await notice.waitFor({ timeout: 10_000 }).then(() => true).catch(() => false)) await checkpointShot(page, testInfo, `CP2-0 ${label}`);
        else testInfo.annotations.push({ type: '不稳定（瞬时提示未捕获）', description: `${label} CP2-0 提现提交通知` });
        await expect(pay, `${label} 支付密码弹层未关闭`).toBeHidden({ timeout: 120_000 });

        const order = await latestRecord(page, 'withdraw', label, 0, submittedAt);
        // CP2-1 新订单
        expect(toTime(order.createdAt), `${label} 最新记录不是本次提交`).toBeGreaterThanOrEqual(Math.floor(submittedAt / 1000) * 1000 - 5_000);
        expect(withdrawOrders.map((o) => o.orderId)).not.toContain(order.orderId);
        // CP2-2 订单号
        expect(order.orderId, `${label} 订单号`).toMatch(ORDER_RE);
        // 先保存本轮唯一新单。方式或状态不符时仍需查后台，不能重提。
        withdrawOrders.push({ ...order, channel: method });
        console.log(`[订单] ${label}=${order.orderId}`);
        expect.soft(order.amount.replace(/\s/g, ''), `${label} 提现金额`).toBe(`¥${WITHDRAW_AMOUNT.toFixed(2)}`);
        const match = checkMethod(method, order.method, false);
        expect.soft(match, `${label} 提现方式`).toBe('匹配');
        testInfo.annotations.push({
          type: '取款详情', description: `${label} 方式「${withdrawalText(order.method)}」状态「${withdrawalText(order.status)}」`,
        });
        expect.soft(order.status, `${label} 状态`).toBe('处理中');
        await checkpointShot(page, testInfo, `CP2 ${label}`);
      } catch (e) {
        // 弹窗兜底第 3 层：只说明挡路的弹窗，不重试（重试可能重复提交订单）
        const blocker = await describeBlocker(page, e);
        fail(`${label}：${errorLine(e)}${blocker ? `｜${blocker}` : ''}`, e);
        await checkpointShot(page, testInfo, `FAIL ${label}`);
        await checkLogin();
      }
    }
    if (withdrawMethods.length) done('S2', numbers(withdrawOrders));
    if (lost) return;
    // CP2-4：中心钱包减少、锁定钱包增加 200 × 成功笔数（答复 #2 已确认）
    const w = await readWallets(page).catch((e) => void fail(`CP2-4 取款后余额：${errorLine(e)}`, e));
    if (!w) return; // 不中断后台核对，也不盖住各笔的失败原因（2026-12-12 UAT 实跑）
    const moved = WITHDRAW_AMOUNT * withdrawOrders.length;
    testInfo.annotations.push({ type: '取款后余额', description: `中心钱包 ${w.center.toFixed(2)}，锁定钱包 ${w.locked.toFixed(2)}` });
    // 软断言：不中断后台核对，也不盖住各笔的失败原因（2026-12-12 实跑）
    expect.soft(w.center, 'CP2-4 中心钱包').toBeCloseTo(wallets0.center - moved, 2);
    expect.soft(w.locked, 'CP2-4 锁定钱包').toBeCloseTo(wallets0.locked + moved, 2);
    await checkpointShot(page, testInfo, 'CP2-4 我的页余额');
  });

  let adminPage: Page | null = null;
  /** 后台只登录一次，S3、S4、S6 共用 */
  const openAdmin = async (): Promise<Page> => {
    if (adminPage) return adminPage;
    const admin = await newAdminPage(browser);
    await test.step('后台登录', async () => {
      // UAT、SIT 查单和完整流程使用相同的后台登录策略。其他环境保留只核对模式的人工输入。
      try {
        await loginAdmin(admin, { manualCaptcha: verifyOnly && !preferAdminOcr() ? true : undefined, manualFallback: !headless });
      } catch (e) {
        await checkpointShot(admin, testInfo, 'FAIL 后台登录');
        throw e;
      }
    });
    return (adminPage = admin);
  };

  // 后台登录或核对出错时，互转照常跑；提交过的订单可按订单号另外查
  if (!frontOnly && depositOrders.length + withdrawOrders.length > 0) await keepGoing('后台核对', async () => {
    const admin = await openAdmin();
    if (depositOrders.length) await keepGoing('S3 后台核对存款', () => test.step('S3 后台核对存款订单', async () => {
      const frame = await adminFrame(admin, /^存款\(\d+\)$/, '收款方式');
      const headers = await adminHeaders(frame, '收款方式');
      testInfo.annotations.push({ type: '后台存款表头', description: headers.join(' | ') });
      const col = (name: string) => headers.indexOf(name.replace(/\s+/g, ''));
      for (const o of depositOrders) {
        const { total, cells } = await adminRow(frame, o.orderId);
        expect.soft(total, `CP3-1 ${o.label}`).toBe('共1页1条');
        expect.soft(cells[col('订单号')], `CP3-2 ${o.label}`).toBe(o.orderId.slice(-9));
        expect.soft(cells[col('登录名-姓名-等级')], `CP3-3 ${o.label} 登录名`).toMatch(new RegExp(`^${members.payer}-`));
        expect.soft(money(cells[col('存款金额')]), `CP3-3 ${o.label} 金额`).toBe(money(o.amount)); // 后台显示 $100.00（2026-12-10 实测），只比数字
        if (o.method) expect.soft(cells[col('收款方式')], `CP3-3 ${o.label} 收款方式`).toBe(o.method);
        testInfo.annotations.push({ type: `后台 ${o.label}`, description: cells.join(' | ').slice(0, 300) });
      }
      await checkpointShot(admin, testInfo, 'CP3 后台存款信息');
      done('S3', `后台查到 ${numbers(depositOrders)}`);
    }));

    if (withdrawOrders.length) await keepGoing('S4 后台核对取款', () => test.step('S4 后台核对取款订单', async () => {
      const frame = await adminFrame(admin, /^取款\(\d+\)$/, '取款方式');
      const headers = await adminHeaders(frame, '取款方式');
      testInfo.annotations.push({ type: '后台取款表头', description: headers.join(' | ') });
      const col = (name: string) => headers.indexOf(name.replace(/\s+/g, ''));
      for (const o of withdrawOrders) {
        const { total, cells } = await adminRow(frame, o.orderId);
        expect.soft(total, `CP4-1 ${o.label}`).toBe('共1页1条');
        expect.soft(cells[col('订单号')], `CP4-2 ${o.label}`).toBe(o.orderId.slice(-9));
        expect.soft(cells[col('登录名-姓名-等级')].replace(/\s/g, ''), `CP4-3 ${o.label} 登录名`).toMatch(new RegExp(`^${members.payer}-`));
        const amount = money(cells[col('取款金额')]);
        expect.soft(amount, `CP4-3 ${o.label} 有效金额`).not.toBe('无金额');
        expect.soft(amount, `CP4-3 ${o.label} 金额`).toBe(money(o.amount));
        const actual = cells[col('取款方式')] ?? '';
        const status = cells[col('状态')] ?? '';
        const match = checkMethod(o.channel, actual, true);
        expect.soft(match, `CP4-3 ${o.label} 取款方式`).not.toBe('不符');
        if (match === '待确认') testInfo.annotations.push({ type: 'CP4-3 待确认', description: `${o.label} 前后台方式及状态待核实` });
        if (o.status === '处理中') expect.soft(status, `CP4-3 ${o.label} 状态`).toBe('待审核');
        testInfo.annotations.push({
          type: `后台 ${o.label}`,
          description: `…${o.orderId.slice(-9)} | ${amount} | ${withdrawalText(actual)} | ${withdrawalText(status)}`,
        });
      }
      await checkpointShot(admin, testInfo, 'CP4 后台取款信息');
      done('S4', `后台查到 ${numbers(withdrawOrders)}`);
    }));
  });

  // 放在后台核对之后：S4 要求提现单仍是「待审核」，而互转要求银行卡提现已完成
  if (!verifyOnly && !withdrawOnly && !depositOnly) await test.step('S5 会员互转', async () => {
    if (lost) return reportProblem(testInfo, 'BLOCKED', `S5 ${lost}`);
    const label = 'T1 会员互转';
    const payee = members.payee!; // beforeEach 已检查
    const blocked = (reason: string) => testInfo.annotations.push({ type: 'S5 BLOCKED', description: reason });
    try {
      // CP5-0 前置
      let ready = await hasCompletedBankWithdraw(page);
      const bank = withdrawOrders.find((o) => o.channel?.name === '银行卡' && o.method === '银行卡');
      if (!ready && bank && !frontOnly) { // 生产不等审核：通过后可能真的出款
        console.log(`[等待] 互转前置：请在后台审核通过银行卡提现单 …${bank.orderId.slice(-9)}（最多等 10 分钟）`);
        const deadline = Date.now() + 10 * 60_000;
        while (!ready && Date.now() < deadline) ready = await hasCompletedBankWithdraw(page, 15_000); // 状态不会自己更新，重新打开页面才能看到审核结果
      }
      if (!ready) return void blocked(withApi('付款会员近 90 天没有已完成的银行卡提现，不能互转' + (frontOnly ? '' : '；请先提现并在后台审核通过')));
      const before = await readWallets(page);
      if (before.center < TRANSFER_AMOUNT) return void blocked(frontOnly ? '付款会员余额不足' : '余额不足，请在后台给付款会员补余额');

      const to = page.getByRole('textbox', { name: '请输入转入账号' });
      // 余额没加载完就点「提交」，页面没有任何反应（2026-12-12 实跑失败，随后复现）
      await gotoReady(page, 'zh/mine/memberTransfer', () =>
        expect(page.getByText(`余额：${before.center.toFixed(2)}`).first(), `${label} 互转页余额未加载`).toBeVisible({ timeout: 75_000 }),
      );
      await to.fill(payee);
      await page.getByRole('textbox', { name: '请输入转入金额' }).fill(String(TRANSFER_AMOUNT));
      const submit = page.getByRole('button', { name: '提交', exact: true });
      await expect(submit, `${label} 提交可点`).toBeEnabled();
      await submit.click(); // 只打开身份确认弹层，输完支付密码才真正提交
      const identity = page.locator('section').filter({ hasText: '请输入账号前4位，确认对方的身份信息' });
      await identity.getByRole('textbox').fill(payee.slice(0, 4));
      await identity.getByRole('button', { name: '确认', exact: true }).click();
      const pay = page.locator('section').filter({ hasText: `互转金额${TRANSFER_AMOUNT.toFixed(2)}` });
      await pay.getByRole('textbox').waitFor({ timeout: 30_000 });
      if (dryRun) {
        await checkpointShot(page, testInfo, `DRY ${label}`);
        testInfo.annotations.push({ type: 'DRY 互转', description: `前置满足，已到支付密码弹层、金额 ${TRANSFER_AMOUNT}，未输密码、未提交` });
        done('S5', '');
        return;
      }
      const submittedAt = Date.now();
      console.log(`[提交] ${label}：开始输入支付密码，之后中断须先查交易记录，不要直接重跑`);
      await pay.getByRole('textbox').fill(members.secret('PAY_PASSWORD'));
      await expect(pay, `${label} 支付密码弹层未关闭`).toBeHidden({ timeout: 120_000 });

      const order = await latestRecord(page, 'transfer', label, 0, submittedAt);
      console.log(`[订单] ${label}=${order.orderId}`);
      // CP5-1 新订单；CP5-2 订单号；CP5-3 金额、收款账号
      expect(toTime(order.createdAt), `${label} 最新记录不是本次提交`).toBeGreaterThanOrEqual(Math.floor(submittedAt / 1000) * 1000 - 5_000);
      expect(order.orderId, `${label} 订单号`).toMatch(ORDER_RE);
      expect(money(order.amount), `${label} 转出金额`).toBe(TRANSFER_AMOUNT.toFixed(2));
      expect(order.method, `${label} 收款账号`).toBe(`转给${payee.slice(0, 2)}***${payee.slice(-2)}`);
      transferOrders.push(order);
      testInfo.annotations.push({ type: '互转订单', description: `${label}=${order.orderId}，状态「${order.status}」` });
      await checkpointShot(page, testInfo, `CP5 ${label}`);
      done('S5', numbers([order]));
      const after = await readWallets(page);
      testInfo.annotations.push(
        { type: '互转后余额', description: `中心钱包 ${before.center.toFixed(2)} → ${after.center.toFixed(2)}，锁定钱包 ${before.locked.toFixed(2)} → ${after.locked.toFixed(2)}` },
      );
      // 状态和余额只记录不断言：互转只要求提交到后台、订单号能核实（答复 #7）
    } catch (e) {
      // 不重试（重试可能重复提交互转）
      const blocker = await describeBlocker(page, e);
      fail(`${label}：${errorLine(e)}${blocker ? `｜${blocker}` : ''}`, e);
      await checkpointShot(page, testInfo, `FAIL ${label}`);
    }
  });

  if (!frontOnly && transferOrders.length) await keepGoing('S6 后台核对互转', async () => {
    const admin = await openAdmin();
    await test.step('S6 后台核对互转订单', async () => {
      // 互转单在「取款」列表里（2026-12-12 测试人员录制）
      const frame = await adminFrame(admin, /^取款\(\d+\)$/, '取款方式');
      const headers = await adminHeaders(frame, '取款方式');
      const col = (name: string) => headers.indexOf(name);
      for (const o of transferOrders) {
        const { total, cells } = await adminRow(frame, o.orderId);
        expect.soft(total, `CP6-1 ${o.label}`).toBe('共1页1条');
        expect.soft(cells[col('订单号')], `CP6-2 ${o.label}`).toBe(o.orderId.slice(-9));
        expect.soft(cells[col('登录名-姓名-等级')].replace(/\s/g, ''), `CP6-3 ${o.label} 登录名`).toMatch(new RegExp(`^${members.payer}-`));
        expect.soft(money(cells[col('取款金额')]), `CP6-3 ${o.label} 金额`).toBe(money(o.amount));
        expect.soft(cells[col('取款方式')], `CP6-3 ${o.label} 取款方式`).toBe('会员互转');
        expect.soft(cells[col('取款信息')], `CP6-3 ${o.label} 收款会员`).toBe(`转给会员:${members.payee}`);
        // 状态只记录不断言（答复 #7）
        testInfo.annotations.push({ type: `状态 ${o.label}`, description: `前台「${o.status || '未读'}」/ 后台「${cells[col('状态')]}」` });
        testInfo.annotations.push({ type: `后台 ${o.label}`, description: cells.join(' | ').slice(0, 300) });
      }
      await checkpointShot(admin, testInfo, 'CP6 后台互转信息');
      done('S6', `后台查到 ${numbers(transferOrders)}`);
    });
  });
  await (adminPage as Page | null)?.context().close();

  testInfo.annotations.push(
    { type: '存款订单', description: depositOrders.map((o) => `${o.label}=${o.orderId}`).join('；') || '无' },
    { type: '取款订单', description: withdrawOrders.map((o) => `${o.label}=${o.orderId}`).join('；') || '无' },
  );
  const pops = popupLog(page).filter((e) => e.layer === 2);
  if (pops.length) testInfo.annotations.push({ type: '未登记弹窗（请登记到 _lib/popups.ts）', description: pops.map((e) => `${e.name} → ${e.action}`).join('；') });
  // 给机器人转述：哪些没做、为什么
  for (const a of [...testInfo.annotations]) if (/BLOCKED|取款入口未显示|存款渠道不足/.test(a.type)) {
    console.log(`[阻塞] ${a.type.replace(' BLOCKED', '')}：${a.description}`);
    if (!a.type.includes('BLOCKED')) reportProblem(testInfo, 'BLOCKED', `${a.type === '存款渠道不足' ? 'S1' : 'S2'} ${a.description}`);
  }
  console.log(`[汇总] 已提交：存款 ${depositOrders.length} 笔，取款 ${withdrawOrders.length} 笔，互转 ${transferOrders.length} 笔`);
  expect(failures, '失败的笔').toEqual([]);
});
