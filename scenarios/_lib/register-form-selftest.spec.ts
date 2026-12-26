// 两页注册表单自检：离线页面，不访问任何环境。
//   npx playwright test --config scenarios/playwright.config.ts "scenarios/_lib/register-form-selftest.spec.ts" --project=h5
import { expect, test, type Page } from '@playwright/test';
import { fillAccountPage, fillIdentityPage, IDENTITY } from './register-form';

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
  await fillAccountPage(page, 'autoabc', (hint) => page.getByRole('textbox', { name: hint, exact: true }).fill('Offline123'));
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

test('出生日期回显不对就停下', async ({ page }) => {
  await setup(page, true);
  await expect(fill(page)).rejects.toThrow('回显的不是 1990-01-01');
});
