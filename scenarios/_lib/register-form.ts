// 生产的两页注册表单（按访问地区显示身份核验）。SIT、UAT 是一页表单，仍写在场景脚本里。
// 资料全部是测试资料，公司已允许在生产使用（测试人员 2026-12-26 说明）。
import { expect, type Page } from '@playwright/test';

export const IDENTITY = { name: 'autotest', address: '测试地址1号', country: '中国', birthday: '1990-01-01' };

const COUNTRY = '请选择国家/地区', BIRTHDAY = '请选择出生日期';
const last = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).last();
const holder = (page: Page, hint: string) => page.getByText(hint, { exact: true }).or(page.getByPlaceholder(hint, { exact: true })).filter({ visible: true });

/** 弹层收起后提示文字不再出现，且页面回显所选的值，才算选上 */
async function picked(page: Page, hint: string, value: string): Promise<void> {
  await expect(holder(page, hint), `「${hint}」没有选上`).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll('input')].map((e) => e.value)].join('\n').split('\n').map((s) => s.trim())),
    { message: `「${hint}」回显的不是 ${value}` }).toContain(value);
}

/** 第 1 页：账号和密码，点「下一页」到身份信息页。secret 由场景传入，填完会让输入框失焦 */
export async function fillAccountPage(page: Page, username: string, secret: (hint: string) => Promise<void>): Promise<void> {
  // 打开后先「正在确认所在地区…」，之后才出现「下一页」
  await last(page, '下一页').waitFor({ timeout: 60_000 });
  await page.getByRole('textbox', { name: '请输入您的账号', exact: true }).fill(username);
  await secret('请输入密码 8-16位数字+字母');
  await secret('请确认密码 8-16位数字+字母');
  await last(page, '下一页').click();
  await page.getByRole('textbox', { name: '请输入证件上的姓名', exact: true }).waitFor({ timeout: 60_000 });
}

/** 第 2 页：填身份信息并核对回显，不点「注册」 */
export async function fillIdentityPage(page: Page, id = IDENTITY): Promise<void> {
  await page.getByRole('textbox', { name: '请输入证件上的姓名', exact: true }).fill(id.name);
  await page.getByRole('textbox', { name: '请输入常住地址', exact: true }).fill(id.address);

  await holder(page, COUNTRY).first().click();
  await last(page, id.country).click(); // 点选后弹层自动收起，没有确认按钮
  await picked(page, COUNTRY, id.country);

  await holder(page, BIRTHDAY).first().click();
  await last(page, '完成').waitFor();
  // 年、月、日三列滚轮。目标项在可视区外，鼠标点不到，直接派发点击；选完一列等滚轮停下，再选下一列
  const columns = page.locator('.adm-picker-view-column').filter({ visible: true });
  await expect(columns, '出生日期不是年、月、日三列').toHaveCount(3);
  for (const [i, part] of id.birthday.split('-').entries()) {
    await columns.nth(i).getByText(part, { exact: true }).dispatchEvent('click');
    await page.waitForTimeout(600);
  }
  await last(page, '完成').click();
  await picked(page, BIRTHDAY, id.birthday);
}
