// 生产注册表单（一页、两页）自检：离线页面，不访问任何环境。
//   npx playwright test --config scenarios/playwright.config.ts "scenarios/_lib/register-form-selftest.spec.ts" --project=h5
import { expect, test, type Page } from '@playwright/test';
import { fillAccountPage, fillIdentityPage, handleRegisterCaptcha, IDENTITY } from './register-form';

// 结构照 2026-12-26 生产快照：国家是一列按钮，点了就收起；日期是默认停在 18 年前当天的三列滚轮，底部另有同名「注册」
const setup = (page: Page, broken = false) => page.setContent(`<body>
  <button onclick="hits.push('顶部注册')">注册</button><p id=wait>正在确认所在地区…</p>
  <div id=p1><input placeholder="请输入您的账号"><input type=password placeholder="请输入密码 8-16位数字+字母"><input type=password placeholder="请确认密码 8-16位数字+字母">
    <button id=next hidden onclick="p1.hidden=true;p2.hidden=false">下一页</button></div>
  <div id=p2 hidden><input placeholder="请输入证件上的姓名"><input placeholder="请输入常住地址">
    <div id=c onclick="list.hidden=false">请选择国家/地区</div><div id=d onclick="wheel.hidden=false">请选择出生日期</div>
    <button onclick="hits.push('提交')">注册</button></div>
  <div id=list hidden><b>请选择国家/地区</b>${['安道尔', '中国', '中国香港特别行政区'].map((n) => `<button onclick="c.textContent=this.textContent;list.hidden=true">${n}</button>`).join('')}</div>
  <div id=wheel hidden><button>取消</button><b>请选择出生日期</b><button onclick="d.textContent=${broken ? "'2008-12-26'" : "v.join('-')"};wheel.hidden=true">完成</button></div>
  <script>
    hits=[]; v=['2008','12','26']; const pad=n=>String(n).padStart(2,'0');
    [[1926,2008],[1,12],[1,31]].forEach(([a,b],i)=>{const col=document.createElement('div');col.className='adm-picker-view-column';col.style='height:60px;overflow:hidden;position:relative';
      const w=document.createElement('div');w.style='position:absolute;transform:translateY(-'+(b-a)*20+'px)';
      for(let n=a;n<=b;n++){const e=document.createElement('div');e.innerHTML='<div style="height:20px">'+pad(n)+'</div>';e.onclick=()=>{v[i]=pad(n)};w.append(e)}
      col.append(w);wheel.append(col)});
    setTimeout(()=>{wait.remove();next.hidden=false},500);
  </script></body>`);

const fill = async (page: Page) => {
  expect(await fillAccountPage(page, 'autoabc', (hint) => page.getByRole('textbox', { name: hint, exact: true }).fill('Offline123'))).toBe(true);
  await fillIdentityPage(page);
};

test('两页都填好，回显正确，不点任何「注册」', async ({ page }) => {
  await setup(page);
  await fill(page);
  await expect(page.getByPlaceholder('请输入您的账号')).toHaveValue('autoabc');
  await expect(page.getByPlaceholder('请输入证件上的姓名')).toHaveValue(IDENTITY.name);
  await expect(page.getByPlaceholder('请输入常住地址')).toHaveValue(IDENTITY.address);
  await expect(page.locator('#c')).toHaveText(IDENTITY.country);
  await expect(page.locator('#d')).toHaveText(IDENTITY.birthday);
  expect(await page.evaluate('hits')).toEqual([]);
});

test('没有「下一页」按一页表单填，不点任何「注册」', async ({ page }) => {
  // 确认地区期间先不显示「下一页」，与两页表单开头一样
  await page.setContent(`<body><button onclick="hits.push('顶部注册')">注册</button><p id=wait>正在确认所在地区…</p>
    <input placeholder="请输入用户名"><input type=password placeholder="请输入密码 8-16位数字+字母"><input type=password placeholder="请再次输入密码">
    <button onclick="hits.push('提交')">注册</button><script>hits=[];setTimeout(()=>wait.remove(),500)</script></body>`);
  const secret = (hint: string) => page.getByRole('textbox', { name: hint, exact: true }).fill('Offline123');
  expect(await fillAccountPage(page, 'autoabc', secret)).toBe(false);
  await expect(page.getByPlaceholder('请输入用户名')).toHaveValue('autoabc');
  await expect(page.getByPlaceholder('请输入密码 8-16位数字+字母')).toHaveValue('Offline123');
  await expect(page.getByPlaceholder('请再次输入密码')).toHaveValue('Offline123');
  expect(await page.evaluate('hits')).toEqual([]);
});

test('出生日期回显不对就停下', async ({ page }) => {
  await setup(page, true);
  await expect(fill(page)).rejects.toThrow('回显的不是 1990-01-01');
});

// 生产注册提交时可能弹出图形验证码「请输入图案的值」：自动识别、填写并提交。
const withCaptcha = (page: Page, loadDelayMs = 0) => page.setContent(`<body>
  <div id=p2><input placeholder="请输入证件上的姓名"><button onclick="showCaptcha()">注册</button></div>
  <div id=cap hidden><h3>请输入图案的值</h3><div id=load>加载中...</div><input placeholder="请输入"><button onclick="solve()">提交</button></div>
  <script>
    window.hits = [];
    window.showCaptcha = () => {
      cap.hidden = false;
      ${loadDelayMs > 0 ? `setTimeout(() => load.remove(), ${loadDelayMs});` : 'load.remove();'}
    };
    window.solve = () => {
      const value = cap.querySelector('input').value;
      hits.push(value);
      if (value === '0') { cap.hidden = true; p2.hidden = true; }
    };
  </script></body>`);

test('注册出现图形验证码，自动识别并提交，通过后继续', async ({ page }) => {
  await withCaptcha(page);
  await page.getByRole('button', { name: '注册' }).click();
  const progress: string[] = [];
  const handled = await handleRegisterCaptcha(page, {
    isDone: async () => page.locator('#p2').isHidden(),
    detectMs: 2_000,
    settleMs: 1_000,
    recognize: async () => '0',
    onProgress: (text) => progress.push(text),
  });
  expect(handled).toBe(true);
  expect(progress).toEqual(['[注册验证码] 第 1/3 次自动识别']);
  expect(await page.evaluate('hits')).toEqual(['0']);
});

test('注册图形验证码识别答案不对，重试后仍失败就报错', async ({ page }) => {
  await withCaptcha(page);
  await page.getByRole('button', { name: '注册' }).click();
  await expect(handleRegisterCaptcha(page, {
    isDone: async () => page.locator('#p2').isHidden(),
    detectMs: 2_000,
    settleMs: 300,
    maxAttempts: 2,
    recognize: async () => '9',
  })).rejects.toThrow(/自动识别 2 次未通过/);
  expect(await page.evaluate('hits')).toEqual(['9', '9']);
});

test('验证码加载中时等加载完再识别，不截空占位图', async ({ page }) => {
  await withCaptcha(page, 600);
  await page.getByRole('button', { name: '注册' }).click();
  let loadingWhenOcr = true;
  const handled = await handleRegisterCaptcha(page, {
    isDone: async () => page.locator('#p2').isHidden(),
    detectMs: 2_000,
    settleMs: 1_000,
    recognize: async () => {
      loadingWhenOcr = await page.getByText(/加载中/).isVisible().catch(() => false);
      return '0';
    },
  });
  expect(handled).toBe(true);
  expect(loadingWhenOcr).toBe(false);
});
