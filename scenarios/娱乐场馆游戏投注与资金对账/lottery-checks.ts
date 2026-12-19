// 本地模拟界面，仅对脚本的定位和分支做自检。没有站点地址或外部请求。
import { expect, type Page } from '@playwright/test';
import { playLottery } from './lottery';
import type { Attempt, PlayContext } from './model';

const fixture = String.raw`
<meta charset="utf-8">
<style>.close-btn,.nav-back,.van-nav-bar__left,.new-btn-start { display:block; width:25px; height:25px; }</style>
<main></main>
<script>
  let round = 0, stamp, number, pick, prize, issue, wallet = 20, badTotal = false;
  const show = html => document.querySelector('main').innerHTML = html;
  const order = () => '第' + stamp.slice(0, 10).replaceAll('-', '') + '-' + issue + '期';
  const balance = () => '<span class="balance">余额 ￥ ' + wallet + '</span>';
  function home() {
    show('<div hidden>经典彩票</div><div hidden>即开彩</div><div>经典彩票</div><div>即开彩</div><p class="name" onclick="board()">竞速秒秒彩</p>');
  }
  function board() {
    show('<div>竞速秒秒彩 投注即开 动画开启</div><h6 class="info-text">' + (issue || '') + '期</h6>' +
      '<div>双面盘</div><li class="checkbox active">第一球</li>' +
      '<div class="bet-item"><div class="name da" onclick="choose(this)">大</div></div>' +
      '<div class="bet-item"><div class="name xiao" onclick="choose(this)">小</div></div>' +
      '<div id="total"></div>' + balance() + '<div class="money-item-wrap active">1</div>' +
      '<div class="quick-bet confirm disabled" onclick="preview()">立即投注</div><button>连续开奖</button>' +
      '<div>单期盈利上限</div><div class="btn" onclick="this.hidden=true">知道了</div>');
  }
  function choose(node) {
    pick = node.textContent;
    node.parentNode.classList.add('selected');
    document.querySelector('#total').textContent = badTotal ? '2 注, 2 元' : '1 注, 1 元';
    document.querySelector('.quick-bet').classList.remove('disabled');
  }
  function preview() {
    document.querySelector('main').insertAdjacentHTML('beforeend',
      '<div class="slotMachine no-lkCombo"><span class="new-btn-start" onclick="draw()"></span></div>');
  }
  function draw() {
    round++;
    prize = round === 1 ? 0 : 1.97;
    number = '1234' + String(round).padStart(6, '0');
    stamp = new Date(Date.now() + 8 * 3600000).toISOString().slice(0,19).replace('T',' ');
    issue = String(round).padStart(5, '0');
    wallet = wallet - 1 + prize;
    show('<h6 class="info-text">' + issue + '期</h6>' + balance() +
      '<div class="slotMachine no-lkCombo"><div class="close-btn" onclick="this.parentNode.hidden=true"></div></div>' +
      '<div class="quick-btn recently-bill" onclick="orders()">近期投注</div>');
  }
  function orders() {
    const copy = '<ul class="ordermodal-ul"><li>竞速秒秒彩 ' + order() + ' 第一球大小 - ' +
      pick + ' 投注金额 1 ' + (prize ? '中奖 1.97 元' : '未中奖') + '</li></ul>';
    show(balance() + '<div class="bet-ordermodal"><span class="ordermodal-title">已结注单</span>' +
      copy + copy + '<div class="ordermodal-gobet" onclick="list()">投注记录</div></div>');
  }
  function list() {
    show('<div class="record-list"><span onclick="detail()">' + order() + '</span></div>' +
      '<div role="tab" onclick="ledger()">资金记录</div>');
  }
  function detail() {
    show('<div>投注详情</div><div class="van-nav-bar__left" onclick="list()"></div>竞速秒秒彩' + order() +
      '订单编号：' + number + ' 复制 投注时间：' + stamp + ' (GMT+8) 是否追号：否 玩法：第一球大小' +
      ' 投注内容：' + pick + ' 投注金额：1元 奖金：' + (prize ? '1.97元 状态：已中奖' : '/ 状态：未中奖'));
  }
  function ledger() {
    show('<div class="page-gamerecord"><div class="nav-back" onclick="board()"></div>资金记录 ' +
      (prize ? stamp + ' 竞速秒秒彩 派奖 +1.97元 账变后金额：19.97<br>' : '') +
      stamp + ' 竞速秒秒彩 投注扣款 -1.00元 账变后金额：' + (round === 1 ? '19.00' : '18.00') + '</div>');
  }
  home();
</script>`;

export async function checkLottery(page: Page) {
  await page.setContent('<iframe class="game" width="320" height="550"></iframe>');
  const frame = page.frames().find(f => f.parentFrame() === page.mainFrame())!;
  await frame.setContent(fixture);
  const attempts: Attempt[] = [];
  const actions: string[] = [];
  const ctx: PlayContext = {
    page, venue: 'OP彩票', amount: 1, previous: attempts,
    shot: async () => {},
    submit: async (_, click) => { actions.push('submit'); await click(); },
    startOnce: async click => { actions.push('start'); await click(); },
  };
  for (const row of [
    { before: 20, after: 19, issue: '00001', ticket: '000001', payout: 0 },
    { before: 19, after: 19.97, issue: '00002', ticket: '000002', payout: 1.97 },
  ]) {
    const receipt = await playLottery(ctx);
    expect(receipt).toMatchObject(row);
    attempts.push({ venue: 'OP彩票', amount: 1, status: 'accepted', at: Date.now(), ...receipt });
  }
  await expect(playLottery({ ...ctx, amount: 2 })).rejects.toThrow('仅支持');
  await expect(playLottery({ ...ctx, previous: [{ ...attempts[0], status: 'pending' }] })).rejects.toThrow('待核');
  await frame.evaluate('badTotal = true');
  await expect(playLottery(ctx)).rejects.toThrow('总额不符');
  expect(actions).toEqual(['submit', 'start', 'submit', 'start']);
}
