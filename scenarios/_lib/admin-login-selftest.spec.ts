// 后台登录离线自测：页面与表单提交全部本机拦截，不连任何环境。
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { adminSession, loginAdmin, preflightAdminOcr } from './admin-login';

const url = 'http://admin.mock.invalid/';
const vars = { TESTENV_ADMIN_URL: url, TESTENV_ACCOUNTS_ADMIN_USERNAME: 'mock', TESTENV_ACCOUNTS_ADMIN_PASSWORD: 'mock' };
const flags = ['ADMIN_SESSION_ONLY', 'ADMIN_MANUAL_CAPTCHA', 'ADMIN_MANUAL_WINDOW', 'CAIO_TEST_BROWSER_ENDPOINT',
  'TESTENV_NAME', 'AI_TEST_ENV', 'TESTENV_PRODUCTION', 'AI_TEST_PRODUCTION',
  'TESTENV_ACCOUNTS_ADMIN_TOTP_SECRET', 'TESTENV_ACCOUNTS_ADMIN_KEY_CODE'];
const old = { ...process.env };
test.beforeEach(async ({ page }) => {
  Object.assign(process.env, vars);
  for (const k of flags) delete process.env[k];
  process.env.TESTENV_NAME = 'uat';
  await page.route('**/*', route => route.abort());
  await page.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
    <form onsubmit="document.body.innerHTML = document.querySelector('#code').value === 'ok' ? '<p class=dl-title>后台</p>' : ''; return false">
    <input id="loginName"><input id="password"><input id="code">
    <img alt="验证码" src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='80' height='30'/>">
    <button type="submit">登录</button></form>` }));
});
test.afterEach(() => {
  for (const k of [...Object.keys(vars), ...flags]) if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k];
});

// python 指向不存在的程序，自动识别必然失败
const broken = { storageStatePath: false as const, captcha: { python: 'no-such-python' } };
const human = (page: Page, asked: string[]) => async (text: string) => {
  asked.push(text);
  await page.fill('#code', 'ok');
  await page.click('button');
};

test('自动识别没成功时转人工，人输入后登录成功', async ({ page }) => {
  const asked: string[] = [];
  await loginAdmin(page, { ...broken, manualFallback: true, manualWaitMs: 10_000, onManual: human(page, asked) });
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain('[需要人工]');
  expect(asked[0]).toContain('找不到 Python');
});

test('没有窗口时不转人工，直接报错', async ({ page }) => {
  const asked: string[] = [];
  await expect(loginAdmin(page, { ...broken, manualFallback: false, onManual: human(page, asked) })).rejects.toThrow('找不到 Python');
  expect(asked).toEqual([]);
});

test('转人工后没人输入，到时间报错', async ({ page }) => {
  await expect(loginAdmin(page, { ...broken, manualFallback: true, manualWaitMs: 1_000 })).rejects.toThrow('未检测到登录成功');
});

test('其他非生产环境仍可选择人工', async ({ page }) => {
  process.env.TESTENV_NAME = 'staging';
  process.env.ADMIN_MANUAL_CAPTCHA = '1';
  const asked: string[] = [];
  await loginAdmin(page, { ...broken, onManual: human(page, asked) });
  expect(asked).toHaveLength(1);
});

for (const name of ['uat', 'test', 'sit']) {
  test(name + ' 环境忽略遗留人工开关，识别失败后才转人工', async ({ page }) => {
    process.env.TESTENV_NAME = name;
    process.env.ADMIN_MANUAL_CAPTCHA = '1';
    const asked: string[] = [];
    await loginAdmin(page, { ...broken, manualFallback: true, onManual: human(page, asked) });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('找不到 Python');
  });
}

test('已登录直接复用，不重复识别', async ({ page }) => {
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<div class="dl-title"></div>' }));
  expect(await loginAdmin(page, broken)).toEqual({ alreadyLoggedIn: true, attempts: 0 });
});

test('试玩前预检失败，无头或受管不可接管时进场前阻塞', () => {
  expect(() => preflightAdminOcr({ ...broken, manualFallback: false })).toThrow(/预检失败.*未进场/);
  process.env.CAIO_TEST_BROWSER_ENDPOINT = 'mock';
  expect(() => preflightAdminOcr({ ...broken, manualFallback: true })).toThrow(/找不到 Python.*未进场/);
  process.env.ADMIN_MANUAL_WINDOW = '1';
  expect(() => preflightAdminOcr({ ...broken, manualFallback: true })).not.toThrow();
});

test('生产不执行 OCR 依赖预检', () => {
  process.env.TESTENV_PRODUCTION = 'true';
  expect(() => preflightAdminOcr({ ...broken, manualFallback: false })).not.toThrow();
});

test('受管浏览器未确认可接管，不能仅凭 headed 等人工', async ({ page }) => {
  process.env.CAIO_TEST_BROWSER_ENDPOINT = 'mock';
  process.env.ADMIN_MANUAL_CAPTCHA = '1';
  const asked: string[] = [];
  await expect(loginAdmin(page, { ...broken, manualFallback: true, onManual: human(page, asked) }))
    .rejects.toThrow(/找不到 Python.*没有已确认可接管/);
  expect(asked).toHaveLength(0);
});

test('受管浏览器确认可接管后允许失败转人工，无头模式仍禁止等待', async ({ page }) => {
  process.env.CAIO_TEST_BROWSER_ENDPOINT = 'mock';
  process.env.ADMIN_MANUAL_WINDOW = '1';
  const asked: string[] = [];
  await expect(loginAdmin(page, { ...broken, manualFallback: false, onManual: human(page, asked) }))
    .rejects.toThrow('未等待人工输入');
  await loginAdmin(page, { ...broken, manualFallback: true, onManual: human(page, asked) });
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain('找不到 Python');
});

test('人工接管后只出现锁定提示，登录名未清空也必须立即停', async ({ page }) => {
  const showLock = async () => {
    await page.evaluate(() => { document.body.append('已锁定 private-detail'); });
  };
  await expect(loginAdmin(page, { ...broken, manualFallback: true, manualWaitMs: 3_000, onManual: showLock }))
    .rejects.toThrow(/^\[阻塞\] 后台登录：已锁定，已停止重试$/);
});

test('保存登录态的显式人工入口不走 OCR', async ({ page }) => {
  const asked: string[] = [];
  await loginAdmin(page, { ...broken, manualCaptcha: true, onManual: human(page, asked) });
  expect(asked[0]).toContain('未调用 OCR');
});

test('生产标记优先于环境名，禁止自动识别，保留显式人工入口', async ({ page }) => {
  process.env.TESTENV_PRODUCTION = 'true';
  await expect(loginAdmin(page, { ...broken, manualCaptcha: false })).rejects.toThrow('生产后台禁止自动识别');
  expect(page.url()).toBe('about:blank');
  const asked: string[] = [];
  await loginAdmin(page, { ...broken, manualCaptcha: true, onManual: human(page, asked) });
  expect(asked[0]).toContain('未调用 OCR');
});

test('生产人工入口不可见时不进入人工等待', async ({ page }) => {
  process.env.TESTENV_NAME = 'prod';
  process.env.CAIO_TEST_BROWSER_ENDPOINT = 'mock';
  await expect(loginAdmin(page, { ...broken, manualCaptcha: true, manualFallback: true }))
    .rejects.toThrow('没有已确认可接管');
});

test('团队机器登录依赖缺失时预期阻塞，不转人工，不复用损坏会话', async ({ page }, info) => {
  process.env.ADMIN_SESSION_ONLY = '1';
  expect(() => preflightAdminOcr({ ...broken, manualFallback: false })).toThrow(/找不到 Python/);
  const asked: string[] = [];
  await expect(loginAdmin(page, { ...broken, manualFallback: false, onManual: human(page, asked) })).rejects.toThrow(/找不到 Python/);
  expect(asked).toHaveLength(0);
  const file = info.outputPath('session.json');
  expect(adminSession(file)).toEqual({});
  writeFileSync(file, '{坏');
  expect(adminSession(file)).toEqual({});
  writeFileSync(file, '{"cookies":[],"origins":[]}');
  expect(adminSession(file)).toEqual({ storageState: file });
  process.env.TESTENV_PRODUCTION = 'true';
  expect(adminSession(file)).toEqual({});
});

// CLI 只连接本机模拟站点，各测试使用自己的临时账号目录。输出“开始”不代表子任务成功。
function sessionCli(info: TestInfo, server: Server, envName: 'uat' | 'test' = 'uat', missingDependency = false) {
  const root = path.resolve(__dirname, '../..'), accounts = info.outputPath('accounts'), py = process.env.PYTHON ?? 'python';
  mkdirSync(accounts, { recursive: true });
  const conf = `[${envName}]\nadmin_url = "http://127.0.0.1:${(server.address() as AddressInfo).port}/"\n[${envName}.accounts.admin]\nusername = "mock_cli"\npassword = "mock"\n`;
  for (const n of ['base.toml', 'u1.toml']) writeFileSync(path.join(accounts, n), conf);
  const saved = () => existsSync(path.join(accounts, '.sessions')) ? readdirSync(path.join(accounts, '.sessions')) : [];
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    !k.startsWith('TESTENV_') && !k.startsWith('AI_TEST_') && !k.startsWith('ADMIN_') &&
    !['CAIO_TEST_BROWSER_ENDPOINT', 'SCENARIO_JSON', 'SCENARIO_TRACE', 'SAVE_SESSION_MANUAL'].includes(k)));
  const env = {
    ...clean, ...(missingDependency ? { PYTHON: path.join(accounts, 'missing-python') } : {}),
    AI_TEST_ENV: envName, AI_TEST_ENV_FILE: path.join(accounts, 'u1.toml'), PYTHONUTF8: '1',
    // 即使遗留了校验模式，普通预检也应与存 Cookie 的校验区分开。
    SAVE_SESSION: 'check-cookie', SAVE_ADMIN_COOKIE_VERIFY: '1',
  };
  let iteration = 0;
  async function run(cmd: 'save-admin-cookie' | 'check-admin-session', expected: 'success' | 'failure', input = '') {
    const child = spawn(py, ['scripts/test-env.py', cmd, '--output', info.outputPath('run-' + ++iteration)], { cwd: root, env });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', data => { out += data; });
    const code = await new Promise<number>((resolve, reject) => {
      child.stderr.resume();
      child.once('error', reject);
      child.stdin.once('error', reject);
      child.once('close', (status, signal) => {
        if (status === null || signal) reject(new Error(`${cmd} 子进程异常结束：${signal ?? '无退出码'}`));
        else resolve(status);
      });
      child.stdin.end(input);
    });
    const ok = expected === 'success';
    expect(code, `${cmd} 退出码`).toBe(ok ? 0 : 1);
    expect(/^\[OK\] 后台登录状态可用\s*$/m.test(out), `${cmd} 最终成功标记`).toBe(ok);
    if (!ok) expect(out).toMatch(/^\[FAIL\] /m);
    if (cmd === 'check-admin-session') {
      expect(out).toContain('命令=check-admin-session 模式=登录预检');
      expect(out).not.toContain('模式=仅校验会话');
      expect(/^\[FAIL\] 后台登录状态不可用/m.test(out)).toBe(!ok);
    }
    return out;
  }
  return { run, saved };
}

test('存 Cookie：能登录才保存，坏的不顶掉原来的，不回显，不提交登录表单', async ({}, info) => {
  test.setTimeout(120_000);
  let posts = 0;
  const server = createServer((req, res) => {
    if (req.method === 'POST') posts++;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (req.headers.cookie?.includes('JSESSIONID=offline')) return res.destroy();
    if (req.headers.cookie?.includes('JSESSIONID=unavailable')) {
      res.statusCode = 502;
      return res.end('<p class="dl-title">mock-private-body</p>');
    }
    if (req.headers.cookie?.includes('JSESSIONID=loading')) return res.end('<p>mock-private-body</p>');
    res.end(/JSESSIONID=good-1/.test(req.headers.cookie ?? '') ? '<p class="dl-title">后台</p>' : '<input id="loginName"><input id="password"><input id="code">');
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  try {
    const { run, saved } = sessionCli(info, server);
    expect(await run('save-admin-cookie', 'failure', '格式不对')).toContain('没有保存');
    const stale = await run('save-admin-cookie', 'failure', 'JSESSIONID=stale-9');
    expect(stale).toContain('没有保存');
    expect(stale).toContain('模式=仅校验会话，未尝试登录');
    expect(stale).toContain('校验时显示登录页，未尝试登录');
    expect(stale).not.toContain('stale-9');
    expect(saved()).toEqual([]);
    const ok = await run('save-admin-cookie', 'success', 'Cookie: lang=zh; JSESSIONID=good-1\n');
    expect(ok).toContain('[OK] 已保存');
    expect(ok).not.toContain('good-1');
    expect(saved()).toEqual([expect.stringMatching(/^admin-uat-[0-9a-f]{8}\.json$/)]);
    expect(await run('save-admin-cookie', 'failure', 'JSESSIONID=stale-9')).toContain('没有保存');
    for (const [state, why] of [['unavailable', 'HTTP 502'], ['loading', '会话状态未确认'], ['offline', '后台页面打开失败']]) {
      const out = await run('save-admin-cookie', 'failure', 'JSESSIONID=' + state);
      expect(out).toContain(why);
      expect(out).toContain('没有保存');
      expect(out).not.toMatch(/已过期|mock-private-body|JSESSIONID=/);
    }
    const restored = await run('check-admin-session', 'success');
    expect(restored).toContain('模式=登录预检');
    expect(restored).toContain('复用有效登录态，未尝试登录');
    expect(restored).toContain('[OK] 后台登录状态可用');
    expect(posts).toBe(0);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('无会话且依赖缺失：预期阻塞、零提交、不保存会话', async ({}, info) => {
  test.setTimeout(120_000);
  let posts = 0;
  const server = createServer((req, res) => {
    if (req.method === 'POST') posts++;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end('<form method="post"><input id="loginName"><input id="password"><input id="code"><img alt="验证码" src="data:image/svg+xml,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'80\' height=\'30\'/>"><button type="submit">登录</button></form>');
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  try {
    const { run, saved } = sessionCli(info, server, 'uat', true);
    const out = await run('check-admin-session', 'failure');
    expect(out).toContain('没有已保存会话，开始账号密码登录');
    expect(out).toContain('OCR 自动登录未通过（找不到 Python）');
    expect(out).not.toContain('没有可读取的后台会话');
    expect(posts).toBe(0);
    expect(saved()).toEqual([]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

// 仅用本地合成数字图覆盖实际 OCR 子进程。没有安装可选依赖时，其他分支仍可独立自测。
test.describe('本地合成图', () => {
  test.skip(process.env.ADMIN_OCR_OFFLINE_TEST !== '1', '设置 ADMIN_OCR_OFFLINE_TEST=1 运行合成图验证');
  test('无头测试环境用实际 Python 做依赖预检', () => {
    expect(() => preflightAdminOcr({ manualFallback: false })).not.toThrow();
  });
  const sample = '2856';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="112" height="44">
    <rect width="100%" height="100%" fill="white"/>
    <text font-family="Arial" font-size="34" x="12" y="34" letter-spacing="3">${sample}</text></svg>`;
  const html = `<form method="post"><input id="loginName" name="username"><input id="password" name="password"><input id="code" name="code">
    <img alt="验证码" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}">
    <button type="submit">登录</button></form>`;

  for (const name of ['uat', 'test'] as const) {
    test(name + ' 无会话时模拟后台只接受一次登录，新进程能复用已保存的会话', async ({}, info) => {
      test.setTimeout(120_000);
      let posts = 0, accepted = 0, reused = 0;
      const server = createServer(async (req, res) => {
        res.setHeader('content-type', 'text/html; charset=utf-8');
        if (req.url !== '/') return res.writeHead(404).end();
        if (req.method === 'POST') {
          posts++;
          let body = '';
          req.setEncoding('utf8');
          for await (const chunk of req) body += chunk;
          const data = new URLSearchParams(body);
          if (data.get('username') !== 'mock_cli' || data.get('password') !== 'mock' || data.get('code') !== sample)
            return res.end('登录失败');
          accepted++;
          res.setHeader('Set-Cookie', 'offline_session=ok; Path=/; HttpOnly');
        } else if (req.headers.cookie === 'offline_session=ok') {
          reused++;
        } else {
          return res.end(html);
        }
        res.end('<p class="dl-title">后台</p>');
      });
      await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
      try {
        const { run, saved } = sessionCli(info, server, name);
        expect(saved()).toEqual([]);
        const first = await run('check-admin-session', 'success');
        expect(first).toContain('没有已保存会话，开始账号密码登录');
        expect(first).toContain('登录态失效，已尝试账号密码登录');
        expect({ posts, accepted, reused }).toEqual({ posts: 1, accepted: 1, reused: 0 });
        expect(saved()).toEqual([expect.stringMatching(new RegExp(`^admin-${name}-[0-9a-f]{8}\\.json$`))]);
        const second = await run('check-admin-session', 'success');
        expect(second).toContain('复用有效登录态，未尝试登录');
        expect({ posts, accepted, reused }).toEqual({ posts: 1, accepted: 1, reused: 1 });
      } finally {
        server.closeAllConnections();
        server.close();
      }
    });

    test(name + ' 受管环境登录成功，调用真实 OCR 并只提交一次模拟表单', async ({ page }) => {
      process.env.TESTENV_NAME = name;
      process.env.ADMIN_MANUAL_CAPTCHA = '1';
      process.env.CAIO_TEST_BROWSER_ENDPOINT = 'mock';
      let posts = 0;
      await page.route(url, route => {
        const req = route.request();
        const submitted = req.method() === 'POST';
        if (submitted) posts++;
        const success = new URLSearchParams(req.postData() ?? '').get('code') === sample;
        return route.fulfill({ contentType: 'text/html; charset=utf-8',
          body: !submitted ? html : success ? '<p class="dl-title">后台</p>' : '验证码错误' });
      });
      const result = await loginAdmin(page, { storageStatePath: false, manualFallback: true });
      expect(result).toEqual({ alreadyLoggedIn: false, attempts: 1 });
      expect(posts).toBe(1);
    });
  }

  for (const error of ['密码错误', '已锁定']) {
    test(error + ' 时不重试、不转人工、不回显页面内容', async ({ page }) => {
      let posts = 0;
      await page.route(url, route => {
        if (route.request().method() === 'POST') posts++;
        return route.fulfill({ contentType: 'text/html; charset=utf-8',
          body: posts ? html + '<div>登录失败 ' + error + ' private-detail</div>' : html });
      });
      const asked: string[] = [];
      await expect(loginAdmin(page, { storageStatePath: false, manualFallback: true, onManual: human(page, asked) }))
        .rejects.toThrow(new RegExp('^\\[阻塞\\] 后台登录：' + error + '，已停止重试$'));
      expect(posts).toBe(1);
      expect(asked).toHaveLength(0);
    });
  }
});
