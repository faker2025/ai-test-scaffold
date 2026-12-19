// 仅在离线测试中使用。用脱敏关键帧核验视觉定位，旋转中、转账弹窗与金额由本地页面模拟。
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, Route } from '@playwright/test';
import type { PlayContext } from './model';
import { playSlots, slotLoaded, slotView, slotWaitMs } from './slots';
import { decode, refs } from './vision';

const image = (name: string) => readFileSync(join(refs, 'slot-' + name + '.png'));

export async function checkSlots(page: Page) {
  // 用人工时钟验证窗口边界，不实际等待 125 秒。
  const at = Date.parse('2026-12-15T23:59:59+08:00');
  for (const [elapsed, remaining] of [[0, 125_000], [11_000, 114_000], [120_000, 5_000],
    [124_999, 1], [125_000, 0], [125_001, 0], [900_000, 0]]) {
    assert.equal(slotWaitMs(at, at + elapsed), remaining);
  }
  assert.throws(() => slotWaitMs(at, at - 1), /时间异常/);
  assert.throws(() => slotWaitMs(NaN, at), /时间异常/);
  const views = ['stake', 'result1', 'result2'].map(name => slotView(decode(image(name))));
  const [before, first, second] = views;
  assert(before?.state === 'ready' && first?.state === 'ready' && second?.state === 'ready');
  assert(!before.digits.equals(first.digits) && !first.digits.equals(second.digits));
  assert.equal(slotView(decode(image('balance'))), null);
  // Mac 的中文字体不同，按钮上还多一圈提示文字，也要认得出，点击位置一致
  const mac = slotView(decode(image('stake-mac')));
  assert(mac?.state === 'ready' && Math.abs(mac.point.x - before.point.x) <= 1 && Math.abs(mac.point.y - before.point.y) <= 1);
  for (const name of ['stake', 'stake-mac']) assert(slotLoaded(decode(image(name))));
  const other = decode(image('stake-mac'));
  for (let y = 631; y < 645; y++) for (let x = 268; x < 278; x++) other.data.fill(0, (y * other.width + x) * 4, (y * other.width + x) * 4 + 3);
  assert.equal(slotView(other), null); // Mac 上金额不是 4.00 同样拒绝

  const address = 'https://slots.invalid/';
  const oldUrl = process.env.TESTENV_H5_URL;
  const size = page.viewportSize();
  const png = (name: string) => 'data:image/png;base64,' + image(name).toString('base64');
  const html = `
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      iframe, #dialog {position:absolute; top:0; left:0; width:393px; height:659px; border:none}
      #dialog { background:url(${png('balance')}); }
      nav { position:fixed; top:10px; right:40px; opacity:0 }
    </style>
    <iframe class="game" srcdoc="<style>
      body { margin:0; }
      #target { position:fixed; top:480px; left:164px; width:66px; height:63px }
      .moving #target { background:black; }
      .moving #target::before { content:''; position:absolute; top:16px; left:17px;
        width:26px; height:26px; border:3px solid red; }
      .moving #target::after { content:''; position:absolute; top:-70px; left:5px;
        width:52px; height:24px; background:black; }
    </style>
    <img id='board' src='${png('stake')}'>
    <div id='target' onclick='parent.rotate(this)'></div>"></iframe>
    <nav><button>全屏</button><button onclick="showBalance()">转账</button></nav>
    <div id="dialog" hidden>
      <div>主账户余额</div><div>0.00</div><div>当前游戏余额</div><div id="cash">50.00</div>
      <button aria-label="关闭" onclick="dialog.hidden=true"></button>
    </div>
    <script>
      window.spins=0;
      function showBalance() {
        if (window.spins) {
          const readings = document.body.dataset.readings.split(',');
          cash.textContent = readings[0];
          if (readings.length > 1) document.body.dataset.readings = readings.slice(1).join(',');
        }
        dialog.hidden=false;
      }
      function rotate(target) {
        window.spins++;
        const frame=target.ownerDocument;
        frame.body.classList.add('moving');
        if (document.body.dataset.readings !== '50.00') frame.querySelector('#board').src='${png('result1')}';
        setTimeout(() => { frame.body.classList.remove('moving'); }, 1600);
      }
    </script>`;
  const serve = (route: Route) => route.request().url() === address
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }) : route.abort();
  await page.route('**/*', serve);
  try {
    process.env.TESTENV_H5_URL = address;
    await page.setViewportSize({width: 393, height: 659});
    let submits = 0;
    const run = async (readings: string, shot: PlayContext['shot'] = async () => {},
        previous: PlayContext['previous'] = []) => {
      await page.goto(address);
      await page.evaluate(values => { document.body.dataset.readings = values; }, readings);
      submits = 0;
      return playSlots({
        page, venue: 'PP电子', amount: 4, previous, shot,
        submit: async (details, click) => {
          assert.deepEqual(details, { event: '小丑珠宝', before: 50 });
          submits++;
          await click();
        },
        startOnce: async () => assert.fail('不可连续旋转'),
      });
    };
    // 整额显示与完整小数都按原值保留。包括疑似超扣在内的读数必须交后台核账。
    for (const [readings, after] of [
      ['46.00', 46], ['47.00', 47], ['47.60', 47.60], ['47.97', 47.97], ['50.00', 50],
      ['46.00,56.00', 56], ['45.99', 45.99],
    ] as const) {
      const receipt = await run(readings);
      assert.deepEqual(receipt, { before: 50, after, event: '小丑珠宝' });
      assert.equal(submits, 1);
      assert.equal(await page.evaluate('window.spins'), 1);
    }
    const prior = { venue: 'PP电子', at: Date.now() - 125_000, amount: 4, status: 'accepted', after: 48.99 } as const;
    await assert.rejects(run('46.00', undefined, [prior]), /与上次不一致/);
    assert.equal(submits, 0);
    assert.equal(await page.evaluate('window.spins'), 0);
    // 上次弹窗能看到 50.60，这次只显示 50.00。相差不到 1 元视为同一余额。
    await run('46.00', undefined, [{ ...prior, after: 50.60 }]);
    assert.equal(submits, 1);
    await assert.rejects(playSlots({ page, amount: 4, venue: 'PP电子', previous: [], previousSlotAt: Date.now() + 30000,
      shot: async () => {}, submit: async () => assert.fail('不应旋转'), startOnce: async () => assert.fail('不应开奖'),
    }), /时间异常/);
    await assert.rejects(run('46.00,47.00,48.00,49.00'), /余额持续变化/);
    assert.equal(await page.evaluate('window.spins'), 1);
    // 打码遮挡任一金额时应拒绝根据旧截图投注。
    await assert.rejects(run('46.00', () => page.evaluate(() => {
      const mask = document.createElement('div');
      mask.style.cssText = 'position:fixed; left:268px; top:631px; width:10px; height:14px; background:black';
      document.body.appendChild(mask);
    })), /旋转前画面或余额变化/);
    assert.equal(submits, 0);
    assert.equal(await page.evaluate('window.spins'), 0);
    assert.equal(slotView(decode(await page.screenshot({ scale: 'css' }))), null);
  } finally {
    if (oldUrl === undefined) delete process.env.TESTENV_H5_URL;
    else process.env.TESTENV_H5_URL = oldUrl;
    if (size) await page.setViewportSize(size);
    await page.unroute('**/*', serve);
  }
}
