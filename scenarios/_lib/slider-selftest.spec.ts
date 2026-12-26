// 登录页滑块自检：离线页面，不访问任何环境。
//   npx playwright test --config scenarios/playwright.config.ts "scenarios/_lib/slider-selftest.spec.ts" --project=h5
import { expect, test, type Page } from '@playwright/test';
import { solveSliderIfVisible } from './slider-captcha';

const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const setup = (page: Page, expectedDelta = 80) => page.setContent(`<body>
  <div id=box class=geetest_box style="position:relative;width:260px;height:240px;margin:20px">
    <h3>请拖动滑块完成拼图</h3>
    <div class=geetest_bg style="position:absolute;left:0;top:0;width:260px;height:160px;background-image:url('${pixel}');background-size:100% 100%"></div>
    <div class=geetest_slice_bg style="position:absolute;left:0;top:55px;width:50px;height:50px;background-image:url('${pixel}')"></div>
    <div class=geetest_btn style="position:absolute;left:0;top:180px;width:48px;height:36px;background:#36f"></div>
  </div>
  <div id=after hidden>登录成功</div>
  <script>
    window.success = false; window.dragged = 0; let down = false, x0 = 0;
    document.querySelector('.geetest_btn').addEventListener('mousedown', (e) => { down = true; x0 = e.clientX; e.preventDefault(); });
    document.addEventListener('mousemove', (e) => { if (down) window.dragged = e.clientX - x0; });
    document.addEventListener('mouseup', () => {
      if (!down) return;
      down = false;
      if (Math.abs(window.dragged - ${expectedDelta}) <= 4) {
        window.success = true; box.hidden = true; after.hidden = false;
      }
    });
  </script></body>`);

const gap = async () => ({ gapLeft: 80, bgWidth: 260, targetWidth: 50 });

test('页面上没有滑块时直接返回 false', async ({ page }) => {
  await page.setContent('<body>普通登录页</body>');
  expect(await solveSliderIfVisible(page)).toBe(false);
});

test('识别缺口并拖动滑块通过', async ({ page }) => {
  await setup(page, 80);
  const progress: string[] = [];
  const solved = await solveSliderIfVisible(page, {
    locateGap: gap,
    isDone: async () => page.evaluate(() => (window as unknown as { success?: boolean }).success === true),
    settleMs: 1_000,
    maxAttempts: 2,
    onProgress: (m) => progress.push(m),
  });
  expect(solved).toBe(true);
  expect(progress[0]).toContain('[登录滑块]');
  expect(await page.evaluate(() => (window as unknown as { dragged: number }).dragged)).toBe(80);
});

test('拖动位置不对时重试到上限后报错', async ({ page }) => {
  await setup(page, 200);
  await expect(solveSliderIfVisible(page, {
    locateGap: gap,
    settleMs: 250,
    maxAttempts: 2,
    isDone: async () => page.evaluate(() => (window as unknown as { success?: boolean }).success === true),
  })).rejects.toThrow(/登录滑块验证未通过/);
});

test('极验封禁时立即报错，不再重试', async ({ page }) => {
  await page.setContent('<body><div>极验封禁</div><button>请点击重试</button><div>Error code: 60500</div></body>');
  await expect(solveSliderIfVisible(page)).rejects.toThrow(/极验封禁.*60500/);
});
