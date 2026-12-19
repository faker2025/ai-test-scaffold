// 合成页面复现大厅、筛选弹层和目标桌台，全部按钮仅记录本页点击。
import { expect, type Page } from '@playwright/test';
import { availableRound, playLive, prepareF08 } from './live';

const fixture = String.raw`
  <nav class="nav">
    <button class="name-text" id="games">游戏</button>
    <button class="name-text" id="recent">历史</button>
  </nav>
  <div id="background"><button>全部厅</button><button>全部游戏</button><button>确定</button></div>
  <div id="list"></div>
  <section id="selector" hidden>
    <div>请选择游戏</div>
    <button id="hall">全部厅</button>
    <button id="all">全部游戏 (278)</button>
    <button id="ok">确定</button>
  </section>
  <div id="desk" hidden>
    <button class="slideGuid-btn" id="guide">我知道了</button>
    <div id="panel" hidden>
      <pre>返回
100.00
大
35
20
玩法
局号： GF08A1
限红:10~50,000</pre>
      <button class="one-chip-item"><span class="chip-item Common_PZ_ChIp10">10</span></button>
      <li class="bet-panel-content-item id_6155">红</li>
    </div>
  </div>
  <script>{
    const el = id => document.getElementById(id);
    const card = '<button id="wheel" class="table-name">幸运轮盘 F08</button>';
    const list = el('list');
    document.body.dataset.actions = '';
    document.addEventListener('click', e => {
      document.body.dataset.actions += (e.target.id || 'unexpected') + ',';
      if (e.target.id === 'wheel') {
        list.hidden = true;
        el('desk').hidden = false;
      }
    });
    el('recent').onclick = () => setTimeout(() => list.innerHTML += card, 120);
    el('guide').onclick = () => { el('guide').hidden = true; el('panel').hidden = false; };
    el('ok').onclick = () => {
      el('selector').hidden = true;
      list.className = 'game';
      list.style.cssText = 'overflow:auto; height:120px';
      list.innerHTML = '<div style="height:500px"></div><button class="table-name">幸运轮盘F080</button>';
      list.addEventListener('scroll', () => list.innerHTML += card, { once: true });
    };
  }</script>
`;

export async function checkLiveSelection(page: Page) {
  await page.setContent('<iframe style="width:370px;height:620px"></iframe>');
  const f = page.frames()[1];
  const actions = () => f.locator('body').getAttribute('data-actions');
  await f.setContent(fixture);
  await prepareF08(page);
  expect(await actions()).toBe('recent,wheel,guide,');

  await f.setContent(fixture);
  await f.locator('#selector').evaluate(el => el.removeAttribute('hidden'));
  await prepareF08(page);
  expect(await actions()).toBe('hall,all,ok,wheel,guide,');
  const body = await f.locator('body').innerText();
  expect(availableRound(body, 10)).toEqual({ event: 'GF08A1', before: 100 });
  for (const unsafe of [body + '\n局号: GF08B2', body.replace('GF08A1', 'GF08'),
    body.replace('GF08A1', 'GH40A1'), body.replace('\n20\n', '\n7\n'), body.replace('\n20\n', '\n61\n')]) {
    expect(availableRound(unsafe, 10)).toBeUndefined();
  }
  // 拍照过程中换局时，既不能登记提交，也不能碰下注区。
  let submits = 0;
  await expect(playLive({
    page, amount: 10, venue: 'EB真人', previous: [],
    shot: async () => { await f.locator('pre').evaluate(el => { el.textContent = el.textContent!.replace('GF08A1', 'GF08B1'); }); },
    submit: async () => { submits++; }, startOnce: async () => { throw Error('真人不能开奖'); },
  })).rejects.toThrow(/换局/);
  expect(submits).toBe(0);
  expect(await actions()).toBe('hall,all,ok,wheel,guide,');
  // 上一局迟到派彩使余额变化时，第二局不提交。
  await f.setContent(fixture);
  await expect(playLive({
    page, amount: 10, venue: 'EB真人', shot: async () => {},
    previous: [{ venue: 'EB真人', at: Date.now(), amount: 10, status: 'accepted', event: 'GF08Z9', after: 80 }],
    submit: async () => { submits++; }, startOnce: async () => { throw Error('真人不能开奖'); },
  })).rejects.toThrow(/上一局/);
  expect(submits).toBe(0);

  await f.setContent(fixture);
  await f.evaluate(() => {
    const bar = document.getElementById('background')!;
    bar.innerHTML = '<div class="selectTopRight"><span id="open">全部游戏</span></div>';
    const sheet = document.getElementById('selector')!;
    sheet.insertAdjacentHTML('beforeend', '<button id="roulette">轮盘 (1)</button>');
    document.getElementById('open')!.onclick = () => { sheet.hidden = false; };
  });
  await prepareF08(page);
  expect(await actions()).toBe('open,hall,roulette,ok,wheel,guide,');

  // 仅复用同一个 DOM 节点。旧的 45 次上限会在目标桌渲染前退出。
  await f.setContent(fixture);
  await f.locator('#list').evaluate(list => {
    list.setAttribute('class', 'game');
    list.setAttribute('style', 'height:120px;overflow:auto');
    list.innerHTML = '<button class="flex table-name" style="position:sticky;top:0">经典百家乐B20</button><div style="height:5000px"></div>';
    const card = list.querySelector('button')!;
    let index = 0;
    list.onscroll = () => {
      if (++index <= 45) card.textContent = '经典百家乐B' + (20 + index);
      else { card.id = 'wheel'; card.textContent = '幸运轮盘F08'; }
    };
  });
  await prepareF08(page);
  expect(await actions()).toBe('wheel,guide,');

  await f.setContent(fixture);
  await f.locator('#list').evaluate(el => { el.innerHTML = '<button class="table-name">幸运轮盘F08</button>'.repeat(2); });
  await expect(prepareF08(page)).rejects.toThrow(/重复/);
  expect(await actions()).toBe('');
}
