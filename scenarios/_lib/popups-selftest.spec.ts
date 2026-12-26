// 弹窗兜底自检：离线页面，不访问任何环境。改了 popups.ts 后跑一次：
//
//   npx playwright test --config scenarios/playwright.config.ts "scenarios/_lib/popups-selftest.spec.ts" --project=h5
//
// 核心是安全约束：该关的关，不该碰的（页面自身的 ×、选择器、表单弹窗、只有「确定」的弹窗）一律不碰。
import { expect, test, type Page } from '@playwright/test';
import { describeBlocker, dismissPopups, dismissUnknownPopups, installPopupGuard, openHomeAuth, popupLog, recoverFromPopup } from './popups';

const BACKDROP = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:10';
const DIALOG = 'position:fixed;left:5%;right:5%;top:30%;height:30%;background:#fff;z-index:11';

async function setup(page: Page, body: string): Promise<void> {
  await page.setContent(`<html><body style="margin:0"><main style="height:2000px">
    <button id="target" style="margin-top:60%;width:100%;height:60px" onclick="window.clicked=true">目标按钮</button></main>
    ${body}
    <script>window.log=[];document.addEventListener('click',e=>window.log.push((e.target.textContent||e.target.className||'').trim()),true)</script>
  </body></html>`);
}
const clicks = (page: Page) => page.evaluate(() => (window as unknown as { log: string[] }).log);

const HOME = 'https://popup.invalid/zh/';

// 路由完全由本地 HTML 应答。两个弹窗都有“关闭”，页面上也有同名按钮。
async function mockHome(page: Page, layer: '过期' | '公告' | '仅过期', extra = '') {
  const expired = `<div class="global-overlay" style="${BACKDROP};z-index:${layer === '过期' ? 12 : 10}">
    <button aria-label="关闭" onclick="this.parentElement.remove()">关闭过期提示</button>
    <div><p>登录已过期</p><button>重新登录</button><button>联系客服</button>${extra}</div>
  </div>`;
  const notice = `<section role="dialog" style="${BACKDROP};z-index:${layer === '公告' ? 12 : 10}">
    <b>重要提醒</b><button aria-label="关闭">关闭公告</button><button onclick="this.parentElement.remove()">我知道了</button>
  </section>`;
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
    <button>登录</button><button>注册</button>${expired}${layer === '仅过期' ? '' : notice}
    <button>关闭</button><button>我知道了</button>
    <script>window.log=[];document.addEventListener('click',e=>window.log.push(e.target.textContent),true)</script>` }));
  await installPopupGuard(page);
}

test.describe('生产入口自动跳转', () => {
  const old = { TESTENV_PRODUCTION: process.env.TESTENV_PRODUCTION, TESTENV_H5_URL: process.env.TESTENV_H5_URL };
  test.beforeEach(async ({ page }) => {
    Object.assign(process.env, { TESTENV_PRODUCTION: 'true', TESTENV_H5_URL: 'https://entry.invalid' });
    await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: new URL(route.request().url()).host === 'entry.invalid' ? '100% <button>点击跳转</button><script>setTimeout(()=>location.href="https://real.invalid/",500)</script>'
        : new URL(route.request().url()).host === 'stuck.invalid' ? '<button>Login</button><button>Register</button>'
          : new URL(route.request().url()).host === 'real.invalid' && new URL(route.request().url()).pathname !== '/' ? '<button>Login</button><button>Register</button>'
            : '重要提醒 <button onclick="window.clicked=location.href">注册</button>' }));
  });
  test.afterEach(() => { for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });

  test('跟到真正的首页，之后都用实际域名', async ({ page }) => {
    await openHomeAuth(page, 'https://entry.invalid/zh/', '注册');
    expect(await page.evaluate('window.clicked')).toBe('https://real.invalid/');
    expect(process.env.TESTENV_H5_URL).toBe('https://real.invalid');
  });

  test('首页带着登录过期提示时，先关闭再点入口', async ({ page }) => {
    await mockHome(page, '过期');
    await openHomeAuth(page, HOME, '注册', 5_000);
    expect(await clicks(page)).toEqual(['关闭过期提示', '我知道了', '注册']);
  });

  test('一直没有登录、注册按钮时说明停在哪个域名，不改地址', async ({ page }) => {
    await expect(openHomeAuth(page, 'https://stuck.invalid/zh/', '注册', 500)).rejects.toThrow(/停在 stuck\.invalid/);
    expect(process.env.TESTENV_H5_URL).toBe('https://entry.invalid');
  });

  test('SIT、UAT 不跟跳转', async ({ page }) => {
    delete process.env.TESTENV_PRODUCTION;
    await openHomeAuth(page, 'https://uat.invalid/zh/', '注册');
    expect(await page.evaluate('window.clicked')).toBe('https://uat.invalid/zh/');
    expect(process.env.TESTENV_H5_URL).toBe('https://entry.invalid');
  });
});

test.describe('首页登录过期提示', () => {
  for (const entry of ['登录', '注册'] as const) {
    test(`${entry}入口只关闭各自弹窗内的按钮`, async ({ page }) => {
      await mockHome(page, entry === '登录' ? '过期' : '公告');
      await openHomeAuth(page, HOME, entry);
      const order = ['关闭过期提示', '我知道了'];
      expect(await clicks(page)).toEqual([...(entry === '登录' ? order : order.reverse()), entry]);
      expect(popupLog(page).filter((e) => e.name === '登录已过期')).toHaveLength(1);
    });
  }

  test('入口先出现时等待延迟加载的过期提示，先关闭再打开表单', async ({ page }) => {
    await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
      <button onclick="window.log.push('登录')">登录</button>
      <div hidden id="late" class="global-overlay" style="${BACKDROP}">
        <section role="dialog"><p>登录已过期</p><button onclick="window.log.push('关闭');late.remove()">关闭</button></section>
      </div>
      <script>window.log=[];setTimeout(()=>late.hidden=false,600)</script>` }));
    await installPopupGuard(page);
    await openHomeAuth(page, HOME, '登录');
    expect(await clicks(page)).toEqual(['关闭', '登录']);
  });

  test('只有过期提示时不碰页面上的同名按钮', async ({ page }) => {
    await mockHome(page, '仅过期');
    await openHomeAuth(page, HOME, '登录');
    expect(await clicks(page)).toEqual(['关闭过期提示', '登录']);
    expect(test.info().annotations.some((a) => a.type === '首页已关闭会话过期提示')).toBe(true);
  });

  test('含输入框时不点关闭，也不按未知弹窗恢复', async ({ page }) => {
    page.setDefaultTimeout(1_500);
    await mockHome(page, '过期', '<input type="password">');
    await expect(openHomeAuth(page, HOME, '登录')).rejects.toThrow(/输入框/);
    expect(await recoverFromPopup(page)).toBe(false);
    expect(await clicks(page)).toEqual([]);
  });

  test('进入表单后即使仍在首页，也保留新出现的过期提示', async ({ page }) => {
    await mockHome(page, '过期');
    await openHomeAuth(page, HOME, '登录');
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend',
      '<section role="dialog" style="position:fixed;inset:0"><p>登录已过期</p><button>关闭</button></section>'));
    await expect(dismissPopups(page)).rejects.toThrow(/会话失效/);
    await expect(page.getByRole('button', { name: '注册' }).click({ timeout: 500 })).rejects.toThrow(/登录已过期/);
    expect(await recoverFromPopup(page)).toBe(false);
    expect(await clicks(page)).toEqual(['关闭过期提示', '我知道了', '登录']);
  });

  test('非首页不自动关闭登录过期提示', async ({ page }) => {
    page.setDefaultTimeout(1_500);
    await mockHome(page, '过期');
    await expect(openHomeAuth(page, HOME + 'mine/', '登录')).rejects.toThrow(/会话失效/);
    expect(await clicks(page)).toEqual([]);
  });
});

test.describe('弹窗兜底', () => {
  test('第 2 层：关掉带遮罩的未登记弹窗，只点否定按钮', async ({ page }) => {
    await setup(
      page,
      `<div id="m" style="${BACKDROP}"></div><div id="d" style="${DIALOG}">限时活动 卡号 6222000011112222 <button onclick="d.remove();m.remove()">立即参与</button><button onclick="d.remove();m.remove()">我知道了</button></div>`,
    );
    const closed = await dismissUnknownPopups(page);
    expect(closed).toHaveLength(1);
    expect(closed[0]).toContain('…2222'); // 长数字已脱敏
    expect(closed[0]).not.toContain('6222000011112222');
    expect(await clicks(page)).toEqual(['我知道了']);
    await page.locator('#target').click({ timeout: 2_000 });
    expect(popupLog(page).some((e) => e.layer === 2)).toBe(true);
  });

  test('不碰：无遮罩的全屏页面（右上角 × 是页面自己的）', async ({ page }) => {
    await setup(
      page,
      `<div style="position:fixed;inset:0;background:#fff;z-index:5">添加银行卡 <span class="nav-close" style="display:inline-block;width:20px;height:20px"></span><button>取消</button></div>`,
    );
    expect(await dismissUnknownPopups(page)).toEqual([]);
    expect(await clicks(page)).toEqual([]);
  });

  test('不碰：脚本打开的选择器（含「完成」）', async ({ page }) => {
    await setup(page, `<div style="${BACKDROP}"></div><div style="${DIALOG}"><button>取消</button><button>完成</button>中国银行</div>`);
    expect(await dismissUnknownPopups(page)).toEqual([]);
    expect(await clicks(page)).toEqual([]);
  });

  test('不碰：含输入框的弹窗', async ({ page }) => {
    await setup(page, `<div style="${BACKDROP}"></div><div style="${DIALOG}">请输入支付密码 <input type="password"><button>取消</button></div>`);
    expect(await dismissUnknownPopups(page)).toEqual([]);
    expect(await clicks(page)).toEqual([]);
  });

  test('不碰：只有肯定按钮的弹窗，第 3 层说明挡路原因', async ({ page }) => {
    await setup(page, `<div style="${BACKDROP}"></div><div style="${DIALOG}">确认提交订单？<button>确定</button><button>前往</button></div>`);
    expect(await dismissUnknownPopups(page)).toEqual([]);
    expect(await clicks(page)).toEqual([]);
    const err = await page.locator('#target').click({ timeout: 1_500 }).then(() => null, (e: Error) => e);
    expect(err).not.toBeNull();
    const why = await describeBlocker(page, err);
    expect(why).toContain('确认提交订单');
    expect(why).toContain('找不到关闭按钮');
  });

  test('第 1 层：已登记弹窗在操作前自动关闭；入口清扫同样生效', async ({ page }) => {
    await setup(
      page,
      `<div id="m" style="${BACKDROP}"></div><div id="d" style="${DIALOG}"><b>开启微软令牌</b> <span onclick="d.remove();m.remove()">下次再说</span></div>`,
    );
    await installPopupGuard(page);
    await page.locator('#target').click({ timeout: 5_000 });
    expect(await page.evaluate(() => (window as unknown as { clicked?: boolean }).clicked)).toBe(true);
    expect(popupLog(page)[0]).toMatchObject({ layer: 1, name: '开启微软令牌' });

    await setup(page, `<div id="m" style="${BACKDROP}"></div><div id="d" style="${DIALOG}"><b>新手指引</b> <a onclick="d.remove();m.remove()">跳过</a></div>`);
    await dismissPopups(page);
    expect(await page.locator('#d').count()).toBe(0);
  });

  test('第 1 层：登记的关闭文字找不到时不卡住（不无限等弹窗消失）', async ({ page }) => {
    await setup(page, `<div style="position:fixed;top:0;left:0;right:0;height:40px;background:#fff"><b>重要提醒</b></div>`);
    await installPopupGuard(page);
    await page.locator('#target').click({ timeout: 10_000 });
    expect(await page.evaluate(() => (window as unknown as { clicked?: boolean }).clicked)).toBe(true);
    expect(popupLog(page).at(-1)?.action).toContain('请核对登记表');
  });
});
