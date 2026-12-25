import { randomBytes } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { test, type Page, type Route } from '@playwright/test';
import { safeReason } from './evidence';
import type { Attempt } from './model';
import { baseline, enterVenue, findReturn, leaveVenue, loginFailed, loginMember, venueTail, reconcileWallet, recoverOpen, returnCleared, returnTotals,
  transferAmounts } from './wallet';

async function checkJourney(page: Page, at: number, ledger: string, stale = false) {
  const viewport = page.viewportSize();
  const labels: string[] = [];
  const capture = async (label: string) => {
    labels.push(label);
    if (label === 'cp-5-2-busy' || label === 'cp-5-2-return-busy') {
      await page.locator('#notice').evaluate(el => { el.textContent = ''; });
    }
  };
  const before = { main: 1200, game: 0, enabled: true, at };
  const venue = stale ? 'OP体育' : 'OP彩票';
  try {
    await page.setViewportSize({ width: 393, height: 659 });
    await page.setContent(`
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>
        .icon {display:inline-block;width:22px;height:22px}
      </style>
      <script>window.actions = []</script>
      <div id="account">cash_user<div>中心钱包</div>
        <button onclick="account.hidden=true;menuBox.hidden=false">娱乐</button>
        <button onclick="actions.push('转账页');window.opened=Date.now();account.hidden=true;wallet.hidden=false">转账</button>
      </div>
      <div id="menuBox" hidden>
        <div><span>大厅</span><button onclick="game.hidden=false">彩票</button>
          <button onclick="game.hidden=false">体育</button></div>
        <span>体育赛事</span>
        <button onclick="this.hidden=true">跳过</button>
        <button id="game" hidden onclick="actions.push('进场');menuBox.hidden=true;site.hidden=false">${
          stale ? '<img class="icon" src="/images/common/menu/sports/op_1.png">' : venue}</button>
        <img class="icon" src="/images/common/menu/sports/eb_1.png" onclick="actions.push('错误场馆')">
      </div>
      <span class="icon" style="mask-image:url(/images/common/back.svg)" onclick="actions.push('底层返回')"></span>
      <div id="site" hidden><div><span class="icon" id="backBtn" style="mask-image:url(/images/common/back.svg)" onclick="leaving.hidden=false"></span><div>${venue}</div><div>全屏</div>
        <button onclick="actions.push('打开');balance.hidden=false">转账</button></div>
        <iframe srcdoc="${stale ? '<div>早盘</div>' : '<div>经典彩票</div><div>即开彩</div>'}"></iframe>
        <div id="balance" hidden>
          <div>主账户余额</div><div id="mainAmount">${stale ? '1200.00' : '0.00'}</div>
          <div>当前游戏余额</div><div id="gameAmount">${stale ? '0.00' : '1200.00'}</div>
          <button onclick="actions.push('回收')">主账户回收</button>
          <button onclick="actions.push('转入')">一键转入</button>
          <button aria-label="关闭" onclick="actions.push('关闭');balance.hidden=true;
            mainAmount.textContent='0.00';gameAmount.textContent='1200.00'"></button>
        </div>
        <div id="leaving" hidden><div>确定离开游戏吗?</div>
          <button onclick="actions.push('离开');window.leftAt=Date.now();site.hidden=true;account.hidden=false">离开</button>
        </div>
      </div>
      <div id="wallet" hidden><div id="funds">余额：0.00</div><div>OP彩票</div><div id="remaining">1,199.00</div>
        <div id="notice">处理中，5秒内请不要重复点击</div>
        <div><span>自动转账</span><button aria-checked="true" role="switch" onclick="actions.push('开关')">开关</button></div>
        <button onclick="actions.push('回收')">一键回收</button>
        <span class="icon" style="mask-image:url(/images/common/record_withdrawl_1.svg)" onclick="actions.push('查记录');wallet.hidden=true;records.hidden=false"></span>
      </div>
      <div id="records" hidden><div>交易记录</div><pre>${ledger}</pre>
        <button aria-label="返回" onclick="actions.push('返回');records.hidden=true;wallet.hidden=false;
          notice.textContent='操作太频繁，请稍后再试';
          if(!window.freeze) setTimeout(()=>{funds.textContent='余额：1,199.00';remaining.textContent='0.00'}, 1600)"></button>
      </div>`);
    assert.deepEqual(await enterVenue(page, venue, before, capture), { netDebit: 1200, game: 1200 });
    // 弹窗显示进场前旧值时，仅关闭再读一次。禁止重新进场、手动转账或回收。
    assert.deepEqual(await page.evaluate(() => (window as any).actions), stale
      ? ['进场', '打开', '关闭', '打开', '关闭'] : ['进场', '打开', '关闭']);
    if (stale) return;
    const header = page.locator('#backBtn');
    await header.evaluate(el => el.removeAttribute('style'));
    await assert.rejects(leaveVenue(page, 'OP彩票', before, capture), /导航图标未能唯一确认/);
    assert.equal(await page.locator('#leaving').isHidden(), true);
    await header.evaluate(el => el.setAttribute('style', 'mask-image:url(/images/common/back.svg)'));
    assert.deepEqual(await leaveVenue(page, 'OP彩票', before, capture), {
      main: 1199, game: 0, incoming: 1200, returned: 1199,
    });
    assert.deepEqual(labels, ['cp-3-1-in', 'cp-3-2-game', 'cp-5-2-busy', 'cp-5-2-initial',
      'cp-5-1-history', 'cp-5-2-return-busy', 'cp-5-2-after']);
    assert.ok(await page.evaluate(() => (window as any).opened - (window as any).leftAt) >= 5950);
    assert.deepEqual(await page.evaluate(() => (window as any).actions),
      ['进场', '打开', '关闭', '离开', '转账页', '查记录', '返回']);

    // 已完成的记录不能替代实收。全程只读，差额不消失就停，不能重开转账页或重复进场。
    await page.evaluate(() => {
      (window as any).freeze = true;
      (window as any).actions = [];
      document.getElementById('funds')!.textContent = '余额：0.00';
    });
    await assert.rejects(leaveVenue(page, 'OP彩票', before, capture, 2200), /主账户实收不符/);
    assert.equal(labels.at(-1), 'cp-5-review');
    assert.deepEqual(await page.evaluate(() => (window as any).actions), ['查记录', '返回']);
    await page.locator('#notice').evaluate(el => { el.textContent = '5秒内请不要重复点击'; });
    const stillBusy: string[] = [];
    await assert.rejects(leaveVenue(page, 'OP彩票', before, async name => { stillBusy.push(name); }, 1500), /仍在处理/);
    assert.deepEqual(stillBusy, ['cp-5-2-busy', 'cp-5-review']);
    assert.deepEqual(await page.evaluate(() => (window as any).actions), ['查记录', '返回']);
  } finally {
    if (viewport) await page.setViewportSize(viewport);
  }
}

function checkReconciliation(at: number) {
  // 复现 20261216-02 彩票账变，平台列表显示 0，场馆按整数转回。
  const before = { main: 42625, game: 0, at, enabled: true };
  const result = { incoming: 42625, returned: 42624, main: 42624, game: 0 };
  const first: Attempt = { venue: 'OP彩票', amount: 1, status: 'accepted', at, before: 42625, after: 42624, payout: 0 };
  const win: Attempt = { ...first, at: at + 70000, before: 42624, after: 42624.97, payout: 1.97 };
  const orders = [first, win];
  const verify = (change: Partial<Parameters<typeof reconcileWallet>[2]>, rows = orders) =>
    reconcileWallet('OP彩票', before, { ...result, ...change }, rows).note;
  assert.match(verify({}), /期末尾款 0\.97.*推算/);
  assert.doesNotMatch(verify({ game: 0.97 }), /推算/);
  assert.match(verify({ main: 42624.97, returned: 42624.97 }), /期末尾款 0$/);
  assert.match(verify({}, [first]), /期末尾款 0$/);

  // 下轮带入 0.97，又派彩 1.97，多转回 1 元，尾款变为 0.94。
  const again = [{ ...win, before: 42624.97, after: 42625.94 }];
  assert.deepEqual(venueTail('OP彩票', again, 42624, 42625), { opening: 0.97, closing: 0.94 });
  assert.match(reconcileWallet('OP彩票', { ...before, main: 42624 },
    { incoming: 42624, returned: 42625, main: 42625, game: 0 }, again).note, /期初尾款 0\.97，期末尾款 0\.94/);

  assert.throws(() => verify({ returned: null }), /实收/);
  assert.throws(() => verify({ main: 42623.99 }), /实收/);
  assert.throws(() => verify({ game: 0.96 }), /平台场馆余额/);
  assert.throws(() => verify({ returned: 42624.01, main: 42624.01 }), /转回金额/);
  assert.throws(() => verify({ returned: 42623, main: 42623 }), /转回金额/);
  assert.throws(() => verify({}, [first, { ...win, status: 'pending' }]), /未决/);
  assert.throws(() => verify({}, [first, { ...win, before: 42624.01 }]), /不连续/);
  assert.throws(() => verify({}, [first, { ...win, after: 42624.96 }]), /扣款/);
  assert.throws(() => verify({}, [first, { ...win, after: undefined }]), /缺少/);
  assert.throws(() => venueTail('OP彩票', again, 42623, 42625), /期初/);
  assert.throws(() => verify({ returned: 42624.99, main: 42624.99 }, []), /回收差额/);
}

// 事后核对：只有金额相符才放行
function checkReturnCleared() {
  const bet: Attempt = { venue: 'OP体育', amount: 10, status: 'accepted', at: 1, before: 100, after: 90, payout: 0 };
  const clear = (change: object, bets: Attempt[] = [], now = { main: 42480, game: 0 }) =>
    returnCleared({ incoming: 42480, returned: 42480, last: 42470, count: 1, ...change }, now, bets);
  assert.match(clear({}), /金额相符/);
  assert.match(clear({ returned: 42470 }, [bet]), /投注 1 笔/);
  assert.match(clear({ returned: 42471 }, [{ ...bet, payout: 1.97 }]), /金额相符/);
  assert.match(clear({ returned: 42480 }, [{ ...bet, status: 'not-submitted' }]), /投注 0 笔/);
  assert.throws(() => clear({ returned: 42479 }), /少 1（/);
  assert.throws(() => clear({}, [bet]), /多 10（/);
  assert.throws(() => clear({ returned: null }), /未见/);
  assert.throws(() => clear({}, [], { main: 42480, game: 1 }), /钱还在场馆/);
  assert.throws(() => clear({}, [], { main: 42469, game: 0 }), /主账户/);
  assert.throws(() => clear({}, [{ ...bet, status: 'pending' }]), /未决/);
  assert.throws(() => clear({}, [{ ...bet, status: 'booked' }]), /未决/);

  // 停下后又手动进出过：旧款和进场前的记录不计，其余按总额
  const at = Date.parse('2026-12-16T00:00:10+08:00');
  const move = (into: boolean, time: string, value: string, state = '已完成') =>
    [into ? '主账号->OP体育' : 'OP体育->主账号', '2026-12-16 ' + time, (into ? '-' : '') + value, state].join('\n');
  const round = [move(false, '00:09:00', '1,200.00'), move(true, '00:08:00', '1,200.00'), move(false, '00:05:00', '1,200.00'),
    move(true, '00:00:20', '1,200.00'), move(false, '00:00:12', '6.00'), move(true, '00:00:01', '9.00')];
  const totals = (rows: string[]) => returnTotals(rows.join('\n'), 'OP体育', at);
  const result = totals(round)!;
  assert.deepEqual(result, { incoming: 2400, returned: 2400, last: 1200, count: 2 });
  assert.match(returnCleared(result, { main: 1200, game: 0.5 }, []), /转入 2 笔.*金额相符/);
  // 第一次没有转回，第二次进场后一起转回
  assert.deepEqual(totals([move(false, '00:09:00', '1,205.00'), move(true, '00:08:00', '5.00'), round[3]]),
    { incoming: 1205, returned: 1205, last: 1205, count: 2 });
  assert.throws(() => returnCleared(totals(round.slice(1))!, { main: 1200, game: 0 }, []), /少 1,200（/);
  assert.equal(totals([round[3]])?.returned, null);
  assert.equal(totals([move(false, '00:09:00', '1,200.00', '处理中'), ...round.slice(1)]), null);
}

// 自动回收：已空不点，有余额只点一次，点后仍有余额则停止
async function checkRecover(page: Page) {
  const open = (game: string, after: string) => page.setContent(`<div>余额：9,600.00</div><div>隐藏无余额场馆</div><div>OP体育</div><div>0.50</div><div>EB体育</div><div id="game">${game}</div>
    <script>window.clicks = 0</script><button onclick="clicks++;game.textContent='${after}'">一键回收</button>`);
  const clicks = () => page.evaluate(() => (window as any).clicks);
  await open('0.50', '0.50');
  assert.equal(await recoverOpen(page, 500), true);
  assert.equal(await clicks(), 0);
  await open('1,200.50', '0.50');
  assert.equal(await recoverOpen(page, 500), true);
  assert.equal(await clicks(), 1);
  await open('1,200.50', '1,200.50');
  assert.equal(await recoverOpen(page, 500), false);
  assert.equal(await clicks(), 1);
}

// 隔天核对：默认当天无记录，改选 90 天后滚动加载，较新的其他场馆记录排在前面
async function checkFindReturn(page: Page) {
  const row = (label: string, time: string, value: string) => `<div>${label}</div><div>${time}</div><div>${value}</div><div>已完成</div>`;
  const newer = Array.from({ length: 10 }, (_, i) => row('主账号->OP电竞', '2026-12-16 09:00:' + (59 - i), '-5.00')).join('');
  const older = row('OP体育->主账号', '2026-12-16 00:05:00', '1,190.00') + row('主账号->OP体育', '2026-12-16 00:00:11', '-1,200.00') +
    row('主账号->OP体育', '2026-12-15 20:00:00', '-7.00');
  await page.setContent(`<div id="day" onclick="pick.hidden=false">今天</div>
    <div id="pick" hidden><div onclick="pick.hidden=true;day.textContent='最近';list.innerHTML=newer">90天</div></div>
    <div id="list" style="min-height:3000px">暂无数据</div>
    <script>const newer = ${JSON.stringify(newer)}, older = ${JSON.stringify(older)};
      addEventListener('scroll', () => { if (day.textContent !== '今天' && !window.more) { window.more = 1; setTimeout(() => list.innerHTML += older, 300); } });</script>`);
  assert.deepEqual(await findReturn(page, 'OP体育', Date.parse('2026-12-16T00:00:10+08:00')), { incoming: 1200, returned: 1190, last: 1190, count: 1 });
}

// 自检仅使用本地应答。假凭据仅用于确认操作顺序，不访问任何站点，不保留截图或验证码。
export async function checkWallet(page: Page) {
  const at = Date.parse('2026-12-16T00:00:10+08:00');
  checkReconciliation(at);
  checkReturnCleared();
  await checkFindReturn(page);
  const into = '主账号->OP彩票\n2026-12-16 00:00:11\n-1,200.00\n已完成';
  const back = 'OP彩票->主账号\n2026-12-16 00:00:25\n1,199.00\n已完成';
  assert.deepEqual(transferAmounts(back + '\n' + into, 'OP彩票', at), { incoming: 1200, returned: 1199 });
  assert.deepEqual(transferAmounts(into, 'OP彩票', at), { incoming: 1200, returned: null });
  assert.equal(transferAmounts(into, 'OP彩票', at + 3000), null);
  assert.equal(transferAmounts(into, 'OP体育', at), null);
  assert.equal(transferAmounts(into.replace('已完成', '处理中'), 'OP彩票', at), null);
  assert.throws(() => transferAmounts(into + '\n' + into, 'OP彩票', at), /多笔转入/);

  const home = `
    <section role="dialog"><b>重要提醒</b>
      <button onclick="step('公告');this.parentElement.remove()">我知道了</button></section>
    <button onclick="step('入口');loginBox.hidden=false">登录</button>
    <div id="loginBox" hidden>
      <input aria-label="请输入用户名"><input aria-label="请输入密码">
      <button onclick="step('登录');paymentBox.hidden=false">登录</button>
      <section id="paymentBox" hidden><input placeholder="请输入支付密码">
        <button onclick="step('支付验证');paymentBox.hidden=true;identity.hidden=false">验证并继续</button></section>
      <section id="identity" hidden>
        <span>请选择一种已绑定的安全方式完成验证</span>
        <button onclick="step('令牌');tokenBox.hidden=false">微软安全令牌</button>
        <section id="tokenBox" hidden><input aria-label="请输入验证码">
          <button onclick="step('提交');loginBox.hidden=true">提交</button></section>
      </section>
    </div>
    <script>function step(name){sessionStorage.steps=(sessionStorage.steps || '')+name+'/'}</script>`;
  const mine = `
    <div>cash_user</div><div>中心钱包</div>
    <button onclick="wallet.hidden=false">转账</button>
    <div id="wallet" hidden>
      <div>余额：1,200.00</div>
      <div>隐藏无余额场馆<button role="switch" aria-checked="false" onclick="window.wrong=true">隐藏</button></div>
      <div>OP彩票</div><div>0.00</div><div>OP电竞</div><div>0.50</div>
      <div><span>自动转账</span><button role="switch" aria-checked="false"
        onclick="window.count=(window.count||0)+1;this.setAttribute('aria-checked','true')">开关</button></div>
    </div>`;
  const fixture: Record<string, string> = {
    TESTENV_H5_URL: 'https://wallet.invalid/',
    TESTENV_ACCOUNTS_CASH_USER_USERNAME: 'cash_user',
    TESTENV_ACCOUNTS_CASH_USER_PASSWORD: randomBytes(12).toString('hex'),
    TESTENV_ACCOUNTS_CASH_USER_PAY_PASSWORD: randomBytes(12).toString('hex'),
    TESTENV_ACCOUNTS_CASH_USER_TOTP_SECRET: randomBytes(16).toString('hex').replace(/[0189]/g, 'a'),
  };
  const old = Object.keys(fixture).map(key => [key, process.env[key]] as const);
  const handler = async (route: Route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://wallet.invalid' || !['/zh/', '/zh/mine/mine_h5'].includes(url.pathname)) {
      await route.abort();
      return;
    }
    await route.fulfill({ contentType: 'text/html; charset=utf-8', body: url.pathname === '/zh/' ? home : mine });
  };
  await page.route('**/*', handler);
  try {
    Object.assign(process.env, fixture);
    await loginMember(page);
    // 登录没完成时写明卡在哪一步，截图前清空输入
    delete process.env.TESTENV_ACCOUNTS_CASH_USER_PAY_PASSWORD;
    const stuck = await loginMember(page).then(() => undefined, e => e);
    process.env.TESTENV_ACCOUNTS_CASH_USER_PAY_PASSWORD = fixture.TESTENV_ACCOUNTS_CASH_USER_PAY_PASSWORD;
    assert.equal(safeReason(stuck), 'CP1-2 H5 会员登录未完成，未重试。卡在「支付密码」：账号文件里没有配置');
    assert.equal(stuck.shot, 'CP1-2 会员登录未完成.png');
    assert.ok(test.info().attachments.some(a => a.name === stuck.shot && a.contentType === 'image/png'));
    assert.equal(await page.getByRole('textbox', { name: '请输入密码', exact: true }).inputValue(), '');
    const reason = async (at: string) => safeReason(await loginFailed(page, at, 'CASH_USER', Error('locator.fill: secret-x')));
    assert.match(await reason('用户名和密码'), /页面没有给出提示/);
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<button>登录中...</button>'));
    assert.match(await reason('用户名和密码'), /一直是「登录中\.\.\.」/);
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p>cash_user 密码错误，请稍后再试</p>'));
    assert.match(await reason('用户名和密码'), /卡在「用户名和密码」：页面提示「\*\*\* 密码错误，请稍后再试」/);
    assert.doesNotMatch(await reason('打开登录页'), /secret-x/);
    await page.evaluate(() => sessionStorage.clear());
    await loginMember(page);
    assert.equal(await page.evaluate(() => sessionStorage.steps), '公告/入口/登录/支付验证/令牌/提交/');
    const shot = async () => {};
    const closed = await baseline(page, 'OP彩票', shot);
    assert.equal(closed.main, 1200);
    assert.equal(closed.game, 0);
    assert.equal(closed.enabled, false);
    await assert.rejects(enterVenue(page, 'OP彩票', closed, shot), /未开启/);
    const second = await baseline(page, 'OP电竞', shot);
    assert.equal(second.game, 0.5);
    assert.equal(second.enabled, false);
    const enabled = await baseline(page, 'OP电竞', shot, true);
    assert.equal(enabled.enabled, true);
    await baseline(page, 'OP彩票', shot, true);
    assert.equal(await page.evaluate(() => (window as any).count), 1);
    assert.equal(await page.evaluate(() => !!(window as any).wrong), false);
    // 自动转账开启过程中先回收历史余额，仍保留回收前的主账户基线和时间。
    await page.setContent(mine.replace('0.50', '6.53').replace('wallet" hidden', 'wallet"'));
    const recovered = await baseline(page, 'OP电竞', async label => {
      if (label !== 'cp-2-1-switch') return;
      await page.getByText('余额：1,200.00', { exact: true }).evaluate(el => { el.textContent = '余额：1,206.00'; });
      await page.getByText('6.53', { exact: true }).evaluate(el => { el.textContent = '0.53'; });
    }, true);
    assert.equal(recovered.game, 6.53);
    assert.equal(recovered.main, 1200);
    assert.equal(recovered.priorReturn, 6);
    await checkJourney(page, at, back + '\n' + into);
    await checkJourney(page, at, back + '\n' + into, true);
    await checkRecover(page);
  } finally {
    for (const [key, value] of old) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await page.unroute('**/*', handler);
  }
}
