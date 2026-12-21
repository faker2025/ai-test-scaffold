import { strict as assert } from 'node:assert';
import type { Page, Route } from '@playwright/test';
import { localTime } from '../娱乐场馆游戏投注与资金对账/run';
import { matchSports, pollSports, sportsDays, verifySports } from './admin';
import { labelOf, providers, type Leg, type Order } from './model';

// 表头与单关标记来自场馆 20261216-03，FB 及 OB 串关标题和分段来自体育 20261216-01。
const headers = ['注单号/预约投注Id/IP', '平台/会员', '时间', '游戏场馆', '玩法名称', '内容', '比赛', '状态', '投注金额', '输赢金额'];
const member = 'cash_user';
const at = Date.parse('2025-12-31T23:59:50+08:00');
const first: Leg = { home: '甲队', away: '乙队', odds: '1.87', pick: '大 2.5' };
const second: Leg = { home: '丙队', away: '丁队', odds: '2.01', pick: '小 2/2.5' };
const days = ['2025-12-31', '2026-01-01'];

function row(o: Order, id: string, ms = 0) {
  const op = o.provider === 'OP';
  const title = o.kind === 'single' ? (op ? '1x1*1' : '单关') : (op ? '2x1*1 共2注' : '2串1 共2注');
  const detail = o.legs.map((leg, i) => [o.kind === 'double' ? '-----\n【第' + (i + 1) + '场】' : '',
    '赛事类型：足球', '联赛名称：模拟联赛',
    '比赛队伍：' + leg.home + (op ? ' vs ' : ' v ') + leg.away, '是否滚球：否', '投注盘口：欧洲盘',
    '投注赔率：' + leg.odds, '投注内容：' + leg.pick].join('\n'));
  return ['MOCK' + id + '\n-----', 'pc\n-----\n会员账号：' + member + '\n三方账号：guest',
    '投注时间：' + localTime(o.at + ms) + '\n确认时间：' + localTime(o.at), op ? 'FB体育' : 'OB体育',
    '大小', [title, ...detail].join('\n'), '模拟联赛', '注单状态：已确认\n-----\n结算状态：未结算',
    '¥' + o.amount.toFixed(2), '¥0.00'];
}

export async function checkAdmin(page?: Page) {
  const orders: Order[] = [];
  for (const provider of providers) {
    const single: Order = { provider, kind: 'single', amount: 10, at, legs: [first], ticket: 'A001' };
    const pair: Order = { provider, kind: 'double', amount: 10, at, legs: [first, second] };
    orders.push(single, pair);
    const one = row(single, 'A001'), two = row(pair, 'B002', 6000);
    const match = (cells: string[][], expected = [pair]) =>
      [...matchSports(provider, member, days, expected, { headers, cells }).matched.keys()].map(o => labelOf(o.provider, o.kind));
    assert.deepEqual(match([two, one, two], [single, pair]), [labelOf(provider, 'single'), labelOf(provider, 'double')]);
    const evidence: string[] = [];
    matchSports(provider, member, days, [pair], { headers, cells: [two] }, s => evidence.push(s));
    assert.equal(evidence.length, 1);
    assert.match(evidence[0], /23:59:56，已确认，未结算，本金 10\.00，已匹配 2 场，注单号 MOCKB002$/);
    assert.doesNotMatch(evidence[0], /guest|cash_user/);
    // 时间和金额相符但赔率不同：不认领，写出单号供人工对照
    const wrong = matchSports(provider, member, days, [pair], { headers, cells: [two.map(v => v.replace('2.01', '1.87'))] });
    assert.deepEqual([wrong.matched.size, wrong.near.get(pair), wrong.total], [0, ['MOCKB002'], 1]);
    assert.equal(match([row({ ...pair, legs: [second, first] }, 'B002')]).length, 1);
    assert.equal(match([two.map(v => v.replace(' 共2注', ''))]).length, 1);
    assert.equal(match([two.map(v => v.replace('小 2/2.5', '小 2.00/2.50'))]).length, 1);
    assert.equal(match([one, row({ ...single, legs: [second] }, 'C003')]).length, 0);
    assert.equal(match([two], [single]).length, 0);
    assert.equal(match([row(single, 'A002')], [single]).length, 0);
    for (const ms of [-61000, -60000, 60000, 61000]) {
      assert.equal(match([row(pair, 'B002', ms)]).length, Math.abs(ms) <= 60000 ? 1 : 0);
    }
    // 队名截断、错腿赔率和方向、混入滚球、缺第二场、串型不明、金额错误均不认领。
    for (const [from, to] of [
      ['丙队', '丙队U21'], ['丙队', '甲队'], ['2.01', '1.87'], ['小 2/2.5', '大 2/2.5'],
      ['欧洲盘', '香港盘'], ['小 2/2.5', '小 2.25'], ['是否滚球：否', '是否滚球：是'],
      ['已确认', '未确认'], ['¥10.00', '¥20.00'],
      [provider === 'OP' ? '2x1*1 共2注' : '2串1 共2注', '串关'],
      ['共2注', '共3注'], ['共2注', '共1注'],
    ]) assert.equal(match([two.map(v => v.replace(from, to))]).length, 0);
    assert.equal(match([row({ ...pair, legs: [first] }, 'D004')]).length, 0);
    assert.equal(match([row({ ...pair, legs: [first, first] }, 'D004')]).length, 0);
    assert.throws(() => match([two, row(pair, 'D004')]), /候选/);
    assert.throws(() => match([two, row(pair, 'B002', 2000)]), /不一致/);
    assert.throws(() => match([two], [{ ...pair, legs: [first, { ...first, home: first.away, away: first.home }] }]), /独立/);
    assert.throws(() => match([two], [pair, pair]), /重复/);
    assert.throws(() => match([two], [{ ...pair, amount: 11 }]), /超限/);
    assert.throws(() => match([two.map(v => v.replace(member, 'guest').replace('三方账号：guest', '三方账号：' + member))]), /会员账号/);
    assert.throws(() => match([two.map(v => v.replace(/^(OB|FB)体育$/, '其他'))]), /场馆/);
    assert.throws(() => match([two.map(v => v.replace(days[0], '2025-12-30'))]), /日期/);
    assert.throws(() => matchSports(provider, member, days, [pair], { headers: headers.slice(0, 5), cells: [] }), /表头/);
  }
  assert.deepEqual(sportsDays(orders, at), [days[0]]);
  assert.deepEqual(sportsDays(orders, at + 60000), days);
  // 两场馆共用一个复查时钟。跨午夜重算查询日期，命中时停止，日志不能暴露会员。
  const poll = (visible: number, start = 0) => {
    let t = start;
    const times: number[] = [], shown: string[] = [], logged: string[] = [];
    const result = pollSports(member, orders, async (provider, range) => {
      assert.deepEqual(range, t === 0 ? [days[0]] : days);
      times.push(t);
      const current = orders.filter(o => o.provider === provider);
      return { headers, cells: (t >= visible ? current : current.slice(0, 1)).map(o =>
        row(o, o.kind === 'single' ? 'A001' : 'B002')) };
    }, msg => { assert.doesNotMatch(msg, /cash_user|guest/); logged.push(msg); },
    { now: () => at + t * 60000, wait: async ms => { t += ms / 60000; } }, text => shown.push(text));
    return { result, times, shown, logged };
  };
  for (const [visible, start, expected] of [
    [0, 0, [0, 0]], [2, 0, [0, 0, 1, 1, 2, 2]], [8, 7.5, [7.5, 7.5, 8, 8]],
  ] as const) {
    const p = poll(visible, start);
    await p.result;
    assert.deepEqual(p.times, expected);
    assert.match(p.shown.at(-1)!, /已对上 4\/4 张[\s\S]*全部对上/);
  }
  const absent = poll(Infinity);
  await assert.rejects(absent.result, /禁止补投/);
  // 没变化时每 5 分钟报一次，执行记录里同样的内容不重复
  assert.equal(absent.shown.length, 7);
  assert.match(absent.shown[0], /已对上 2\/4 张\n- ✅ 已查到 OP 单关 10 元，.+，注单号 MOCKA001\n- ⏳ 没查到 OP 2 串 1 10 元，.+共 1 条，没有时间和金额相符的\n[\s\S]*每分钟查一次，最晚 2026-01-01 00:29:50 结束/);
  assert.match(absent.shown[6], /已到截止时间/);
  assert.equal(new Set(absent.logged).size, absent.logged.length);
  assert.equal(absent.logged.filter(s => s.startsWith('⏳ 没查到')).length, 2);
  assert.deepEqual(absent.times, Array.from({ length: 62 }, (_, i) => Math.floor(i / 2)));
  const late = poll(Infinity, 31);
  await assert.rejects(late.result, /禁止补投/);
  assert.deepEqual(late.times, [31, 31]);
  await assert.rejects(pollSports(member, orders, async () => { throw Error('查询异常'); }, () => {},
    { now: () => at, wait: async () => assert.fail('查询失败不能当作查空继续等待') }), /查询异常/);
  if (page) await checkTable(page, orders.map(o => ({ ...o, at: at - 3600000 })));
}

// 用本地页面走完整的场馆切换、会员输入、日期回读和对单。不加载线上站点或真实账号。
async function checkTable(page: Page, orders: Order[]) {
  const calls: string[] = [], evidence: string[] = [];
  const route = async (r: Route) => {
    const url = new URL(r.request().url());
    if (url.origin !== 'https://sports.invalid') return r.abort();
    const hall = decodeURIComponent(url.pathname);
    if (hall !== '/FB体育' && hall !== '/OB体育') return r.abort();
    const provider = hall === '/FB体育' ? 'OP' : 'EB';
    calls.push(provider);
    const rows = orders.filter(o => o.provider === provider).map(o => row(o, o.kind === 'single' ? 'A001' : 'B002'));
    return r.fulfill({ json: rows, headers: { 'Access-Control-Allow-Origin': '*' } });
  };
  await page.route('**/*', route);
  try {
    await page.setContent('<button>体育游戏记录</button><button>注单-体育游戏记录</button><iframe></iframe>');
    const frame = page.frames()[1];
    await frame.setContent(`
      <h2>体育注单</h2>
      <div class="ant-select-selector" onclick="optionsBox.hidden=false">
        <span class="ant-select-selection-item">待选</span>
      </div>
      <div class="ant-select-dropdown" id="optionsBox" hidden>
        ${['FB体育', 'OB体育'].map(s => '<div class="ant-select-item-option-content">' + s + '</div>').join('')}
      </div>
      <input id="minCreateTime"><input id="maxCreateTime">
      <div><span>用户登录名：</span><input id="rc_select_1" value="old"></div>
      <button>重 置</button>
      <button class="ant-btn-primary" onclick="query(this)">查 询</button>
      <div class="ant-table-wrapper"><table>
        <thead class="ant-table-thead"><tr>${headers.map(h => '<th>' + h + '</th>').join('')}</tr></thead>
        <tbody id="records"></tbody>
      </table></div>
      <script>
        const selection = document.querySelector('.ant-select-selection-item');
        optionsBox.onclick = e => { selection.textContent = e.target.textContent; optionsBox.hidden = true; };
        async function query(button) {
          button.classList.add('ant-btn-loading');
          const response = await fetch('https://sports.invalid/' + selection.textContent);
          records.replaceChildren();
          for (const cells of await response.json()) {
            const tr = records.insertRow();
            tr.className = 'ant-table-row';
            for (const cell of cells) tr.insertCell().innerText = cell;
          }
          button.classList.remove('ant-btn-loading');
        }
      </script>`);
    await verifySports(page, member, orders, async (label, masks) => {
      evidence.push(label);
      assert.ok(masks.length >= 4);
      assert.equal(await frame.locator('#rc_select_1').inputValue(), member);
      assert.equal(await frame.locator('#minCreateTime').inputValue(), days[0] + ' 00:00:00');
      assert.equal(await frame.locator('#maxCreateTime').inputValue(), days[0] + ' 23:59:59');
    }, msg => assert.doesNotMatch(msg, /cash_user/));
    assert.deepEqual(calls, ['OP', 'EB']);
    assert.deepEqual(evidence, ['admin-op-1', 'admin-eb-2']);
  } finally {
    await page.unroute('**/*', route);
  }
}
