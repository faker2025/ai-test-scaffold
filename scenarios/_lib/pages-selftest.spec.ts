// 常规页面遍历的离线自检：单页判断、公共问题归并、页面清单。不访问测试环境。
import { expect } from '@playwright/test';
import { ITEMS, firstDiscount, judge, visit, type Visit } from '../常规页面遍历/pages';
import { test } from './browser';
import { installToastRecorder } from './toasts';

const NAV = '<nav data-desc="op7-bottom-menu" style="display:VIEW">发现娱乐体育注单我的</nav>';
const html = (body: string, script = '', nav = 'block') => `<meta charset=utf-8><body>${body}${NAV.replace('VIEW', nav)}<script>${script}</script></body>`;
const late = (text: string) => `setTimeout(() => { const d = document.createElement('div'); d.textContent = '${text}'; document.body.append(d); }, 50)`;

const PAGES: Record<string, string> = {
  ok: html('个人资料 姓名 生日'),
  hidden: html('取消<br>暂无数据<br>TOP', '', 'none'), // 导航隐藏时不能多减字数
  image: html('<img style="width:200px;height:200px" src="/pic.svg">'),
  blank: html('个人资料'), // 只有标题和骨架屏
  tip: html('优惠活动列表内容', late('网络异常，请重试')),
  api: html('优惠活动列表内容', "fetch('/api/x/12345678').then(() => {})"),
  crash: html('优惠活动列表内容', "throw Error('boom')"),
  slow: html('优惠活动列表内容', "fetch('/api/slow').catch(() => {})"),
  gone: html('页面走丢了，返回首页', "history.replaceState(0, '', '/zh/not-found')"),
  moved: html('娱乐首页内容内容', "history.replaceState(0, '', '/zh/other')"),
  login: html('<input placeholder="请输入用户名" aria-label="请输入用户名">欢迎登录会员中心'),
};
const EXPECTED: Record<string, [string, RegExp]> = {
  ok: ['PASS', /^正常打开$/], hidden: ['PASS', /^正常打开$/], image: ['PASS', /^正常打开$/],
  blank: ['FAIL', /^白屏/], tip: ['FAIL', /页面提示「网络异常，请重试」/],
  api: ['BLOCKED', /接口 GET \/api\/x\/… 返回 404/], crash: ['PASS', /页面脚本报错「boom」/],
  slow: ['未确认', /还有接口没返回：GET \/api\/slow/], gone: ['BLOCKED', /页面不存在/],
  moved: ['未确认', /自动跳到了 \/other/], login: ['FAIL', /要求重新登录/],
};

for (const [name, [status, actual]] of Object.entries(EXPECTED)) test(`页面遍历：${name}`, async ({ page }) => {
  await page.route('**/*', async r => {
    const { pathname } = new URL(r.request().url());
    if (pathname === '/api/slow') return; // 一直不返回
    if (pathname === '/pic.svg') return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"/>' });
    if (pathname.startsWith('/api/')) return r.fulfill({ status: 404, body: '' });
    return r.fulfill({ contentType: 'text/html', body: PAGES[pathname.replace('/zh/', '')] ?? '' });
  });
  await installToastRecorder(page);
  const seen = await visit(page, 'http://h5.test/', { id: 'P01', name, path: '/' + name }, 1_500, 300);
  const { pages: [row] } = judge([seen]);
  expect(row.status, row.actual).toBe(status);
  expect(row.actual).toMatch(actual);
  expect(!!seen.login).toBe(name === 'login');
});

test('页面遍历：只点开第一个优惠，没进详情页时报错', async ({ page }) => {
  const card = (to: string) => `<div onclick="location.href='/zh${to}'">截止时间：2026/12/31</div>`;
  let list = card('/discountDetail/7') + card('/discountDetail/8');
  await page.route('**/*', r => r.fulfill({ contentType: 'text/html', body: r.request().url().endsWith('/promotion/discount') ? html(list) : PAGES.ok }));
  expect(await firstDiscount(page, 'http://h5.test/', 2_000)).toBe('/discountDetail/7');
  list = card('/vip_center');
  await expect(firstDiscount(page, 'http://h5.test/', 1_000)).rejects.toThrow();
});

test('页面遍历：优惠详情只有标题、内嵌正文空白时算白屏', async ({ page }) => {
  let inner = '';
  await page.route('**/*', r => r.fulfill({ contentType: 'text/html', body: r.request().url().endsWith('/inner') ? inner : html('2026五大联赛天天送<iframe src="/inner" width=300 height=300></iframe>') }));
  const item = { id: 'D1', name: '', path: '/discountDetail/1' };
  expect(await visit(page, 'http://h5.test/', item, 800, 100)).toMatchObject({ status: 'FAIL', text: expect.stringMatching(/^白屏/) });
  inner = '<meta charset=utf-8>活动说明';
  expect(await visit(page, 'http://h5.test/', item, 800, 100)).toMatchObject({ status: 'PASS' });
});

test('页面遍历：第一次白屏、重新打开后正常，写明第一次的问题', async ({ page }) => {
  let times = 0;
  await page.route('**/*', r => r.fulfill({ contentType: 'text/html', body: times++ ? PAGES.ok : PAGES.blank }));
  const seen = await visit(page, 'http://h5.test/', { id: 'P01', name: '', path: '/ok' }, 800, 100);
  expect(seen).toMatchObject({ status: 'PASS', text: expect.stringMatching(/第一次打开不正常：白屏/) });
});

test('页面遍历：多数页面都有的问题只报一次，单页自己的问题仍算失败', () => {
  const seen = (tips: string[], notes: string[] = []): Visit => ({ status: 'PASS', text: '正常打开', tips, notes });
  const visits = [...Array(5)].map(() => seen(['厂商资料加载失败'], ['接口 A 返回 404']));
  visits.push(seen(['厂商资料加载失败', '网络异常'], ['接口 A 返回 404', '接口 B 返回 404']), seen([]));
  const { common, pages } = judge(visits);
  expect(common).toEqual({ status: 'BLOCKED', actual: '多数页面都出现；页面提示「厂商资料加载失败」；接口 A 返回 404' });
  expect(pages[0]).toEqual({ status: 'PASS', actual: '正常打开' });
  expect(pages[5]).toEqual({ status: 'BLOCKED', actual: '正常打开；页面提示「网络异常」；接口 B 返回 404' });
  visits[5] = { ...seen([], ['接口 A 返回 404']), status: 'FAIL', text: '白屏' };
  expect(judge(visits).pages[5].status, '公共 404 不掩盖单页白屏').toBe('FAIL');
  visits[5] = seen(['网络异常'], ['接口 B 返回 500']);
  expect(judge(visits).pages[5].status, '500 不算没开放').toBe('FAIL');
  expect(judge(visits.slice(0, 3)).pages[0].status, '页数太少时不归并').toBe('BLOCKED');
  expect(judge([seen([])]).common).toEqual({ status: 'PASS', actual: '没有公共问题' });
});

test('页面遍历：生产的 404 算失败，不算没开放', async ({ page }) => {
  const old = process.env.TESTENV_PRODUCTION;
  process.env.TESTENV_PRODUCTION = 'true';
  try {
    const visits: Visit[] = [...Array(5)].map(() => ({ status: 'PASS', text: '正常打开', tips: [], notes: ['接口 A 返回 404'] }));
    expect(judge(visits).common.status).toBe('FAIL');
    expect(judge(visits.slice(0, 1)).pages[0].status).toBe('FAIL');
    await page.route('**/*', r => r.fulfill({ status: 404, contentType: 'text/html', body: 'Not Found' }));
    expect(await visit(page, 'http://h5.test/', { id: 'P01', name: '', path: '/x' }, 800, 100)).toMatchObject({ status: 'FAIL', text: '页面返回 404' });
  } finally {
    if (old === undefined) delete process.env.TESTENV_PRODUCTION;
    else process.env.TESTENV_PRODUCTION = old;
  }
});

test('页面遍历：清单不重复，不含退出登录、支付和要编号的页面', () => {
  expect(new Set(ITEMS.map(i => i.path)).size).toBe(ITEMS.length);
  expect(new Set(ITEMS.map(i => i.id)).size).toBe(ITEMS.length);
  for (const { path } of ITEMS) expect(path).not.toMatch(/logout|deposit\/pay|:/i);
});
