import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { clearDraft, closeReceipt, enterSports, inspectEbDuringUpgrade, openProvider, prepare, submitOnce } from './front';
import { SportsLedger } from './ledger';
import { kinds, providers } from './model';
import { localDay } from '../娱乐场馆游戏投注与资金对账/run';

// 复现录制中可见的控件。提交后的行为仅为本地模拟，全页无链接、表单或网络资源。
const html = `
  <style>button, .key { padding: 6px } .key { display: inline-block }</style>
  <button data-id="sports" data-guide="bottom-tab-sports" onclick="sports.hidden=false">体育</button>
  <div id="sports" hidden>
    <header><section><div role="tablist">
      <button role="tab" aria-selected="true" onclick="switchTab(this)">OP</button>
      <button role="tab" aria-selected="false" onclick="switchTab(this)">EB</button>
    </div></section><button id="wallet">100.53</button></header>
    <button onclick="games.hidden=false">早盘</button><div>足球</div>
    <div id="games" hidden></div>
  </div>
  <div id="badge" draggable="false" hidden onclick="render(true)">2</div>
  <aside id="draft" hidden>
    <div data-guide="bet-tabs">
      <div data-guide="bet-switch"><button onclick="render(false)">单关</button><button onclick="render(true)">串关</button></div>
      <div id="panelBalance"></div>
    </div>
    <div id="panel"></div>
  </aside>
  <output id="clicks">0</output>
  <label><input type="checkbox" checked>自动接受更高赔率</label><!-- 草稿外，不参与本单判断 -->
  <section id="receipt" hidden>
    <div id="result">投注确认中</div>
    <div id="itemResult"></div>
    <div id="details"></div>
    <button onclick="charge()">保留选项继续投注</button>
    <button onclick="receipt.hidden=true">确认</button>
  </section>
  <script>
    let balance = 10053; // OP 和 EB 共用体育页余额
    let provider = 'OP', chosen = [], value = '', focused;
    // 第一场是滚球，第三场是第二场的主客颠倒，同一场不得构成 2 串 1。
    const pairs = ['模拟滚球 VS 对手', '甲 VS 乙', '乙 VS 甲', '丙 VS 丁'];
    games.innerHTML = pairs.map((pair, i) =>
      '<article><div>' + (i ? '12-20 19:00' : '下半场 55:00') + '</div><div>45</div>' +
      '<div>' + pair.split(' VS ').join('</div><div>') + '</div><div>让球</div>' +
      '<div><div>大小</div><button aria-pressed="false" aria-label="大 3 2.00" onclick="choose(this,' + i + ')">大 3 2.00</button></div></article>'
    ).join('');
    function switchTab(tab) {
      document.querySelectorAll('[role=tab]').forEach(el => el.setAttribute('aria-selected', String(el === tab)));
      provider = tab.innerText;
      games.hidden = true;
      wallet.innerText = (balance / 100).toFixed(2);
    }
    function choose(button, i) {
      chosen.push(pairs[i]);
      button.setAttribute('aria-pressed','true');
      if (chosen.length === 1) render(false);
      else badge.hidden = false;
    }
    function render(double) {
      draft.hidden = badge.hidden = true;
      value = '';
      focused = !double;
      panelBalance.textContent = wallet.textContent;
      panel.dataset.desc = double ? 'h5串关投注面板' : 'h5单关投注面板';
      panel.innerHTML = chosen.map(pair => '<div>' + (provider === 'OP' ? '大/小' : '全场大小') +
        '</div><div>[欧洲盘]</div><div>@</div><div class="price">2.00</div><div>模拟联赛</div><div>大 3</div><div>' +
        pair + '</div><div>删除</div>').join('') +
        (double ?
          '<button data-guide="bet-parlay-add" onclick="draft.hidden=true">添加赛事</button>' +
          '<div data-guide="bet-parlay-list"><div>2串1</div><div>@3.68</div><div>1x</div>' +
          '<div onclick="focused=true"><div id="stake">限额 5~1000</div></div></div>' :
          '<div data-guide="bet-single-input"><div id="stake">限额 10~29000</div><div>预约</div></div>') +
        '<div><div>MAX</div>' + Array.from('0123456789', d =>
          '<div class="key" onclick="digit(this)">' + d + '</div>').join('') + '</div>' +
        '<div>' + (double ? '<div>总本金：</div><div id="total">0.00</div>' : '') +
        '<div data-guide="bet-actions"><button onclick="resetDraft()">清除</button>' +
        '<button id="confirmSlip" disabled onclick="charge()"><div>投注</div><div>可返还 18.00</div></button></div></div>';
      draft.hidden = false;
    }
    function digit(el) {
      if (!focused) return;
      value += el.innerText;
      stake.textContent = value;
      if (document.getElementById('total')) total.textContent = Number(value).toFixed(2);
      confirmSlip.disabled = false;
    }
    function resetDraft() {
      chosen = [];
      draft.hidden = badge.hidden = true;
      games.querySelectorAll('button').forEach(el => el.setAttribute('aria-pressed','false'));
    }
    function charge() {
      clicks.textContent = String(Number(clicks.textContent) + 1);
      balance -= 100 * Number(value);
      wallet.textContent = (balance / 100).toFixed(2);
      resetDraft();
      receipt.hidden = false;
      result.textContent = '投注确认中';
      itemResult.textContent = '';
      details.innerHTML = panel.dataset.desc.includes('串关') ? '1*2串1 @3.68' :
        (provider === 'OP' ? '大/小' : '全场大小') + ' [欧洲盘]<div>@2.00</div><div>模拟联赛</div>' +
        '<div>大 3</div><div>甲 VS 乙</div><div>自动接受更高赔率</div>';
      setTimeout(() => {
        result.textContent = '投注成功';
        if (panel.dataset.desc.includes('串关')) itemResult.textContent = '投注成功';
      }, 150);
    }
  </script>`;

export async function checkFront(page: Page, root: string) {
  assert.equal(page.url(), 'about:blank');
  await page.setContent(html);
  await enterSports(page);
  assert.equal(await inspectEbDuringUpgrade(page), undefined);
  await page.getByText('早盘', {exact: true}).evaluate(el => {
    el.textContent = 'OP7场馆升级中';
    document.querySelectorAll('[role=tab]')[1].addEventListener('click', () => {
      el.textContent = '早盘';
      document.querySelector<HTMLElement>('#games')!.hidden = false;
    }, { once: true });
  });
  assert.match(await inspectEbDuringUpgrade(page) ?? '', /EB 已选中，早盘入口可见，有可选盘口，余额 100.53/);
  assert.equal(await page.locator('#clicks').innerText(), '0');
  await page.getByRole('tab', { name: 'OP', exact: true }).click();
  const run = localDay().replaceAll('-', '') + '-01';
  const ledger = SportsLedger.create(root, run, 'mock-member');
  const count = async () => Number(await page.locator('#clicks').innerText());
  let balance = 100.53;
  for (const review of [true, false]) {
    for (const provider of providers) for (const kind of kinds) {
      const before = await openProvider(page, provider, 10);
      assert.equal(before, balance);
      const slip = await prepare(page, provider, kind, 10, before);
      assert.deepEqual(slip.legs.map(l => l.home), kind === 'single' ? ['甲'] : ['甲', '丙']);
      if (review) {
        await clearDraft(page, slip, before);
        assert.equal(await count(), 0);
        assert.equal(ledger.orders.length, 0);
      } else {
        const after = await submitOnce(page, slip, before, ledger, run);
        const capture = async () => assert.equal(await page.locator('#result').innerText(), '投注成功');
        if (kind === 'single') {
          const changed = { ...slip, legs: [{ ...slip.legs[0], odds: '1.90' }] };
          await assert.rejects(closeReceipt(page, changed, capture), /回执逐场赔率不符/);
          assert.ok(await page.locator('#receipt').isVisible());
        }
        const result = await closeReceipt(page, slip, capture);
        assert.match(result, kind === 'single' ? /自动接受赔率提示.*逐场赔率与提交前一致/ : /未展示逐场欧洲盘/);
        assert.ok(await page.locator('#receipt').isHidden());
        balance -= 10;
        assert.equal(after, balance);
        assert.equal(await count(), ledger.orders.length);
      }
    }
  }
  assert.ok(ledger.complete && !ledger.pending);
  assert.equal(await count(), 4);
  assert.equal(balance, 60.53);
  // 切换场馆后余额先偏低再恢复时等它恢复，一直偏低时返回实际值供调用方停止
  const wallet = (value: string, ms = 0) => page.locator('#wallet').evaluate((el, [text, wait]) => {
    setTimeout(() => { el.textContent = text as string; }, wait as number);
  }, [value, ms]);
  await openProvider(page, 'EB', 10);
  await wallet('40.00');
  await wallet('60.53', 2000);
  assert.equal(await openProvider(page, 'EB', 10, 60.53), 60.53);
  await wallet('40.00');
  assert.equal(await openProvider(page, 'EB', 10, 60.53, 2500), 40);
  await wallet('4.00');
  await assert.rejects(openProvider(page, 'EB', 10, 0, 2500), /体育余额 4 元，不够投注 10 元/);
  await wallet('60.53');
  // 当前场馆的自动转入没到账就切换时，另一家会停在 0，所以要先等到账
  await page.getByRole('tab', { name: 'OP', exact: true }).click();
  await wallet('0.00');
  await page.evaluate(() => document.addEventListener('click', e => {
    const top = document.querySelector<HTMLElement>('#wallet')!;
    if ((e.target as HTMLElement).innerText === 'EB' && top.innerText === '0.00') setTimeout(() => { top.innerText = '0.00'; });
  }, { capture: true, once: true }));
  await wallet('60.53', 1500);
  assert.equal(await openProvider(page, 'EB', 10, 0, 6000), 60.53);
  // 用新的独立流水证明在点击及写入待核之前就已拒绝超限、错误总本金和变价。
  const guard = SportsLedger.create(join(root, 'guard'), '20261216-02', 'mock-member');
  const before = await openProvider(page, 'OP', 10);
  await assert.rejects(prepare(page, 'OP', 'single', 11, before), /超限/);
  const slip = await prepare(page, 'OP', 'double', 10, before);
  const change = (selector: string, value: string) => page.locator(selector).first()
    .evaluate((el, text) => { el.textContent = text; }, value);
  await change('#total', '20.00');
  await assert.rejects(submitOnce(page, slip, before, guard, run), /总本金/);
  await change('#total', '10.00');
  await change('.price', '1.90');
  await assert.rejects(submitOnce(page, slip, before, guard, run), /赔率/);
  await change('.price', '2.00');
  await page.locator('#panel').evaluate(el => el.insertAdjacentHTML('beforeend',
    '<label><input id="auto" type="checkbox" checked>自动接受赔率变化</label>'));
  await assert.rejects(submitOnce(page, slip, before, guard, run), /自动接受赔率/);
  assert.ok(await page.locator('#auto').isChecked());
  await page.locator('#auto').evaluate((el: HTMLInputElement) => { el.checked = false; });
  await page.locator('[data-guide=bet-actions]').evaluate(el => el.insertAdjacentHTML('beforebegin',
    '<span id="accept">自动接受更好的赔率</span>'));
  await assert.rejects(submitOnce(page, slip, before, guard, run), /自动接受赔率/);
  await page.locator('#accept').evaluate(el => {
    el.setAttribute('role', 'switch');
    el.setAttribute('aria-checked', 'false');
  });
  await assert.rejects(submitOnce(page, slip, before, guard, '20200101-01'), /跨日/);
  await clearDraft(page, slip, before);
  await assert.rejects(prepare(page, 'OP', 'single', 9, before), /页面限额/);
  assert.equal(await count(), 4);
  assert.equal(guard.orders.length, 0);
}
