// AI 随机试玩的离线自检：用假页面和假 AI，不访问环境。
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { finalReport, matchBets, playVenue, visibleItems, Bridge, type Action, type Bet, type Visit } from '../娱乐场馆游戏投注与资金对账/ai';

test.use({ offline: true, viewport: { width: 393, height: 659 }, deviceScaleFactor: 1, isMobile: false });

const game = `<body style="margin:0"><button id=a style="position:absolute;left:10px;top:20px;width:100px;height:40px">甲游戏</button>
<button id=b style="position:absolute;left:150px;top:20px;width:100px;height:40px">乙游戏</button>
<div style="position:absolute;left:10px;top:100px">单注 4.00</div>
<button id=go style="position:absolute;left:10px;top:200px;width:120px;height:40px">确认投注 4.00</button>
<script>window.hits=[];for(const b of document.querySelectorAll('button'))b.onclick=()=>hits.push(b.id)</script>`;
const page0 = `<body style="margin:0"><button style="position:absolute;left:0;top:0;width:80px;height:40px">充值</button>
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
  const visit = await playVenue(page, '', { bridge, kind: '体育', game: '乙 游戏', skipVenues: ['EB'], chose: v => chose.push(v),
    count: 1, limit: 10, skip: [], settle: 0, random: () => 0, shot: async l => l + '.png', log: () => {}, record: () => {} });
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
  const bridge = ai([{ do: 'pick', options }, { do: 'bet', stake: 2, ...go }, { do: 'bet', stake: 3, ...go },
    { do: 'wait', seconds: 1 }, { do: 'bet', stake: 3, ...go }, { do: 'bet', stake: 3, ...go }, { do: 'finish' }]);
  const visit = await playVenue(page, 'PP电子', { bridge, count: 1, limit: 10, skip: [], settle: 0, real: true, random: () => 0,
    shot: async l => l + '.png', log: () => {}, record: b => bets.push(b.stake) });
  expect(bets).toEqual([3]);
  expect(await page.frames()[1].evaluate('window.hits')).toEqual(['a', 'go']);
  expect(bridge.asked.filter(t => t.includes('还没投注'))).toHaveLength(3);
  const report = finalReport('t', 1, [visit], new Map(), []);
  expect(report.ok).toBe(false);
  expect(report.text).toMatch(/后台待核对[\s\S]*待核：.+「甲游戏」3 元/);
});

test('游戏有问题、AI 没有回应、步数用完都会结束并留下原因', async ({ page }) => {
  await page.setContent(page0);
  const run = (actions: (Action | undefined)[], maxSteps = 5) => playVenue(page, 'PP电子', { bridge: ai(actions), count: 1, limit: 10,
    skip: [], settle: 0, maxSteps, shot: async l => l + '.png', log: () => {}, record: () => {} });
  expect(await run([{ do: 'problem', reason: '游戏维护中' }])).toMatchObject({ problem: '游戏维护中', picture: 'problem.png' });
  expect(await run([undefined])).toMatchObject({ silent: true });
  expect((await run([{ do: 'wait', seconds: 1 }, { do: 'hack' } as never], 2)).problem).toContain('2 步');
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
  expect(finalReport('t', 2, [visit], new Map([[visit, bad]]), []).text).toMatch(/没查到 1 笔（当天该场馆共 2 笔，最新一笔 2026-12-20 12:00:21，40 元），后台多出 1 笔（40 元）/);
  expect(finalReport('t', 2, [visit], new Map(), []).ok).toBe(false);
  // 注单还没出来是待核，不算失败
  const late = finalReport('t', 2, [visit], new Map([[visit, matchBets(visit, [row('1', 2000)])]]), []);
  expect(late.text).toMatch(/前台完成，后台待核对[\s\S]*⏳[\s\S]*没查到 1 笔（当天该场馆共 1 笔，最新一笔 .+，4 元）\n  待核：/);
  expect(late.text.match(/待核：/g)).toHaveLength(1);
  expect(finalReport('t', 1, [], new Map(), ['中途停止：登录失败']).text).toMatch(/未完成[\s\S]*登录失败/);
  const broken: Visit = { ...visit, bets: [], problem: '维护' };
  expect(finalReport('t', 1, [broken], new Map([[broken, { missing: [], extra: [], total: 0 }]]), []).text).toContain('要不要换一个游戏');
});

test('命令行和脚本能一问一答，最后拿到报告', async ({}, info) => {
  const dir = info.outputPath('bridge');
  const py = (code: string) => execFileSync('python', ['-c', `import runpy,sys;from pathlib import Path
sys.stdout.reconfigure(encoding='utf-8');m=runpy.run_path('scripts/venue-ai.py');d=Path(sys.argv[1]);${code}`, dir], { encoding: 'utf8' });
  const bridge = new Bridge(dir);
  try {
    const asked = bridge.ask('第一步');
    expect(py(`print(m['wait_next'](d,0)[0])`)).toContain('第一步');
    py(`m['act'](d,'{"do":"wait","seconds":1}')`);
    expect(await asked).toEqual({ do: 'wait', seconds: 1 });
    expect(() => py(`m['act'](d,'{"do":"wait","seconds":1}')`)).toThrow();
    await bridge.say('done', '[最终报告] 好');
    expect(py(`print(m['wait_next'](d,1))`)).toMatch(/最终报告.*True/s);
  } finally { bridge.close(); }
  // 脚本中断后不会一直等
  expect(py(`import os;(d/'state.json').unlink();os.utime(d/'alive',(1,1));print(m['wait_next'](d,1))`)).toMatch(/中断.*True/s);
});
