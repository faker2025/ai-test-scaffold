import type { Page } from '@playwright/test';
import { strict as assert } from 'node:assert';
import { matchOrders, orderDays, queryOrders } from './admin';
import type { Attempt } from './model';
import { localTime } from './run';

// 纯函数回归，示例仅使用虚构标识。不会登录后台或发起查询。
export function checkAdmin() {
  const day = '2026-12-16', user = 'cash_user';
  const at = Date.parse(day + 'T00:00:01+08:00');
  const a: Attempt = { venue: 'OP彩票', status: 'accepted', at, amount: 1, ticket: 'T00001', issue: '00001', payout: 0 };
  const b: Attempt = { ...a, status: 'pending', ticket: 'T00002', issue: '00002', at: at + 1_000, payout: 1.97 };
  // 20261216-02 彩票截图及账变记录。核对派彩，保留「有效提款」原名。
  const labels = ['注单号/IP', '平台/会员', '时间', '游戏场馆', '内容', '注单状态', '结算状态', '投注额', '派彩', '输赢', '有效提款'];
  const first = ['T00001', user, '投注时间：\n' + day + ' 00:00:01', 'OP彩票', '竞速秒秒彩\n期号：20261216-00001', '已结算', '输', '¥1.00', '¥0.00', '¥-1.00', '¥1.00'];
  const second = ['T00002', user, '投注时间：\n' + day + ' 00:00:02', 'OP彩票', '竞速秒秒彩\n期号：20261216-00002', '已结算', '赢', '¥1.00', '¥1.97', '¥0.97', '¥0.97'];
  const run = (rows: string[][]) => matchOrders('OP彩票', user, day, [a, b], labels, rows);
  const good = run([second, first, first]);
  assert.equal(good.rows, 2);
  assert.equal(good.matched, 2);
  assert.strictEqual(good.matchedAttempts[1], b);
  assert.match(good.summary, /后台有效提款 1\.97/);
  for (const label of ['有效投注', '有效投注额', '有效投注金额']) {
    const old = matchOrders('OP彩票', user, day, [b], [...labels.slice(0, -1), label], [second]);
    assert.equal(old.matched, 1);
    assert.ok(old.summary.includes('后台' + label + ' 0.97'));
  }
  assert.throws(() => run([second.map(s => s === '¥1.97' ? '¥0.97' : s)]), /派彩/);
  assert.doesNotMatch(good.summary, /cash_user|T0000/);
  assert.equal(run([first, first]).matched, 1);
  assert.equal(run([]).matched, 0);
  assert.equal(run([second.map((s, i) => i === 4 ? first[4] : s)]).matched, 0);
  assert.throws(() => run([first.map(s => s === user ? 'other' : s)]), /其他会员/);
  assert.throws(() => run([first.map(s => s.replace(day, '2026-12-15'))]), /日期/);
  assert.throws(() => run([first.map(s => s.replace('OP彩票', 'FB体育'))]), /场馆/);

  const football: Attempt = { venue: 'EB体育', status: 'accepted', at, amount: 3, event: '甲队 vs 乙队' };
  const sports = (name: string, live: string) => matchOrders('EB体育', user, day, [football],
    ['注单号/预约投注Id/IP', '平台/会员', '时间', '游戏场馆', '内容', '状态', '投注金额'],
    [['ticket', '平台\n' + user, '投注时间：' + day + ' 00:00:02', 'OB体育', name + ' 是否滚球：' + live, '注单状态：已确认', '¥3.00']]);
  assert.equal(sports('甲队 v 乙队', '否').matched, 1);
  assert.equal(sports('甲队 v 丙队', '否').matched, 0);
  assert.equal(sports('甲队 v 乙队', '是').matched, 0);

  const op: Attempt = { ...football, venue: 'OP体育', amount: 10, at: at + 60_000 };
  const opRow = (seconds: number, name = '甲队 vs 乙队', id = 'A') => {
    const time = new Date(op.at + seconds * 1000 + 8 * 3600_000).toISOString().slice(11, 19);
    return [id, user, '投注时间：' + day + ' ' + time, 'FB体育', '比赛队伍：' + name + '\n是否滚球：否',
      '注单状态：已确认', '¥10.00'];
  };
  const opLabels = ['注单号/IP', '平台/会员', '时间', '游戏场馆', '内容', '状态', '投注金额'];
  const opOrders = (rows: string[][], attempts = [op]) => matchOrders('OP体育', user, day, attempts, opLabels, rows);
  for (const seconds of [-61, -60, 5, 6, 60, 61]) {
    assert.equal(opOrders([opRow(seconds)]).matched, Math.abs(seconds) <= 60 ? 1 : 0);
  }
  assert.equal(opOrders([opRow(6, '甲队U21 vs 乙队')]).matched, 0);
  assert.equal(opOrders([opRow(6)], [{ ...op, event: '甲队' }]).matched, 0);
  assert.equal(opOrders([opRow(6).map(s => s === '¥10.00' ? '¥9.00' : s)]).matched, 0);
  assert.equal(opOrders([opRow(6), opRow(30, '甲队 vs 乙队', 'B')]).matched, 0);
  assert.equal(opOrders([opRow(6)], [op, { ...op }]).matched, 1);
  assert.strictEqual(opOrders([opRow(60, '丙队 vs 丁队')]).possibleAttempts[0], op);
  assert.equal(opOrders([opRow(61)]).possibleAttempts.length, 0);
  const late = { ...op, at: Date.parse('2025-12-31T23:59:55+08:00') };
  const early = { ...op, at: late.at + 10_000 };
  const days = orderDays('OP体育', [late], day);
  assert.deepEqual(days, ['2025-12-31', '2026-01-01']);
  assert.deepEqual(orderDays('OP体育', [early], day), days);
  // EB 无票号时仍是 ±5 秒。23:59:55 的上界正好跨日，提前一秒则只查本日。
  assert.deepEqual(orderDays('EB体育', [{ ...late, venue: 'EB体育' }], day), days);
  assert.deepEqual(orderDays('EB体育', [{ ...late, venue: 'EB体育', at: late.at - 1000 }], day), [days[0]]);
  assert.deepEqual(orderDays('OP体育', [{ ...late, at: late.at - 1000 }], day), days);
  assert.deepEqual(orderDays('OP体育', [], day), [day]);
  const before = opRow(0).map((v, i) => i === 2 ? '投注时间：2025-12-31 23:59:59' : v);
  const after = opRow(0, '甲队 vs 乙队', 'B').map((v, i) => i === 2 ? '投注时间：2026-01-01 00:00:01' : v);
  assert.equal(matchOrders('OP体育', user, days, [late], opLabels, [after]).matched, 1);
  assert.equal(matchOrders('OP体育', user, days, [early], opLabels, [before]).matched, 1);
  assert.equal(matchOrders('OP体育', user, days, [late], opLabels, [before, after]).matched, 0);

  const esports: Attempt = { venue: 'OP电竞', at, placedAt: at + 40_000, amount: 3, ticket: 'T00002', status: 'accepted' };
  const esportsResult = matchOrders('OP电竞', user, day, [esports],
    ['注单号', '平台/会员', '时间', '游戏场馆', '状态', '投注金额', '派彩金额'],
    [['T00002', user, '投注时间：' + day + ' 00:00:41', 'OB电竞', '注单状态：已结算', '¥3.00', '¥0.00']]);
  assert.equal(esportsResult.matched, 1);
  assert.match(esportsResult.summary, /后台派彩 0.00/);
  assert.equal(esportsResult.oddsChecks.size, 0); // 没有原始预览的历史单

  // 20261216-03 体育、20261215-02 电竞的「内容」同格还有香港赔率，核价须识别盘口和完整标签。
  const priced: Attempt = { ...op, status: 'pending', previewOdds: 2.05, oddsPolicy: 'better' };
  const pricedRow = (price: string, id = 'A') => {
    const r = opRow(6, op.event, id);
    r[4] += '\n香港赔率：1.05\n投注盘口：欧洲盘\n' + price;
    return r;
  };
  const okRow = pricedRow('投注赔率： ２.０５０');
  assert.deepEqual(opOrders([okRow], [priced]).oddsChecks.get(priced), { backend: 2.05 });
  assert.equal(opOrders([okRow]).oddsChecks.size, 0);
  const receipt = { ...priced, receiptOdds: 2.05 };
  const receiptOnly = opOrders([pricedRow('投注赔率：-')], [receipt]);
  assert.deepEqual(receiptOnly.oddsChecks.get(receipt), {});
  assert.match(receiptOnly.summary, /后台赔率未核.*回执与预览一致/);
  const separate = matchOrders('OP体育', user, day, [priced], [...opLabels, '成交赔率'], [[...opRow(6), '2.05']]);
  assert.deepEqual(separate.oddsChecks.get(priced), { backend: 2.05 });
  const changed = { ...priced, receiptOdds: 2.1 };
  assert.match(opOrders([okRow], [changed]).oddsChecks.get(changed)?.issue ?? '', /回执赔率/);
  const priceConflict = pricedRow('投注赔率：2.10', 'BET000001');
  const result = opOrders([priceConflict], [receipt]);
  assert.strictEqual(result.matchedAttempts[0], receipt);
  assert.strictEqual(result.possibleAttempts[0], receipt);
  assert.equal(result.oddsChecks.get(receipt)?.backend, 2.1);
  assert.match(result.summary, /后台赔率与预览不符/);
  assert.doesNotMatch(result.summary, /BET000001|cash_user/);
  const booked: Attempt = { ...receipt, status: 'booked', ticket: '000001' };
  assert.match(opOrders([priceConflict], [booked]).summary, /后台赔率与预览不符.*人工复核/);
  const absent: Attempt = { ...receipt, status: 'not-booked' };
  assert.strictEqual(opOrders([priceConflict], [absent]).possibleAttempts[0], absent);
  const ambiguous = opOrders([okRow, priceConflict], [receipt]);
  assert.equal(ambiguous.matched, 0);
  assert.equal(ambiguous.oddsChecks.size, 0); // 不按赔率挑选候选
  for (const bad of ['', '最新赔率：2.05', '投注赔率：2.05元', '投注赔率：2.05\n成交赔率：2.1']) {
    assert.ok(opOrders([pricedRow(bad)], [priced]).oddsChecks.get(priced)?.issue);
  }
  const eb: Attempt = { ...football, previewOdds: 2.39, receiptOdds: 2.39, oddsPolicy: 'better' };
  const ebOrders = matchOrders('EB体育', user, day, [eb], opLabels,
    [['ticket', user, '投注时间：' + day + ' 00:00:02', 'OB体育',
      '比赛队伍：甲队 v 乙队\n是否滚球：否\n香港赔率：1.39\n投注盘口：欧洲盘\n投注赔率：2.39', '注单状态：已确认', '¥3.00']]);
  assert.deepEqual(ebOrders.oddsChecks.get(eb), { backend: 2.39 });
  const reviewed: Attempt = { ...eb, status: 'booked', review: { ref: 'QA-456', at }, ticket: 'T00009' };
  const checkTeam = (pair: string) => matchOrders('EB体育', user, day, [reviewed], opLabels,
    [['T00009', user, '投注时间：' + day + ' 00:00:02', 'OB体育',
      '比赛队伍：' + pair + '\n是否滚球：否\n投注赔率：2.39', '注单状态：已确认', '¥3.00']]);
  assert.equal(checkTeam('甲队 v 乙队').matched, 1);
  assert.equal(checkTeam('甲队 v 乙队U21').matched, 0);
  const game: Attempt = { ...esports, previewOdds: 1.15, oddsPolicy: 'latest' };
  const quotedGame = (content: string) => matchOrders('OP电竞', user, day, [game],
    ['注单号', '平台/会员', '时间', '游戏场馆', '状态', '投注金额', '派彩金额', '内容'],
    [['T00002', user, '投注时间：' + day + ' 00:00:41', 'OB电竞', '注单状态：已结算', '¥3.00', '¥0.00', content]]);
  assert.deepEqual(quotedGame('香港赔率：0.15\n赔率：1.15\n投注盘口：欧洲').oddsChecks.get(game), { backend: 1.15 });
  assert.ok(quotedGame('香港赔率：1.15\n投注盘口：欧洲').oddsChecks.get(game)?.issue);
  assert.ok(quotedGame('赔率：1.15\n投注盘口：香港').oddsChecks.get(game)?.issue);
  const manualGame: Attempt = { ...reviewed, venue: 'OP电竞', placedAt: at + 40_000 };
  const checkGame = (when: string, pair: string) => matchOrders('OP电竞', user, day, [manualGame],
    ['注单号', '平台/会员', '时间', '游戏场馆', '状态', '投注金额', '派彩金额', '内容'],
    [['T00009', user, '投注时间：' + day + ' ' + when, 'OB电竞', '注单状态：已结算', '¥3.00', '¥0.00',
      '联赛名称：模拟\n比赛名称：' + pair + '\n玩法名称：全局 - 获胜']]);
  assert.equal(checkGame('00:00:46', '甲队 vs 乙队').matched, 1);
  assert.equal(checkGame('00:00:46', '丙队 vs 乙队').matched, 0);
  assert.equal(checkGame('00:01:41', '甲队 VS 乙队').matched, 1);
  assert.equal(checkGame('00:01:42', '甲队 VS 乙队').matched, 0);
  const live: Attempt = { venue: 'EB真人', at: op.at, amount: 10, status: 'accepted', event: 'GF08A1', payout: 20 };
  const liveLabels = ['投注ID/IP', '平台/会员', '局号', '投注/结算时间', '游戏场馆', '内容', '状态', '投注金额', '派彩金额'];
  // 内容中保留正确局号以检验脚本严格使用独立的「局号」列。
  const deal = (time: number, id = 'GF08A1', ticket = 'T00003') =>
    [ticket, user, id, '北京投注时间：' + localTime(time), 'OB真人', '局号：GF08A1', '赢', '¥10.00', '¥20.00'];
  const liveOrders = (rows: string[][], a: Attempt = live) => matchOrders('EB真人', user, day, [a], liveLabels, rows);
  for (const badId of ['GF08A10', 'XGF08A1', 'GF08A', '']) {
    assert.equal(liveOrders([deal(live.at, badId)]).matched, 0);
    assert.equal(liveOrders([deal(live.at, badId)], { ...live, ticket: 'T00003', status: 'booked' }).matched, 0);
  }
  assert.equal(liveOrders([deal(live.at)], { ...live, event: undefined }).matched, 0);
  assert.equal(liveOrders([deal(live.at, 'GH40B1')], { ...live, event: 'GH40B1' }).matched, 1);
  assert.equal(liveOrders([deal(live.at), deal(live.at, 'GF08A1', 'T00004')]).matched, 0);
  assert.throws(() => liveOrders([deal(live.at)], { ...live, payout: 0 }), /派彩/);
  assert.throws(() => matchOrders('EB真人', user, day, [live],
    liveLabels.map(v => v === '局号' ? '其他' : v), [deal(live.at)]), /表头/);

  const spin: Attempt = { venue: 'PP电子', at, amount: 4, status: 'accepted', payout: 0 };
  const row = ['ＰＰ电子 ', user, 'A', 'vs5joker - 小丑珠宝', day + ' 00:00:03', '¥4.00', '¥0.00', '¥-4.00'];
  const slotLabels = ['游戏场馆', '平台/会员', '投注ID/IP', '游戏id-游戏名称', '投注时间', '投注金额', '派彩金额', '输赢金额'];
  const slots = (rows: string[][], attempts = [spin], headers = slotLabels) =>
    matchOrders('PP电子', user, day, attempts, headers, rows);
  assert.equal(slots([row]).slotPayouts.get(spin), 0);
  assert.equal(slots([row, row]).matched, 1);
  assert.equal(slots([row], [spin, { ...spin }]).slotPayouts.size, 0);
  assert.equal(slots([row, row.map(v => v === 'A' ? 'B' : v)]).matched, 0);
  const winner = { ...spin, before: 100, after: 106, payout: 10 };
  const winRow = [...row.slice(0, 6), '¥10.00', '¥6.00'];
  const win = slots([winRow], [winner]);
  assert.strictEqual(win.matchedAttempts[0], winner);
  assert.match(win.summary, /后台派彩 10\.00/);
  assert.throws(() => slots([row], [winner]), /派彩/);
  const unpaid: Attempt = { ...winner, payout: undefined };
  assert.equal(slots([winRow], [unpaid]).slotPayouts.get(unpaid), 10);
  assert.throws(() => slots([winRow], [winner], slotLabels.slice(0, 6)), /表头/);
  const pending: Attempt = { ...spin, event: '小丑珠宝', status: 'pending', payout: undefined };
  assert.equal(slots([winRow], [pending]).slotPayouts.get(pending), 10);
  const identified = winRow.map((v, i) => i === 2 ? 'TEST123456789' : v);
  const masked = slots([identified], [pending]).summary;
  assert.match(masked, /尾号 …456789/);
  assert.ok(!masked.includes('TEST123') && !slots([identified, winRow], [pending]).summary.includes('尾号'));
  assert.match(slots([winRow], [{ ...pending, status: 'booked', ticket: 'A' }]).summary, /人工核实/);
  const fractional = row.map((v, i) => i === 6 ? '¥1.60' : v);
  const old = { ...pending, payout: 1 };
  assert.equal(slots([fractional], [old]).slotPayouts.get(old), 1.6);
  assert.equal(old.payout, 1);
  for (const bad of ['-0.01', '1,60', '—', '', 'Infinity']) {
    assert.throws(() => slots([row.map((v, i) => i === 6 ? bad : v)], [pending]), /派彩|金额/);
  }
  for (const bad of ['vs5joker - 小丑珠宝2', '不同游戏 - 小丑珠宝', '小丑珠宝特别版']) {
    assert.equal(slots([row.map((v, i) => i === 3 ? bad : v)], [pending]).slotPayouts.size, 0);
  }
  assert.equal(slots([row.map((v, i) => i === 5 ? '¥5.00' : v)], [pending]).slotPayouts.size, 0);
  const spinAt = (time: number, id = 'B') => fractional.map((v, i) => i === 2 ? id : i === 4 ? localTime(time) : v);
  const withinDay = { ...pending, at: op.at };
  for (const seconds of [-61, -60, -6, 5, 6, 60, 61]) {
    const time = op.at + seconds * 1000;
    const expected = Math.abs(seconds) <= 60 ? 1 : 0;
    assert.equal(liveOrders([deal(time)]).matched, expected);
    assert.equal(slots([spinAt(time)], [withinDay]).matched, expected);
  }
  const nearMidnight = late.at - 50_000;
  const nextDay = nearMidnight + 60_000;
  const lateLive = { ...live, at: nearMidnight }, lateSpin = { ...pending, at: nearMidnight };
  assert.deepEqual(orderDays('EB真人', [lateLive], day), days);
  assert.deepEqual(orderDays('PP电子', [lateSpin], day), days);
  assert.equal(matchOrders('EB真人', user, days, [lateLive], liveLabels, [deal(nextDay)]).matched, 1);
  assert.equal(matchOrders('PP电子', user, days, [lateSpin], slotLabels, [spinAt(nextDay)]).slotPayouts.get(lateSpin), 1.6);
  assert.equal(matchOrders('PP电子', user, days, [lateSpin], slotLabels,
    [spinAt(nextDay), spinAt(nearMidnight, 'C')]).slotPayouts.size, 0);

  // 旧轮次重叠候选不可错领，人工按唯一单尾结案后可正确分配。
  const close = { ...pending, at: at + 11_000 };
  const nearRow = spinAt(close.at, 'T00002');
  assert.equal(slots([row], [spin, close]).matched, 0);
  assert.equal(slots([row, nearRow], [spin, close]).matched, 0);
  const oldPair: Attempt[] = [{ ...spin, before: 100, after: 96 },
    { ...close, status: 'accepted', before: 96, after: 93.6, payout: 1.6 }];
  assert.equal(slots([nearRow, row], oldPair).matched, 2);
  assert.equal(slots([nearRow, row], oldPair.map(a => ({
    ...a, slotBalance: { before: a.before!, after: a.after! },
  }))).matched, 0);
  assert.equal(slots([row, nearRow], [spin, { ...close, status: 'booked', ticket: 'T00002' }]).matched, 2);
  // 125 秒时即使首笔晚 60 秒、次笔早 60 秒，按实际流水对象仍可独立取出派彩。
  const nextSpin = { ...pending, at: at + 125_000 };
  const nextRow = spinAt(nextSpin.at - 60_000);
  const far = slots([nextRow, row.map((v, i) => i === 4 ? localTime(at + 60_000) : v)], [spin, nextSpin]);
  assert.equal(far.matched, 2);
  assert.equal(far.slotPayouts.get(spin), 0);
  assert.equal(far.slotPayouts.get(nextSpin), 1.6);
  assert.deepEqual(slots([row], [spin, nextSpin]).possibleAttempts, [spin]);
  assert.deepEqual(slots([row, nextRow], [spin, nextSpin]).possibleAttempts, [spin, nextSpin]);
  const unbooked: Attempt = { ...nextSpin, status: 'not-booked' };
  assert.deepEqual(slots([row], [spin, unbooked]).possibleAttempts, [spin]);
  const conflict = slots([row, nextRow], [spin, unbooked]);
  assert.deepEqual(conflict.matchedAttempts, [spin]);
  assert.deepEqual(conflict.possibleAttempts, [spin, unbooked]);
}

// 传入独立的空白页。iframe 模拟自动完成框失焦与响应后清空，所有请求由本机拦截。
export async function checkAdminUI(page: Page) {
  const day = '2026-12-16', member = 'cash_user';
  let requests = 0;
  await page.route('**/*', route => {
    if (route.request().url() !== 'https://example.invalid/query') return route.abort();
    requests++;
    return route.fulfill({ json: [], headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.setContent('<button>彩票游戏记录</button><button>注单-彩票游戏记录</button><iframe></iframe>');
  const frame = page.frames()[1];
  await frame.setContent(`
    <h2>彩票注单</h2>
    <div class="ant-select-selector" onclick="optionsBox.hidden=false;const option=optionsBox.lastElementChild;option.textContent='加载中';setTimeout(()=>option.textContent='ＯＰ彩票 ',250)">
      <span class="ant-select-selection-item">其他</span>
    </div>
    <div class="ant-select-dropdown" id="optionsBox" hidden>
      <div class="ant-select-item-option-content" onclick="document.querySelector('.ant-select-selection-item').textContent=this.textContent;optionsBox.hidden=true">ＯＰ彩票 </div>
    </div>
    <input id="minCreateTime"><input id="maxCreateTime">
    <div><span>用户登录名：</span><input id="rc_select_2" value="old"
      onkeydown="if(event.key==='Escape')this.value=''"
      onblur="if(document.body.dataset.clear==='before')this.value=''"></div>
    <button>重 置</button>
    <button class="ant-btn-primary" onclick="runQuery()">查 询</button>
    <div class="ant-table-wrapper">
      <table><thead class="ant-table-thead"><tr><th>注单号/IP</th><th>平台/会员</th></tr></thead></table>
      <div class="ant-empty">加载中</div>
    </div>
    <script>
      async function runQuery() {
        const input = document.querySelector('#rc_select_2');
        document.body.dataset.member = input.value;
        document.querySelector('.ant-btn-primary').classList.add('ant-btn-loading');
        await fetch('https://example.invalid/query');
        const blank = document.querySelector('.ant-empty');
        if (blank) setTimeout(()=>blank.textContent='暂无数据', 250);
        if (document.body.dataset.clear === 'after') input.value = '';
        document.querySelector('.ant-btn-primary').classList.remove('ant-btn-loading');
      }
    </script>`);
  let evidence = 0;
  const run = async (clear: string) => {
    await frame.locator('body').evaluate((body, v) => { body.dataset.clear = v; }, clear);
    return queryOrders(page, 'OP彩票', member, day, [], async masks => {
      assert.ok(masks.length >= 2);
      evidence++;
    });
  };
  await assert.rejects(run('before'), /筛选条件不符/);
  assert.equal(requests, 0);
  await assert.rejects(run('after'), /筛选条件不符/);
  assert.equal(requests, 1);
  assert.equal(evidence, 0);
  for (let i = 0; i < 2; i++) {
    assert.equal((await run('none')).rows, 0);
    assert.equal(await frame.locator('body').getAttribute('data-member'), member);
  }
  assert.equal(requests, 3);
  assert.equal(evidence, 2);

  // 空表只证明筛选流程。用有订单的真实列布局走完表格读取和匹配。
  await frame.locator('.ant-table-wrapper').evaluate((element, { day, member }) => {
    element.innerHTML = `<table><thead class="ant-table-thead"><tr>
      <th>注单号/IP</th><th>平台/会员</th><th>时间</th><th>游戏场馆</th><th>内容</th>
      <th>注单状态</th><th>结算状态</th><th>投注额</th><th>派彩</th><th>输赢</th><th>有效提款</th>
      </tr></thead><tbody><tr class="ant-table-row">
      <td>T00002</td><td>会员账号：${member}</td><td>投注时间：${day} 00:00:02</td><td>OP彩票</td>
      <td>竞速秒秒彩<br>期号：20261216-00002</td><td>已结算</td><td>赢</td>
      <td>¥1.00</td><td>¥1.97</td><td>¥0.97</td><td>¥0.97</td></tr></tbody></table>`;
  }, { day, member });
  const attempt: Attempt = { venue: 'OP彩票', status: 'accepted', at: Date.parse(day + 'T00:00:02+08:00'),
    amount: 1, ticket: 'T00002', issue: '00002', payout: 1.97 };
  const result = await queryOrders(page, 'OP彩票', member, [day], [attempt], async () => {});
  assert.equal(result.matched, 1);
  assert.match(result.summary, /后台有效提款 0\.97/);

  // 后台一次没返回时刷新重查，连续三次失败才停止。
  const html = '<button>彩票游戏记录</button><button>注单-彩票游戏记录</button><iframe srcdoc="' +
    (await frame.content()).replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"></iframe>';
  let failures = 0, loads = 0;
  await page.route('https://example.invalid/**', route => {
    if (!route.request().url().endsWith('/query')) {
      loads++;
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    }
    return route.fulfill({ status: failures-- > 0 ? 500 : 200, json: [], headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  for (const [failed, reloads] of [[1, 1], [3, 2]]) {
    await page.goto('https://example.invalid/admin');
    failures = failed;
    loads = 0;
    const query = queryOrders(page, 'OP彩票', member, [day], [attempt], async () => {});
    if (failed === 1) assert.equal((await query).matched, 1);
    else await assert.rejects(query, /查单请求失败/);
    assert.equal(loads, reloads);
  }
}
