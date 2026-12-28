// AI 随机试玩的离线自检：用假页面和假 AI，不访问环境。
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { watchBrowser } from './managed-browser';
import { betHistory, clickCard } from '../娱乐场馆游戏投注与资金对账/wallet';
import { privateText, safeReason } from '../娱乐场馆游戏投注与资金对账/evidence';
import { finalReport, frontCheck, frontOrders, matchBets, orderProgress, playVenue, sportOrders, toCheck, venueProgress, visibleItems, Bridge, type Action, type Bet, type Visit } from '../娱乐场馆游戏投注与资金对账/ai';

test.use({ offline: true, viewport: { width: 393, height: 659 }, deviceScaleFactor: 1, isMobile: false });

const game = `<body style="margin:0"><button id=a style="position:absolute;left:10px;top:20px;width:100px;height:40px">甲游戏</button>
<button id=b style="position:absolute;left:150px;top:20px;width:100px;height:40px">乙游戏</button>
<div style="position:absolute;left:10px;top:100px">单注 4.00</div>
<button id=go style="position:absolute;left:10px;top:200px;width:120px;height:40px">确认投注 4.00</button>
<script>window.hits=[];for(const b of document.querySelectorAll('button'))b.onclick=()=>{hits.push(b.id);if(b.id=='go')document.body.insertAdjacentHTML('beforeend','<p style="position:absolute;left:10px;top:300px">投注成功</p>')}</script>`;
// 顶栏标题含全部名称，供不测标题的用例通过核对
const page0 = `<body style="margin:0"><div style="position:absolute;left:150px;top:0">PP电子甲游戏乙游戏新体育</div>
<div style="position:absolute;left:150px;top:30px">全屏</div><button style="position:absolute;left:0;top:0;width:80px;height:40px">充值</button>
<iframe style="position:absolute;left:0;top:100px;width:393px;height:500px;border:0" srcdoc='${game.replace(/'/g, '&#39;')}'></iframe>`;

function ai(actions: (Action | undefined)[]) {
  const asked: string[] = [];
  return { asked, ask: async (text: string) => { asked.push(text); return actions.shift(); } };
}
const go = { x: 60, y: 320 };
const options = [{ name: '甲游戏', x: 60, y: 140 }, { name: '乙游戏', x: 200, y: 140 }];

test('随机抽游戏，投注先记账且只点一次，普通点击不能提交也不能碰资金入口', async ({ page }) => {
  await page.setContent(page0);
  await page.frames()[1].waitForFunction('window.hits');
  expect(await visibleItems(page)).toEqual(expect.arrayContaining([
    { text: '充值', x: 40, y: 20 }, { text: '乙游戏', x: 200, y: 140 }, { text: '确认投注 4.00', x: 70, y: 320 }]));
  const bridge = ai([
    { do: 'bet', stake: 4, ...go },            // 还没抽游戏
    { do: 'tap', x: 20, y: 20 },               // 充值
    { do: 'tap', ...go },                      // 用普通点击提交
    { do: 'tap', x: 999, y: 1 },               // 截图外
    { do: 'pick', options },
    { do: 'bet', stake: 40, ...go },           // 超限
    { do: 'finish' },                          // 还没投
    { do: 'bet', stake: 4, ...go },
    { do: 'bet', stake: 4, ...go },            // 已投满
    { do: 'pick', options },                   // 投后换游戏
    { do: 'finish', note: '未中奖' }]);
  const order: string[] = [];
  const visit = await playVenue(page, 'PP电子', { bridge, count: 1, limit: 10, skip: ['甲'], settle: 0, random: () => 0,
    shot: async l => l + '.png', log: () => {}, record: b => order.push(b.game) });
  expect(await page.frames()[1].evaluate('window.hits')).toEqual(['b', 'go']);
  expect(order).toEqual(['乙游戏']);
  expect(visit).toMatchObject({ picks: ['乙游戏'], note: '未中奖', bets: [{ stake: 4, seen: true }] });
  expect(visit.problem).toBeUndefined();
  const told = bridge.asked.map(t => /上一步：(.+)/.exec(t)?.[1] ?? '');
  for (const [i, why] of [[1, '先用 pick'], [2, '不在本次范围'], [3, '像是投注按钮'], [4, '坐标须在'], [6, '不超过 10'], [7, '还差 1 笔'], [9, '已投满'], [10, '不能再换']] as const) {
    expect(told[i]).toContain(why);
  }
});

test('按类型先抽场馆再抽游戏，指定了游戏就只能玩它', async ({ page }) => {
  await page.setContent(page0);
  await page.frames()[1].waitForFunction('window.hits');
  const chose: string[] = [];
  const bridge = ai([
    { do: 'pick', options },                                      // 还没抽场馆
    { do: 'venue', options: [{ name: 'EB 体育', x: 60, y: 140 }, { name: '新体育' }] }, // 不在画面里，不点
    { do: 'venue', options },                                     // 不能重抽
    { do: 'pick', options: [options[0]] },                        // 不是指定的游戏
    { do: 'pick', options },
    { do: 'bet', stake: 4, ...go }, { do: 'finish' }]);
  const visit = await playVenue(page, '', { bridge, kind: '体育', game: '乙 游戏', chose: v => chose.push(v),
    count: 1, limit: 10, skip: ['EB'], settle: 0, random: () => 0, shot: async l => l + '.png', log: () => {}, record: () => {} });
  expect(chose).toEqual(['新体育']);
  expect(await page.frames()[1].evaluate('window.hits')).toEqual(['b', 'go']);
  expect(visit).toMatchObject({ kind: '体育', venue: '新体育', picks: ['乙游戏'], bets: [{ venue: '新体育' }] });
  for (const [i, why] of [[0, '用 venue 列全'], [1, '先用 venue'], [2, '请滚动找到它'], [3, '不能再换'], [4, '没有指定的']] as const) {
    expect(bridge.asked[i]).toContain(why);
  }
  expect(finalReport('t', 1, [visit], new Map([[visit, '没登记']]), []).text).toMatch(/⏳ 体育（新体育）[\s\S]*待核：/);
});

test('生产投注核不到金额时，AI 要再读一遍，两次一致才点', async ({ page }) => {
  await page.setContent(page0);
  await page.frames()[1].waitForFunction('window.hits');
  const bets: number[] = [];
  const cn = (ms: number) => new Date(ms + 288e5).toISOString().slice(0, 19).replace('T', ' ');
  const row = { do: 'record' as const, stake: 3, time: cn(Date.now() + 5000) };
  const bridge = ai([{ do: 'pick', options }, { do: 'bet', stake: 2, ...go }, { do: 'bet', stake: 3, ...go },
    { do: 'wait', seconds: 1 }, { do: 'bet', stake: 3, ...go }, { do: 'bet', stake: 3, ...go },
    // 没对上注单记录不能结束，旧注单和别的金额不算
    { do: 'finish' }, { ...row, stake: 4 }, { ...row, time: cn(Date.now() - 600_000) }, { ...row, order: 'R100200' }, row, { do: 'finish' }]);
  const visit = await playVenue(page, 'PP电子', { bridge, count: 1, limit: 10, skip: [], settle: 0, real: true, random: () => 0,
    shot: async l => l + '.png', log: () => {}, record: b => bets.push(b.stake) });
  expect(bets).toEqual([3]);
  expect(await page.frames()[1].evaluate('window.hits')).toEqual(['a', 'go']);
  expect(bridge.asked.filter(t => t.includes('还没投注'))).toHaveLength(3);
  expect(bridge.asked[6]).toContain('还有 1 笔没看到注单号');
  expect(bridge.asked[7]).toContain('还有 1 笔没看到注单号');
  expect(bridge.asked[8]).toContain('对不上');
  expect(bridge.asked[9]).toContain('对不上');
  expect(bridge.asked[11]).toContain('现在不需要 record');
  expect(visit.problem).toBeUndefined();
  const report = finalReport('t', 1, [visit], new Map([[visit, frontCheck(visit)]]), []);
  expect(report.ok).toBe(true);
  expect(report.text).toMatch(/注单记录全部对上（未查后台）[\s\S]*「甲游戏」3 元，注单号 R100200（AI 读自截图 step-10）/);
  const lost = { ...visit, bets: visit.bets.map(b => ({ ...b, order: undefined })) };
  expect(finalReport('t', 1, [lost], new Map([[lost, frontCheck(lost)]]), []).text).toMatch(/前台完成，注单待核对[\s\S]*没对上 1 笔[\s\S]*待核：/);
  // 记录里多出一笔，不能通过
  const extra = { ...visit, extra: [{ id: 'R9', at: visit.from, amount: 3 }] };
  expect(finalReport('t', 1, [extra], new Map([[extra, frontCheck(extra)]]), [])).toMatchObject({ ok: false, text: expect.stringContaining('注单记录多出 1 笔') });
});

test('注单记录核对只在生产生效，SIT、UAT 投完照旧结束', async ({ page }) => {
  const play = async (venue: string, real: boolean, orders: boolean) => {
    await page.setContent(`<body style="margin:0"><div>${venue}</div><div>全屏</div><button style="position:absolute;top:100px;width:100px;height:40px">甲桌</button>
      <button style="position:absolute;top:200px;width:100px;height:40px" onclick="window.hits++;r.textContent='投注成功'">确认投注 1</button><p id=r style="position:absolute;top:300px"></p><script>window.hits=0</script>`);
    if (orders) await page.evaluate(fakeOrders);
    const bridge = ai([{ do: 'pick', options: [{ name: '甲桌', x: 50, y: 120 }] }, { do: 'bet', stake: 1, x: 50, y: 220 },
      { do: 'record', time: '2026-12-25 21:05', stake: 1 }, { do: 'wait', seconds: 1 }, { do: 'finish' }]);
    const visit = await playVenue(page, venue, { bridge, count: 1, limit: 20, skip: [], settle: 0, confirm: 500, real,
      shot: async l => l, log: () => {}, record: () => {} });
    return { visit, asked: bridge.asked };
  };
  // 页面有文字时脚本自己读
  const live = (await play('EB真人', true, true)).visit;
  expect(live).toMatchObject({ bets: [{ order: '202612210001' }], extra: [] });
  expect(live.problem).toBeUndefined();
  // OP、EB 体育留给平台「注单」页
  const sport = (await play('EB体育', true, false)).visit;
  expect(sport.problem).toBeUndefined();
  expect(frontCheck(sport).missing).toHaveLength(1);
  for (const orders of [true, false]) {
    const { visit, asked } = await play('EB真人', false, orders);
    expect(visit.problem).toBeUndefined();
    expect(visit.extra).toBeUndefined();
    expect(visit.bets[0].order).toBeUndefined();
    expect(asked[2]).toContain('看清结果后用 finish 结束');
    expect(asked[3]).toContain('现在不需要 record');
  }
});

test('游戏有问题、AI 没有回应、步数用完都会结束并留下原因', async ({ page }) => {
  await page.setContent(page0);
  const run = (actions: (Action | undefined)[], maxSteps = 5) => playVenue(page, 'PP电子', { bridge: ai(actions), count: 1, limit: 10,
    skip: [], settle: 0, maxSteps, shot: async l => l + '.png', log: () => {}, record: () => {} });
  const broken: Action = { do: 'problem', reason: '游戏维护中' };
  expect(await run([broken, broken])).toMatchObject({ problem: '游戏维护中', picture: 'problem.png' });
  expect(await run([undefined])).toMatchObject({ silent: true });
  expect((await run([{ do: 'wait', seconds: 1 }, { do: 'hack' } as never], 2)).problem).toContain('2 步');
});

test('进错场馆不能抽也不能投，第一次报问题先由脚本重新进场', async ({ page }) => {
  const open = (title: string) => page.setContent(`<body style="margin:0"><div style="height:60px">${title}</div>
    <div style="height:30px">全屏</div><button style="width:100px;height:40px" onclick="window.hits=(window.hits||0)+1">甲桌</button>`);
  await page.setContent('<div>IM体育 维护</div>');
  let entered = 0;
  const bridge = ai([
    { do: 'pick', options: [{ name: 'Choice真人', x: 50, y: 10 }] },  // 还在平台页
    { do: 'problem', reason: '维护' },                              // 脚本重新进场，这次进错了
    { do: 'pick', options: [{ name: '甲桌', x: 50, y: 110 }] },
    { do: 'problem', reason: '没抽就放弃' }, { do: 'problem', reason: '还是不行' }]);
  const visit = await playVenue(page, 'EB真人', { bridge, count: 1, limit: 20, skip: [], settle: 0, random: () => 0,
    opener: () => async () => { if (++entered === 1) throw Error('卡片没找到'); await open('Choice真人'); },
    shot: async l => l + '.png', log: () => {}, record: () => {} });
  expect(entered).toBe(2);
  expect(visit).toMatchObject({ picks: [], bets: [], problem: '还是不行' });
  for (const [i, why] of [[0, '卡片没找到'], [1, '还没进入 EB真人'], [2, '先重试一次'], [2, '当前游戏页标题：Choice真人'], [3, '不是 EB真人'], [4, '还没抽过游戏']] as const) {
    expect(bridge.asked[i]).toContain(why);
  }
  expect(await page.evaluate('window.hits')).toBeUndefined();
  await open('EB真人');
  const right = await playVenue(page, 'EB真人', { bridge: ai([{ do: 'pick', options: [{ name: '甲桌', x: 50, y: 110 }] }, undefined]),
    count: 1, limit: 20, skip: [], settle: 0, random: () => 0, shot: async l => l + '.png', log: () => {}, record: () => {} });
  expect(right.picks).toEqual(['甲桌']);
});

test('没登记的场馆：清单写出图片卡片和维护归属，标题核对后才能投，并记下入口', async ({ page }) => {
  await page.route('**/*', r => r.request().url().endsWith('.png') ? r.fulfill({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="80"/>' }) : r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<body style="margin:0">
    <div style="position:absolute;left:0;top:0"><img src="/images/menu/sports/im_1.png" width=150 height=80><b style="position:absolute;left:50px;top:55px">维护</b></div>
    <img src="/images/menu/sports/ai_1.png" width=150 height=80 style="position:absolute;left:200px;top:0" onclick="go()">
    <script>function go(){document.body.innerHTML='<div>'+(window.title0||'AI体育')+'</div><div>全屏</div><button style="position:absolute;left:0;top:100px;width:150px;height:40px" onclick="hits=(window.hits||0)+1;if(hits==2)document.body.append(\\'投注成功\\')">投注 甲 vs 上海体育 5</button>'}</script>` }));
  await page.goto('http://h5.test/');
  await page.waitForFunction('[...document.images].every(i => i.complete)');
  const texts = (await visibleItems(page)).map(i => i.text);
  expect(texts).toEqual(expect.arrayContaining(['维护（只属于这张卡片：[图片] sports/im_1.png）', '[图片] sports/ai_1.png']));
  const learned: unknown[] = [];
  const play = (actions: (Action | undefined)[], opener?: () => () => Promise<void>) => {
    const bridge = ai(actions);
    return playVenue(page, '', { bridge, kind: '体育', count: 1, limit: 20, skip: [], settle: 0, random: () => 0, opener,
      learned: (...a) => learned.push(a), shot: async l => l + '.png', log: () => {}, record: () => {} }).then(visit => ({ visit, bridge }));
  };
  const card = { name: 'AI体育', x: 275, y: 40 }, match = { name: '甲 vs 上海体育', x: 60, y: 120 };
  const bet: Action = { do: 'bet', stake: 5, x: 60, y: 120 };
  const steps: Action[] = [{ do: 'venue', options: [card] }, { do: 'pick', options: [match] }, bet, { do: 'finish' }];
  expect((await play([...steps])).visit.bets).toHaveLength(1);
  expect(learned).toEqual([['AI体育', '体育', '/images/menu/sports/ai_1.png']]);
  // 标题不符，不许抽
  await page.goto('http://h5.test/');
  await page.evaluate("window.title0='IM体育'");
  const wrong = await play([steps[0], steps[1], undefined]);
  expect(wrong.bridge.asked[2]).toContain('现在打开的是「IM体育」，不是 AI体育');
  // 记过入口的由脚本打开，不点 AI 给的坐标
  await page.goto('http://h5.test/');
  let opened = 0;
  await play([{ do: 'venue', options: [{ ...card, x: 1, y: 1 }] }, undefined], () => async () => { opened++; });
  expect(opened).toBe(1);
  // 电子：列表页不能把场馆当游戏，进游戏后标题要和抽中的游戏一致
  await page.goto('http://h5.test/');
  const slot = ai([{ do: 'pick', options: [{ name: 'PG电子', x: 275, y: 40 }] }, { do: 'pick', options: [{ name: '财神', x: 275, y: 40 }] }, bet, undefined]);
  const visit = await playVenue(page, 'JILI电子', { bridge: slot, count: 1, limit: 20, skip: [], settle: 0, random: () => 0,
    shot: async l => l + '.png', log: () => {}, record: () => {} });
  expect(slot.asked[1]).toContain('像是场馆');
  expect(slot.asked[3]).toContain('不是 财神');
  expect(visit.bets).toEqual([]);
});

test('按类型找场馆入口：电子认下拉菜单，真人认卡片，体育认图片文件名，不唯一就不点', async ({ page }) => {
  const open = () => page.setContent(`<ul><li onclick="hits.push('卡片')"><p>PG电子</p></li><li onclick="hits.push('真人')"><p>EVO真人</p></li></ul>
    <span>PG电子</span><span>EVO真人</span><b onclick="menu.hidden=false">全部场馆</b>
    <div id=menu hidden class="adm-popover-inner"><button onclick="hits.push('菜单');s.hidden=false"><span>PG电子</span> (1)</button>
      <button><span>大运电子</span></button><button><span>大运电子</span></button></div><p id=s hidden>请输入游戏名称</p>
    <img width=80 height=80 src="/images/common/menu/sports/im_1.png" onclick="hits.push('IM')"><script>hits=[]</script>`);
  await open();
  await clickCard(page, '电子', 'PG电子');
  await clickCard(page, '真人', 'EVO真人');
  await clickCard(page, '体育', 'IM体育');
  expect(await page.evaluate('hits')).toEqual(['菜单', '真人', 'IM']);
  await open();
  await expect(clickCard(page, '电子', '大运电子')).rejects.toThrow('没有唯一找到场馆入口');
});

test('体育、电竞没看到投注成功就停，点错位置不算投注', async ({ page }) => {
  const play = async (venue: string, after: string) => {
    await page.setContent(`<body style="margin:0"><div>${venue}</div><div>全屏</div>
      <button style="position:absolute;left:0;top:100px;width:100px;height:40px">1.95</button>
      <button id=go style="position:absolute;left:0;top:200px;width:100px;height:40px">投注 1</button><p id=r style="position:absolute;top:300px"></p>
      <script>window.hits=0;go.onclick=()=>{window.hits++;${after}}</script>`);
    const bet: Action = { do: 'bet', stake: 1, x: 50, y: 220 };
    const bridge = ai([{ do: 'pick', options: [{ name: '甲 vs 乙', x: 50, y: 120 }] }, { ...bet, y: 120 }, bet, bet, { do: 'finish' }]);
    const visit = await playVenue(page, venue, { bridge, count: 2, limit: 20, skip: [], settle: 0, confirm: 0, shot: async l => l, log: () => {}, record: () => {} });
    expect(bridge.asked[2]).toContain('不是投注按钮');
    return { visit, bridge, hits: await page.evaluate('window.hits') };
  };
  for (const [venue, after] of [['OP体育', ''], ['OP体育', 'go.remove()'], ['OP电竞', ''], ['OP电竞', "go.remove();r.textContent='投注失败'"]]) {
    const { visit, hits } = await play(venue, after);
    expect(hits).toBe(1);
    expect(visit.bets).toHaveLength(1);
    expect(visit.problem).toContain('没看到投注成功');
  }
  const ok = await play('OP体育', "r.textContent='投注成功'");
  expect(ok.visit.problem).toBe('执行的 AI 长时间没有回应'); // 成功后继续，结果窗没关时不许投第二笔
  expect(ok.bridge.asked[4]).toContain('先关掉再投');
  expect((await play('OP电竞', 'go.remove()')).bridge.asked[3]).toContain('已点一次投注');
  // 投注后跳到未结算列表，原位置是「投注金额」：认本次的注单，不认旧单和别的金额
  const list = (ago: number, stake: string) => `const t=new Date(Date.now()+288e5-${ago}).toISOString().slice(0,19).replace('T',' ');go.outerHTML='<div style="position:absolute;top:200px;width:300px;height:40px">订单时间: '+t+' UTC+8 投注金额: ${stake}</div>'`;
  expect((await play('OP电竞', list(0, '1.000'))).bridge.asked[3]).toContain('已点一次投注');
  for (const after of [list(60_000, '1.000'), list(0, '2.000')]) expect((await play('OP电竞', after)).visit.problem).toContain('没看到投注成功');
});

// 点一次确认，投注记录里就多一笔带单号的注单
const fakeOrders = `(()=>{const box=document.body.appendChild(document.createElement('pre'));box.style.cssText='position:absolute;top:640px;left:0;font-size:1px';let n=0;
  setInterval(()=>{while(n<window.hits){n++;box.textContent+='订单编号：20261221000'+n+'\\n投注时间：'+new Date(Date.now()+288e5).toISOString().slice(0,19).replace('T',' ')+'\\n投注金额：1元\\n'}},50)})()`;

test('前台注单要有单号、投注时间和金额才算', () => {
  const at = Date.parse('2026-12-21T14:13:19+08:00');
  expect(frontOrders('投注详情 订单编号：\n2026122100001\n复制 投注时间：2026-12-21 14:13:19(GMT+8) 投注金额：1元')).toEqual([{ id: '2026122100001', at, amount: 1 }]);
  expect(frontOrders('订单号码: 111111111 订单时间: 2026-12-21 14:13:19 UTC+8 投注金额: 2.000 订单号码: 222222222 订单时间: 2026-12-21 14:14:03 UTC+8 投注金额: 1,000.5').map(r => r.amount)).toEqual([2, 1000.5]);
  expect(frontOrders('投注时间：2026-12-21 14:13:19 投注金额：1元')).toEqual([]);
  expect(frontOrders('投注确认 期号20261221-0940 1 单, 1 元')).toEqual([]);
});

test('平台「注单」页：跳过引导后读 OP 体育的单号、本金和确认时间', async ({ page }) => {
  const order = (stake: string, time: string, id: string) => `<p>本金: ${stake}</p><p>可返还：18.40</p><p>确认: ${time}</p><p>单号: ${id}</p>`;
  process.env.TESTENV_H5_URL = 'http://h5.test/';
  await page.context().setOffline(false);
  await page.route('http://h5.test/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<button onclick="l.innerHTML=op">OP</button><button onclick="l.innerHTML=''">EB</button>
    <button onclick="this.remove();l.innerHTML=''">跳过</button><div id=l>${order('10.00', '11-07 18:14:20', '180000000000000001')}</div>
    <script>const op=${JSON.stringify(order('10.00', '12-21 12:47:46', '1889961415196000002') + order('1,000.00', '12-21 12:47:11', '1889961114213000001'))}</script>` }));
  const read = await betHistory(page, 'OP');
  expect(sportOrders(await read(), '2026')).toEqual([
    { id: '1889961415196000002', at: Date.parse('2026-12-21T12:47:46+08:00'), amount: 10 },
    { id: '1889961114213000001', at: Date.parse('2026-12-21T12:47:11+08:00'), amount: 1000 }]);
});

test('OP彩票投注后由脚本点一次「开始」，之后不能再点开始和再来一次', async ({ page }) => {
  const play = async (delay: number, actions: Action[]) => {
    await page.setContent(`<body style="margin:0"><div>OP彩票</div><div>全屏</div>
      <button style="position:absolute;top:100px;width:100px;height:40px">竞速PK10</button>
      <button style="position:absolute;top:200px;width:100px;height:40px" onclick="setTimeout(()=>d.hidden=false,${delay})">立即投注</button>
      <div id=d hidden><button style="position:absolute;top:300px;width:100px;height:40px" onclick="window.hits++">开始</button>
      <button style="position:absolute;top:400px;width:100px;height:40px" onclick="window.hits++">再来一次</button></div><script>window.hits=0</script>`);
    const bridge = ai([{ do: 'pick', options: [{ name: '竞速PK10', x: 50, y: 120 }] }, { do: 'bet', stake: 1, x: 50, y: 220 }, ...actions]);
    const visit = await playVenue(page, 'OP彩票', { bridge, count: 2, limit: 20, skip: [], settle: 0, confirm: 500, shot: async l => l, log: () => {}, record: () => {} });
    expect(visit.bets).toHaveLength(1);
    return { asked: bridge.asked, hits: await page.evaluate('window.hits') };
  };
  const start: Action = { do: 'tap', x: 50, y: 320 }, more: Action = { do: 'tap', x: 50, y: 420 };
  const auto = await play(0, [start, more, { do: 'bet', stake: 1, x: 50, y: 420 }]);
  expect(auto.hits).toBe(1);
  expect(auto.asked[2]).toContain('脚本已点「开始」');
  expect(auto.asked[3]).toContain('会再投一笔');
  expect(auto.asked[4]).toContain('会再投一笔');
  expect(auto.asked[5]).toContain('不是投注按钮');
  // 动画出来得晚，脚本没点到，AI 可以补点一次
  const late = await play(1500, [{ do: 'wait', seconds: 2 }, start, start]);
  expect(late.hits).toBe(1);
  expect(late.asked[2]).toContain('只能点一次');
  expect(late.asked[5]).toContain('会再投一笔');
});

test('OP彩票弹出确认面板时，脚本核对后点一次，和立即投注算同一笔', async ({ page }) => {
  const play = async (total: string, issue: string, after: string, first: Action[] = [], hasOrders = true) => {
    await page.setContent(`<body style="margin:0"><div>OP彩票</div><div>全屏</div><div>210857期</div><div>210856期</div>
      <button style="position:absolute;top:100px;width:100px;height:40px">极速赛车</button>
      <button style="position:absolute;top:200px;width:100px;height:40px" onclick="d.hidden=false">立即投注</button>
      <div id=d hidden style="position:absolute;top:300px">投注确认<p>期号20261221-${issue}</p><p><b>${total}</b> 元</p>
      <button style="width:100px;height:40px" onclick="window.hits++;${after}">确认投注</button></div><p id=r></p><script>window.hits=0</script>`);
    const bet: Action = { do: 'bet', stake: 1, x: 50, y: 220 };
    const bridge = ai([{ do: 'pick', options: [{ name: '极速赛车', x: 50, y: 120 }] }, ...first, bet, bet, { do: 'finish' }]);
    if (hasOrders) await page.evaluate(fakeOrders);
    const visit = await playVenue(page, 'OP彩票', { bridge, count: 2, limit: 20, skip: [], settle: 0, confirm: 500, shot: async l => l, log: () => {}, record: () => {} });
    return { visit, asked: bridge.asked, hits: await page.evaluate('window.hits') };
  };
  const ok = await play('1 单, 1', '0857', 'd.hidden=true', [{ do: 'tap', x: 50, y: 220, opens: true }]);
  expect(ok.asked[2]).toContain('会直接投注');
  expect(ok.asked[3]).toContain('脚本已点「确认投注」');
  expect(ok.visit).toMatchObject({ bets: [{ stake: 1 }, { stake: 1 }] });
  expect(ok.visit.problem).toBeUndefined();
  expect(ok.hits).toBe(2);
  expect(toCheck(ok.visit)).toBe(true);
  expect(ok.visit.bets.map(b => b.order)).toEqual(['202612210001', '202612210002']);
  // 点了确认但投注记录里没有本次注单：不许 finish，也不去后台查
  const none = await play('1 单, 1', '0857', 'd.hidden=true', [], false);
  expect(none.asked[3]).toContain('还有 2 笔没看到注单号');
  expect(none.asked[4]).toContain('还有 2 笔没看到注单号，先到投注记录');
  expect(toCheck(none.visit)).toBe(false);
  expect(finalReport('t', 2, [none.visit], new Map([[none.visit, '前台没看到注单号，没有查后台']]), []).text).toMatch(/后台未核：前台没看到注单号[\s\S]*没看到注单号，可能没投出去：/);
  for (const [total, issue, after, hits, why] of [['1 单, 1', '0856', '', 0, '当前已到 210857 期，没点确认'], ['2 单, 2', '0857', '', 0, '不是 1 单 1 元'],
    ['1 单, 1', '0857', '', 1, '面板没关'], ['1 单, 1', '0857', "d.hidden=true;r.textContent='投注失败'", 1, '页面提示「投注失败」']] as const) {
    const bad = await play(total, issue, after);
    expect(bad.hits).toBe(hits);
    expect(bad.visit.bets).toHaveLength(1);
    expect(toCheck(bad.visit)).toBe(false);
    expect(bad.visit.problem).toContain(why);
  }
});

test('OP彩票确认面板盖住「开始」、按钮文字拆开或出来得晚，也能点到确认投注', async ({ page }) => {
  const play = async (button: string, wait: number, more: Action[] = []) => {
    await page.setContent(`<body style="margin:0"><div>OP彩票</div><div>全屏</div><div>210941期</div>
      <button style="position:absolute;top:100px;width:100px;height:40px">极速赛车</button>
      <button style="position:absolute;top:200px;width:100px;height:40px" onclick="setTimeout(()=>d.hidden=false,${wait})">立即投注</button>
      <div class=new-btn-start style="position:absolute;top:560px;width:300px;height:40px">开始</div>
      <div id=d hidden style="position:absolute;top:300px;width:393px;height:359px;background:#fff">投注确认<p>期号20261221-0941</p><p>1 单, 1 元</p>
      <div style="position:absolute;top:300px;width:373px;height:50px" onclick="window.hits++;d.hidden=true">${button}</div></div>
      <script>window.hits=0;window.starts=0;document.querySelector('.new-btn-start').onclick=()=>window.starts++;${wait ? '' : 'd.hidden=true'}</script>`);
    if (wait) await page.evaluate("document.querySelector('.new-btn-start').remove()");
    const bridge = ai([{ do: 'pick', options: [{ name: '极速赛车', x: 50, y: 120 }] }, { do: 'bet', stake: 1, x: 50, y: 220 }, ...more]);
    await page.evaluate(fakeOrders);
    const visit = await playVenue(page, 'OP彩票', { bridge, count: 1, limit: 20, skip: [], settle: 0, confirm: 800, shot: async l => l, log: () => {}, record: () => {} });
    return { visit, asked: bridge.asked, hits: await page.evaluate('window.hits') };
  };
  for (const button of ['确认投注', '<span>确认</span> <span>投注</span>']) {
    const { asked, hits } = await play(button, 0, [{ do: 'finish' }]);
    expect(hits).toBe(1);
    expect(asked[2]).toContain('脚本已点「确认投注」');
  }
  // 脚本没等到面板，AI 可以补点一次
  const tap: Action = { do: 'tap', x: 190, y: 625 };
  const late = await play('确认投注', 2500, [{ do: 'wait', seconds: 3 }, tap, tap, { do: 'wait', seconds: 1 }, { do: 'finish' }]);
  expect(late.asked[2]).toContain('用 tap 点一次');
  expect(late.hits).toBe(1);
  expect(late.visit.problem).toBeUndefined();
});

test('OP电竞没填金额或低于最低额都不点投注', async ({ page }) => {
  await page.setContent(`<body style="margin:0"><div>OP电竞</div><div>全屏</div><button style="position:absolute;top:100px;width:100px;height:40px">2.87</button>
    <button style="position:absolute;top:150px;width:40px;height:40px" onclick="m.textContent='1'">1</button><button style="position:absolute;left:60px;top:150px;width:40px;height:40px" onclick="m.textContent='2'">2</button>
    <span id=m style="position:absolute;left:200px;top:150px">2-587</span>
    <button style="position:absolute;top:200px;width:100px;height:40px" onclick="window.hits=(window.hits||0)+1;this.remove()">确认投注</button>`);
  const bet: Action = { do: 'bet', stake: 1, x: 50, y: 220 };
  const bridge = ai([{ do: 'pick', options: [{ name: '甲 vs 乙', x: 50, y: 120 }] }, bet, { do: 'tap', x: 20, y: 170 }, bet,
    { do: 'tap', x: 80, y: 170 }, { ...bet, stake: 2 }, { do: 'finish' }]);
  const visit = await playVenue(page, 'OP电竞', { bridge, count: 1, limit: 20, skip: [], settle: 0, confirm: 0, shot: async l => l, log: () => {}, record: () => {} });
  expect(bridge.asked[2]).toContain('金额没填');
  expect(bridge.asked[4]).toContain('最低 2 元，还没投注');
  expect(await page.evaluate('window.hits')).toBe(1);
  expect(visit).toMatchObject({ bets: [{ stake: 2 }] });
  expect(visit.problem).toBeUndefined();
});

test('OP体育金额框被键盘挡住也能拦低于最低额，灰按钮不点', async ({ page }) => {
  await page.setContent(`<body style="margin:0"><div>OP体育</div><div>全屏</div><button style="position:absolute;top:100px;width:100px;height:40px">1.89</button>
    <input class="match-fund" placeholder="限额 10-50,000" style="position:absolute;top:150px;height:30px"><div style="position:absolute;top:150px;width:393px;height:45px;background:#eee">键盘</div>
    <div id=go class="btn disabled" style="position:absolute;top:200px;width:100px;height:40px" onclick="window.hits=(window.hits||0)+1;r.textContent='投注成功'"><span>投注</span></div><p id=r style="position:absolute;top:300px"></p>`);
  const fill = (value: string, grey = true) => page.evaluate(([v, g]) => {
    document.querySelector('input')!.value = v as string;
    document.querySelector('#go')!.className = g ? 'btn disabled' : 'btn';
  }, [value, grey] as const);
  const bet: Action = { do: 'bet', stake: 10, x: 20, y: 220 };
  const bridge = ai([{ do: 'pick', options: [{ name: '甲 vs 乙', x: 50, y: 120 }] }, bet, { ...bet, stake: 1 }, bet, bet, { do: 'finish' }]);
  const ask = bridge.ask;
  // 第 3 步起已填 1 元，第 4 步填了 10 元但按钮还是灰的，第 5 步按钮可点
  bridge.ask = async text => {
    const n = bridge.asked.length + 1;
    if (n >= 3) await fill(n === 3 ? '1' : '10', n < 5);
    return ask(text);
  };
  const visit = await playVenue(page, 'OP体育', { bridge, count: 1, limit: 20, skip: [], settle: 0, confirm: 0, shot: async l => l, log: () => {}, record: () => {} });
  for (const [i, why] of [[1, '当前注单最低 10 元'], [2, '金额没填'], [3, '最低 10 元，还没投注'], [4, '投注按钮是灰的']] as const) expect(bridge.asked[i]).toContain(why);
  expect(await page.evaluate('window.hits')).toBe(1);
  expect(visit).toMatchObject({ bets: [{ stake: 10, placed: true }] });
  expect(visit.problem).toBeUndefined();
});

test('电子进了游戏却报没画面时，先要求看截图，看过还不行才重试', async ({ page }) => {
  await page.setContent(`<div>财神</div><div>全屏</div><button style="position:absolute;top:100px;width:100px;height:40px">财神</button>`);
  const blank: Action = { do: 'problem', reason: '只有顶栏' };
  const bridge = ai([{ do: 'pick', options: [{ name: '财神', x: 50, y: 120 }] }, blank, blank, blank]);
  // 标题先是场馆名，抽中后变成游戏名
  await page.evaluate(() => { const t = document.querySelector('div')!; t.textContent = 'PP电子'; document.querySelector('button')!.onclick = () => { t.textContent = '财神'; }; });
  const visit = await playVenue(page, 'PP电子', { bridge, count: 1, limit: 20, skip: [], settle: 0, random: () => 0, shot: async l => l, log: () => {}, record: () => {} });
  expect(bridge.asked[1]).toContain('必须用看图工具打开截图');
  expect(bridge.asked[2]).toContain('先用看图工具打开这一步的截图');
  expect(bridge.asked[3]).toContain('先重试一次');
  expect(visit.problem).toBe('只有顶栏');
});

test('截图打码盖住手机号、IP 和会员编号，不盖注单号、数字键盘和赔率', async ({ page }) => {
  await page.setContent(`<div id=pad>${[...'1234567890'].map(n => `<b>${n}</b>`).join('')}<b>00</b></div><div id=odds><i>9.50</i><i>1.17</i><i>9.80</i></div>
    <p id=phone>13800001111</p><p>单号 <i id=phone2>13800001111</i></p><p id=order>单号 123456789012<br>已结算</p><div>订单号码：<i id=order2>123456789013</i></div><p id=ip>10.0.0.1</p><p id=player>PLAYER123</p>`);
  const ids: string[] = [];
  for (const locator of privateText(page.mainFrame())) ids.push(...await locator.evaluateAll(all => all.map(e => e.id)));
  expect(ids.sort()).toEqual(['ip', 'phone', 'phone2', 'player']);
});

test('说明弹窗由脚本点「知道了」关掉，游戏内的也算', async ({ page }) => {
  await page.setContent(`<iframe srcdoc="<div id=m>单期盈利上限<button onclick='m.remove()'>知道了</button></div>"></iframe>`);
  await page.frames()[1].waitForSelector('button');
  const bridge = ai([undefined]);
  await playVenue(page, 'OP彩票', { bridge, count: 1, limit: 20, skip: [], settle: 0, shot: async l => l, log: () => {}, record: () => {} });
  expect(bridge.asked[0]).toContain('已点「知道了」');
  expect(await page.frames()[1].locator('#m').count()).toBe(0);
});

test('电子抽中游戏后由脚本点「真钱游戏」，每次抽中只点一次', async ({ page }) => {
  await page.setContent(`<button style="width:100px;height:40px" onclick="d.hidden=false">财神</button>
    <div id=d hidden>游戏详情<button onclick="window.hits=(window.hits||0)+1">真钱游戏</button><button>免费试玩</button></div>`);
  const bridge = ai([{ do: 'pick', options: [{ name: '财神', x: 50, y: 25 }] }, { do: 'wait', seconds: 1 }, undefined]);
  await playVenue(page, 'PP电子', { bridge, count: 1, limit: 20, skip: [], settle: 0, random: () => 0, shot: async l => l, log: () => {}, record: () => {} });
  expect(await page.evaluate('window.hits')).toBe(1);
  expect(bridge.asked[1]).toContain('脚本已点「真钱游戏」');
});

test('后台按金额和时间认单，漏单和多出的注单都要报', () => {
  const at = Date.parse('2026-12-20T12:00:00+08:00');
  const bet = (offset: number, stake = 4): Bet => ({ venue: 'PP电子', game: '乙', stake, at: at + offset, seen: true });
  const row = (id: string, offset: number, amount = 4) => ({ id, at: at + offset, amount });
  const visit: Visit = { venue: 'PP电子', from: at - 60_000, to: at + 60_000, picks: ['乙'], bets: [bet(0), bet(20_000)] };
  expect(matchBets(visit, [row('1', 2000), row('2', 21_000), row('旧', -600_000)])).toMatchObject({ missing: [], extra: [], total: 3, latest: { id: '2' } });
  const bad = matchBets(visit, [row('1', 2000), row('2', 21_000, 40)]);
  expect(bad.missing).toHaveLength(1);
  expect(bad.extra.map(r => r.amount)).toEqual([40]);
  const good = matchBets(visit, [row('1', 2000), row('2', 21_000)]);
  expect(finalReport('t', 2, [visit], new Map([[visit, good]]), []).ok).toBe(true);
  expect(finalReport('t', 2, [visit], new Map([[visit, bad]]), []).text).toMatch(/没查到 1 笔（当天该场馆共 2 笔，最新一笔 2026-12-20 12:00:21，40 元），后台多出 1 笔（40 元，注单号 2，2026-12-20 12:00:21）[\s\S]*已查到：.+4 元，注单号 1\n/);
  expect(finalReport('t', 2, [visit], new Map(), []).ok).toBe(false);
  // 注单还没出来是待核，不算失败
  const late = finalReport('t', 2, [visit], new Map([[visit, matchBets(visit, [row('1', 2000)])]]), []);
  expect(late.text).toMatch(/前台完成，后台待核对[\s\S]*⏳[\s\S]*没查到 1 笔（当天该场馆共 1 笔，最新一笔 .+，4 元）\n  已查到：.+注单号 1\n  待核：/);
  expect(late.text.match(/待核：/g)).toHaveLength(1);
  // 核单过程中逐笔报查到和没查到的
  const other: Visit = { ...visit, venue: 'OP体育', picks: ['丙'], bets: [{ ...bet(0, 10), venue: 'OP体育', game: '丙' }] };
  const half = matchBets(visit, [row('1', 2000)]);
  expect(orderProgress([visit, other], new Map([[visit, half]]))).toBe(''); // 还没查完一遍
  const progress = orderProgress([visit, other], new Map([[visit, half], [other, matchBets(other, [row('3', 1000, 10)])]]));
  expect(progress).toContain('已查到 2/3 笔');
  expect(progress.match(/✅/g)).toHaveLength(2);
  expect(progress).toMatch(/✅ 已查到 OP体育「丙」10 元，.+，注单号 3/);
  expect(finalReport('t', 1, [{ ...other, bets: [{ ...other.bets[0], order: 'F9' }] }], new Map(), []).text).toContain('注单号 F9');
  expect(progress).toMatch(/⏳ 没查到 PP电子「乙」4 元[\s\S]*当天该场馆共 1 笔/);
  expect(venueProgress({ ...visit, returned: false }, 2, 1, ['PP电子', 'OP彩票'])).toMatch(/^\[场馆进展\] 1\/2 PP电子：「乙」4 元、「乙」4 元，尝试投注 2\/2 笔，余额未确认收回。接着测 OP彩票$/);
  expect(venueProgress({ ...visit, bets: [], problem: '维护' }, 1, 1, ['PP电子', 'OP彩票'])).toContain('PP电子：投注 0/1 笔，问题：维护。接着测');
  expect(orderProgress([visit], new Map([[visit, good]]))).toBe(''); // 都查到了，直接出最终报告
  expect(finalReport('t', 1, [], new Map(), ['中途停止：登录失败']).text).toMatch(/未完成[\s\S]*登录失败/);
  const broken: Visit = { ...visit, bets: [], problem: '维护' };
  expect(finalReport('t', 1, [broken], new Map([[broken, { missing: [], extra: [], total: 0 }]]), []).text).toContain('要不要换一个游戏');
});

test('命令行和脚本能一问一答，最后拿到报告', async ({}, info) => {
  const dir = info.outputPath('bridge');
  const py = (code: string) => execFileSync('python', ['-c', `import runpy,sys;from pathlib import Path
sys.stdout.reconfigure(encoding='utf-8');m=runpy.run_path('scripts/venue-ai.py');d=Path(sys.argv[1]);${code}`, dir], { encoding: 'utf8', stdio: 'pipe' });
  const bridge = new Bridge(dir);
  try {
    const asked = bridge.ask('第一步');
    expect(py(`print(m['wait_next'](d,0)[0])`)).toContain('第一步');
    py(`m['act'](d,'{"do":"wait","seconds":1}')`);
    expect(await asked).toEqual({ do: 'wait', seconds: 1 });
    expect(() => py(`m['act'](d,'{"do":"wait","seconds":1}')`)).toThrow();
    await bridge.say('note', '[核单进展] 已查到 1/2 笔');
    expect(py(`print(m['wait_next'](d,2,patience=0)[0])`)).toMatch(/等待[\s\S]*已查到 1\/2 笔/);
    await bridge.say('done', '[最终报告] 好');
    expect(py(`print(m['wait_next'](d,1))`)).toMatch(/最终报告.*True/s);
  } finally { bridge.close(); }
  // 脚本中断后不会一直等
  expect(py(`import os;d=d/'stale';d.mkdir();(d/'alive').touch();os.utime(d/'alive',(1,1));print(m['wait_next'](d,1))`)).toMatch(/中断.*True/s);
});

test('交互等待断线后不执行迟到动作，保留原轮次并写出最终报告', async ({}, info) => {
  const dir = info.outputPath('guard');
  const bridge = new Bridge(dir, 2000);
  let connected = true;
  bridge.setGuard(() => { if (!connected) throw Error('Browser disconnected'); });
  try {
    const request = bridge.ask('模拟页面');
    await new Promise(resolve => setTimeout(resolve, 30));
    connected = false;
    writeFileSync(info.outputPath('guard', 'answer-1.json'), JSON.stringify({ do: 'tap', x: 20, y: 20 }));
    await expect(request).rejects.toThrow('Browser disconnected');
    await bridge.say('done', '[最终报告] BLOCKED');
    expect(() => new Bridge(dir)).toThrow(/EEXIST/);
    expect(JSON.parse(readFileSync(info.outputPath('guard', 'state.json'), 'utf8'))).toMatchObject({ kind: 'done', text: '[最终报告] BLOCKED' });
  } finally { bridge.close(); }
});

test('连接、页面故障和业务不符分别报告，禁止回显连接参数', () => {
  const address = 'wss://example.invalid/internal?token=sensitive';
  for (const [message, expected] of [
    ['Browser disconnected', '浏览器连接已断开'],
    ['page.screenshot: Target page, context or browser has been closed', '页面或浏览器已关闭'],
    ['Page closed', '页面已关闭'], ['Page crashed', '页面已崩溃'],
    ['page.goto: net::ERR_CONNECTION_REFUSED', '页面加载失败，网络请求异常'],
    ['page.goto: Timeout 30000ms exceeded', '页面加载超时'],
    ['page.screenshot: Timeout 8500ms exceeded', '页面截图超时'],
  ]) expect(safeReason(new Error(message + ' ' + address))).toBe(expected);
  expect(safeReason(new Error('场馆加载异常 ' + address))).not.toContain('sensitive');
  expect(safeReason(new Error('投注金额不符'))).toBe('投注金额不符');
});

test('截图或打开入口时断线不切换为文字操作；普通截图失败不登记活动', async ({ page }) => {
  let touches = 0;
  const guard = { check() {}, async activity() { touches++; } };
  const bridge = ai([undefined]);
  const params = { bridge, count: 1, limit: 10, skip: [], settle: 0, log() {}, record() {}, guard };
  const lost = async (): Promise<never> => { throw Error('Browser disconnected'); };
  await expect(playVenue(page, 'PP电子', { ...params, shot: lost })).rejects.toThrow('Browser disconnected');
  await expect(playVenue(page, 'PP电子', { ...params, shot: async () => 'x', opener: () => lost })).rejects.toThrow('Browser disconnected');
  expect(bridge.asked).toHaveLength(0);
  await playVenue(page, 'PP电子', { ...params, shot: async () => { throw Error('page.screenshot: Timeout'); } });
  expect(bridge.asked).toHaveLength(1);
  expect(touches).toBe(0);
});

test('屏幕操作触发活动登记，AI 等待不触发；断线后即使收到动作也不再点击', async ({ page }) => {
  await page.setContent('<button onclick="window.touched=(window.touched||0)+1">模拟操作</button>');
  let touches = 0, connected = true;
  const guard = { check() { if (!connected) throw Error('Browser disconnected'); }, async activity() { touches++; } };
  const bridge = ai([{ do: 'tap', x: 10, y: 10 }, { do: 'tap', x: 10, y: 10 }]);
  const ask = bridge.ask;
  bridge.ask = async text => {
    expect(touches).toBe(bridge.asked.length === 0 ? 1 : 3);
    if (bridge.asked.length === 1) connected = false;
    return ask(text);
  };
  const visit = playVenue(page, 'PP电子', { bridge, guard, count: 1, limit: 10, skip: [], settle: 0,
    shot: async () => 'ok.png', record() {}, log() {} });
  await expect(visit).rejects.toThrow('Browser disconnected');
  expect(touches).toBe(3);
  expect(bridge.asked).toHaveLength(2);
  expect(await page.evaluate('window.touched')).toBe(1);
});

test('截图成功后活动登记失败，不能降级为“截图失败”继续交互', async ({ page, browser }) => {
  const oldRef = process.env.QA_VENUE_DIRECT_REF;
  process.env.QA_VENUE_DIRECT_REF = 'fixture';
  const guard = watchBrowser(browser, page, async () => { throw Error('fixture-internal-error'); });
  const bridge = ai([undefined]);
  try {
    const visit = playVenue(page, 'PP电子', { bridge, guard, count: 1, limit: 10, skip: [], settle: 0,
      shot: async () => 'ok.png', log() {}, record() {} });
    await expect(visit).rejects.toThrow('受管浏览器活动登记失败');
    expect(bridge.asked).toHaveLength(0);
  } finally {
    guard.dispose();
    if (oldRef === undefined) delete process.env.QA_VENUE_DIRECT_REF;
    else process.env.QA_VENUE_DIRECT_REF = oldRef;
  }
});

test('记账后失联保留尝试，未提交的动作不再执行，报告只提示复核', async ({ page }) => {
  await page.setContent(page0);
  await page.frames()[1].waitForFunction('window.hits');
  const bridge = ai([{ do: 'pick', options }, { do: 'bet', stake: 4, ...go }, { do: 'bet', stake: 4, ...go }]);
  const bets: Bet[] = [];
  const guard = { check() { if (bets.length) throw Error('Browser disconnected'); }, async activity() {} };
  const run = playVenue(page, 'PP电子', { bridge, guard, count: 1, limit: 10, skip: [], settle: 0,
    random: () => 0, shot: async () => 'ok.png', record: bet => bets.push(bet), log() {} });
  await expect(run).rejects.toThrow('Browser disconnected');
  expect(await page.frames()[1].evaluate('window.hits')).toEqual(['a']);
  expect(bridge.asked).toHaveLength(2);
  expect(bets).toHaveLength(1);
  const visit: Visit = { venue: 'PP电子', picks: ['甲游戏'], bets, from: 0, to: Date.now(), interrupted: true, returned: false };
  const prior = { ...visit, venue: 'OP体育', bets: [], interrupted: false, problem: '维护' };
  const report = finalReport('仅自测', 1, [prior, visit], new Map(), []);
  expect(report.ok).toBe(false);
  expect(report.text).toMatch(/BLOCKED[\s\S]*已中断 PP电子[\s\S]*尝试投注 1\/1 笔[\s\S]*待核，不补投/);
  expect(report.text).not.toMatch(/要不要换|部分完成|已查到|✅/);
  expect(venueProgress(visit, 1, 1, ['PP电子', '下一场'])).not.toContain('接着测');
  const outside = finalReport('仅自测', 1, [prior], new Map(), ['[中断] 浏览器连接已断开']);
  expect(outside.text).toContain('BLOCKED');
  expect(outside.text).not.toContain('要不要换');
});
