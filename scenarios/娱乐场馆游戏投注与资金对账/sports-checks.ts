// 本地合成页面。检验 3 套动态单项、第二笔换场和盘口变化时的停止行为。
import { expect, type Page } from '@playwright/test';
import type { Attempt, PlayContext } from './model';
import { playSports, prepareSports } from './sports';

const fixture = String.raw`
<meta charset="utf-8">
<div>体育赛事</div><div class="main-menu-right-money">250.00</div>
<div id="list"><button>早盘<span> 49</span></button><button><b>171</b>足球</button>
<button style="position:absolute;left:-500px">早盘</button></div>
<div id="view"></div>
<script>
  const venue = window.frameElement.dataset.venue;
  const op = venue === 'OP体育', eb = venue === 'EB体育', es = venue === 'OP电竞';
  const teams = [['测试主队甲','测试客队甲'],['测试主队乙','测试客队乙']];
  const today = () => new Date(Date.now()+8*3600000).toISOString().slice(0,19).replace('T',' ');
  const date = new Date(Date.now()+32*3600000).toISOString().slice(0,10);
  const md = date.slice(5), slash = md.replace('-','/');
  const list = document.querySelector('#list'), view = document.querySelector('#view');
  if (eb) {
    list.innerHTML = '<div class="main-menu-container-wap"><button class="m-menu-item" onclick="early()">早盘</button></div>' +
      '<div class="s-menu-container"><button class="sport-menu-item" onclick="football()">171足球</button></div>';
  }
  let earlyClicks = 0;
  function early() {
    if (!earlyClicks++) return;
    document.querySelector('.m-menu-item').classList.add('current');
    setTimeout(() => document.getElementById('date').hidden=false,160);
  }
  function football() { if (document.getElementById('date').hidden) document.getElementById('date').remove(); }
  if (es) list.innerHTML='<div class="van-tabs__nav"><button class="van-tab van-tab--active"><i>早盘</i>49</button></div><div>早盘</div>';
  const balance = document.querySelector('.main-menu-right-money');
  let index, stake, clicks = 0;
  let policy = eb ? '<label><input type="checkbox" checked><span>自动接受<br>更好的赔率</span></label>' :
    es ? '<div><span>自动接受</span><br><span>最新赔率</span>▲</div>' : '';
  let ebPrice = '@<br>2.35';
  const match = () => teams[index].join(' VS ');

  list.innerHTML += '<button id="date" '+(eb?'hidden':'')+'>'+slash+'</button>';
  teams.forEach(([a,b], i) => {
    const labels = op ? ['<span>'+slash+'</span><div>15:00</div>','200+',a,b,'让球','-0.5'] :
      eb ? [md.replace('-','月')+'日\u00a015:00 (GMT+8)','207+',a,b] :
      ['15:00 '+md,'BO3','测试组',a];
    list.innerHTML += '<section class="match-container zaopan">' + labels.map(x => '<div>'+x+'</div>').join('') +
      (eb ? '<div class="odd-column-item is-standard"><div class="item-inner" onclick="openSlip('+i+')"><div>主胜</div><span>2.35</span></div></div>' :
      '<button onclick="openSlip('+i+')">'+(op?'1.92':'1.930')+'</button>' +
      (es ? '<div>vs</div><div>全局 - 获胜</div><div>2.350</div><div>'+b+'</div>' : '')) + '</section>';
  });
  list.innerHTML += '<button onclick="historyPanel()">注单</button>';
  function openSlip(i) {
    index=i;
    stake='';
    const header = op ? '1 投注单 余额 CNY '+balance.innerText+' 让球 [欧洲盘] ' :
      eb ? (i ? '单 '+balance.innerText+' '+teams[i][0]+' ' : '')+'全场独赢 [欧洲盘] ' :
      '投注栏 1 取消投注 余额 CNY '+(Number(balance.innerText)+0.53).toFixed(3)+' 全局 早盘 ';
    const start = es ? '' : op ? date.replaceAll('-','/')+' 15:00:00' : md+' 15:00(GMT+8)';
    view.innerHTML = '<div>'+header+match()+' <span id="price">@'+(op?'1.92':eb?'2.35':'1.930')+'</span> '+start+'</div>'+
      (op ? '<input class="match-fund" placeholder="限额 10-30,000">' : eb ?
        (i ? '<div><span id="stake">限额 2.00~15,000.00</span><span>+ 预约</span></div>' :
          '<div>余额：<span class="nonebox4-first-right-window-nums">'+balance.innerText+'</span></div>'+
          '<div>限额 2.00-30,000</div><div id="stake"></div>') : '<div>CNY 2-733</div><div>最高可赢 0.000</div>') +
      '<div class="number-board">'+Array.from('1234567890').map(d=>'<button class="nonebox4-fourth-num-sun" onclick="digit('+d+')"> '+d+' </button>').join('')+
      '<button>最大</button></div><div hidden>自动接受任意赔率</div>'+policy+
      '<div class="bet-info"><button class="btn-submit home-btn-gray" onclick="commit()">'+
      (es?'  确认投注  ':'投注')+'</button><div id="win">'+(es?'总投注额 0.000 最高可赢 0.000':'可赢金额 0.00')+'</div></div>';
  }
  let drops = 0;
  function digit(n) {
    if (n === 0 && drops-- > 0) return;
    stake+=n;
    document.querySelector('.btn-submit').className='btn-submit home-btn-blue';
    if(op) document.querySelector('input.match-fund').value=stake;
    if(eb) document.querySelector('#stake').innerHTML=index?stake+'元':'<span class="money-number">'+stake+'</span>';
    document.querySelector('#win').innerText=es ?
      '总投注额 '+Number(stake).toFixed(3)+' 最高可赢 '+(stake*0.93).toFixed(3) :
      '可赢金额 '+(stake*(op?0.92:1.35)).toFixed(2);
  }
  function commit() {
    clicks++;
    balance.innerText=(Number(balance.innerText)-Number(stake)).toFixed(2);
    if(es) {view.innerHTML='';return;}
    view.innerHTML='<div>'+match()+'</div><div>'+(op?'@ 1.92':ebPrice)+'</div>'+(op ?
      '<div>投注成功</div><div>本金 '+stake+'.00</div><button onclick="hide()">确认</button>' :
      '<div>投注金额 '+stake+'.00</div><div>单号 '+String(index).padStart(12,'0')+
      '</div><div>注单已确认</div><button class="close" onclick="hide()">关闭</button>');
  }
  function hide() {view.innerHTML=''; list.hidden=false;}
  function historyPanel() {
    list.hidden=true;
    view.innerHTML='<button class="back" onclick="hide()">返回</button><button>未结算</button>'+
      '<div>全局 - 获胜 全局 早盘 其他主队 VS 其他客队 @7.000 单注 订单号码: 100123 订单时间: '+today()+' 投注金额:'+stake+'.000</div>'+
      '<div>全局 - 获胜 全局 早盘 '+match()+' 投注赔率： 1.930 单注 待结算 订单号码: '+String(index).padStart(12,'0')+
      ' 订单时间: '+today()+' 投注金额:'+stake+'.000 最高可赢 1.00</div>'+
      '<div>另一场 @9.990 全局 - 获胜</div>';
  }
</script>`;

export async function checkSports(page: Page) {
  for (const venue of ['OP体育', 'EB体育', 'OP电竞'] as const) {
    await page.setContent('<iframe title="fixture" width="330" height="570" data-venue="'+venue+'"></iframe>');
    const frame = page.frames().find(f => f.parentFrame() === page.mainFrame())!;
    await frame.setContent(fixture);
    const previous: Attempt[] = [];
    const amounts = venue === 'OP体育' ? [10, 10] : venue === 'EB体育' ? [5, 3] : [2, 3];
    const balance = async () => Number(await frame.locator('.main-menu-right-money').innerText());
    let submissions = 0;
    let submittedBefore: number | undefined;
    const odds = venue === 'OP体育' ? 1.92 : venue === 'EB体育' ? 2.35 : 1.93;
    const policy = venue === 'OP体育' ? 'not-shown' : venue === 'EB体育' ? 'better' : 'latest';
    const ctx: PlayContext = {
      page, venue, amount: amounts[0], previous,
      shot: async () => {},
      submit: async ({ before, previewOdds, oddsPolicy, submissionKind }, click) => {
        expect(submissionKind).toBe('click');
        expect(previewOdds).toBe(odds);
        expect(oddsPolicy).toBe(policy);
        submittedBefore = before;
        submissions++;
        await click();
      },
      startOnce: async () => { throw Error('体育不应触发开奖'); },
    };
    let before = 250;
    const preview = await prepareSports(ctx, balance);
    expect(preview.odds).toBe(odds);
    expect(preview.oddsPolicy).toBe(policy);
    expect(preview.submission.kind).toBe('click');
    expect(await frame.evaluate('clicks')).toBe(0);
    await frame.evaluate('hide()');
    if (venue === 'OP电竞') {
      const original = await frame.evaluate('policy');
      for (const [control, state] of [
        ['', 'not-shown'],
        ['<div>自动接受未识别赔率</div>', 'unknown'],
        ['<div role="option">自动接受最新赔率</div>', 'unknown'],
        ['<div>自动接受最新赔率</div><div>自动接受任何赔率变动</div>', 'unknown'],
        ['<div role="switch" aria-checked="false" data-checked="true">自动接受最新赔率</div>', 'unknown'],
        ['<div role="checkbox" aria-checked="mixed">自动接受更好的赔率</div>', 'unknown'],
        ['<div>自动接受更好的赔率</div><label><input type="checkbox" checked>其他选项</label>', 'unknown'],
      ]) {
        await frame.evaluate('policy=' + JSON.stringify(control));
        expect((await prepareSports(ctx, balance)).oddsPolicy).toBe(state);
        await frame.evaluate('hide()');
        await expect(playSports(ctx, balance)).rejects.toThrow('未提交');
        expect(await frame.evaluate('clicks')).toBe(0);
        expect(submissions).toBe(0);
        await frame.evaluate('hide()');
      }
      await frame.evaluate('policy=' + JSON.stringify('<div role="switch" aria-checked="false">自动接受最新赔率</div>'));
      expect((await prepareSports(ctx, balance)).oddsPolicy).toBe('off');
      await frame.evaluate('hide();policy=' + JSON.stringify(original));
    }
    const pending: Attempt = { venue, at: Date.now(), amount: ctx.amount, status: 'pending' };
    await expect(playSports({ ...ctx, previous: [pending] }, balance)).rejects.toThrow('上笔状态或场馆不符');
    expect(await frame.evaluate('clicks')).toBe(0);
    for (const [i, amount] of amounts.entries()) {
      const result = await playSports({ ...ctx, amount }, balance);
      const suffix = i ? '乙' : '甲';
      expect(result.event).toBe('测试主队'+suffix+' vs 测试客队'+suffix);
      expect(result.before).toBe(before);
      expect(result.previewOdds).toBe(odds);
      expect(result.receiptOdds).toBe(odds);
      expect(result.oddsPolicy).toBe(policy);
      // 电竞的原生余额含上轮 0.530，平台只显示整数。提交前核验与回执应保留同一原生数值。
      expect(submittedBefore).toBe(venue === 'OP电竞' ? before + 0.53 : before);
      expect(result.nativeBefore).toBe(submittedBefore);
      expect(result.after).toBe(before-amount);
      expect(submissions).toBe(i+1);
      expect(await frame.evaluate('clicks')).toBe(i+1);
      if (venue !== 'OP体育') expect(result.ticket).toBe(String(i).padStart(6, '0'));
      previous.push({ ...result, venue, amount, status: 'accepted', at: Date.now() });
      before = result.after;
    }
    if (venue === 'OP电竞') {
      // 平台可显示完整金额或整元。金额有角分时，不应将任意小于 1 元的差异视作尾款。
      for (const delta of [0.52, 0.54, 1, 0.53]) {
        await page.setContent('<iframe data-venue="OP电竞" width="330" height="570"></iframe>');
        const current = page.frames().find(f => f.parentFrame() === page.mainFrame())!;
        await current.setContent(fixture);
        const read = async () => Number(await current.locator('.main-menu-right-money').innerText()) + delta;
        const play = playSports({ ...ctx, previous: [] }, read);
        if (delta === 0.53) {
          await expect(play).resolves.toMatchObject({ before: 250.53, nativeBefore: 250.53, after: 248.53 });
          expect(await current.evaluate('clicks')).toBe(1);
        } else {
          await expect(play).rejects.toThrow('平台与场馆的余额差异');
          expect(submissions).toBe(2);
          expect(await current.evaluate('clicks')).toBe(0);
        }
      }
    }
    if (venue === 'OP体育') {
      // 第二位漏掉一次会补点。一直输不进去时停下，不提交。
      for (const drops of [1, 9]) {
        await page.setContent('<iframe data-venue="OP体育" width="330" height="570"></iframe>');
        const slow = page.frames().find(f => f.parentFrame() === page.mainFrame())!;
        await slow.setContent(fixture);
        await slow.evaluate('drops=' + drops);
        const play = prepareSports({ ...ctx, amount: 10, previous: [] }, balance);
        if (drops === 1) await expect(play).resolves.toMatchObject({ odds });
        else await expect(play).rejects.toThrow('投注金额应为 10，页面为 1');
        expect(await slow.evaluate('clicks')).toBe(0);
      }
    }
    if (venue === 'EB体育') {
      // 可赢不符时写明应为多少、页面是多少，且不提交。
      await page.setContent('<iframe data-venue="EB体育" width="330" height="570"></iframe>');
      const wrong = page.frames().find(f => f.parentFrame() === page.mainFrame())!;
      await wrong.setContent(fixture.replace('0.92:1.35', '0.92:1.30'));
      await expect(prepareSports({ ...ctx, previous: [] }, balance)).rejects.toThrow(/可赢应为 [\d.]+（赔率 2\.35），页面为 [\d.]+/);
      expect(await wrong.evaluate('clicks')).toBe(0);
      await page.setContent('<iframe data-venue="EB体育" width="330" height="570"></iframe>');
      const changed = page.frames().find(f => f.parentFrame() === page.mainFrame())!;
      await changed.setContent(fixture);
      const original = await changed.evaluate('policy');
      for (const [control, expected] of [
        ['<div><i class="custom-icon"></i>自动接受更好的赔率</div>', 'unknown'],
        ['<div><span data-state="checked"></span>自动接受更好的赔率</div>', 'better'],
        ['<label><input type="checkbox" checked>自动接受任何赔率变动</label>', 'any'],
      ]) {
        await changed.evaluate('policy=' + JSON.stringify(control));
        expect((await prepareSports({ ...ctx, previous: [] }, balance)).oddsPolicy).toBe(expected);
        await changed.evaluate('hide()');
        if (expected === 'unknown') {
          await expect(playSports({ ...ctx, previous: [] }, balance)).rejects.toThrow('未提交');
          expect(await changed.evaluate('clicks')).toBe(0);
          await changed.evaluate('hide()');
        }
      }
      await changed.evaluate('policy=' + JSON.stringify(original));
      const shot = async () => { await changed.locator('#price').evaluate(el => el.textContent = '@1.99'); };
      await expect(playSports({ ...ctx, previous: [], shot }, balance)).rejects.toThrow('注单在提交前变化');
      expect(submissions).toBe(2);
      expect(await changed.evaluate('clicks')).toBe(0);
      await changed.evaluate('hide()');
      const toggle = async () => { await changed.getByRole('checkbox').uncheck(); };
      await expect(playSports({ ...ctx, previous: [], shot: toggle }, balance)).rejects.toThrow('自动接受赔率设置在提交前变化');
      expect(await changed.evaluate('clicks')).toBe(0);
      for (const [price, expected] of [
        ['@ 2.36', 2.36], ['', undefined], ['原赔率：2.35', undefined], ['@ 2.35 @ 2.37', undefined],
      ] as const) {
        await changed.evaluate('hide(); ebPrice=' + JSON.stringify(price));
        const priorClicks = await changed.evaluate<number>('clicks');
        const result = await playSports({ ...ctx, previous: [] }, balance);
        expect(result.receiptOdds).toBe(expected);
        expect(result.previewOdds).toBe(2.35);
        expect(await changed.evaluate('clicks')).toBe(priorClicks + 1);
      }
      await changed.evaluate('hide();policy=' + JSON.stringify('<label><input checked type="checkbox">自动接受任何赔率变动</label>'));
      const oldPanel = await playSports({ ...ctx, previous: [], submit: async ({ oddsPolicy }, execute) => {
        expect(oddsPolicy).toBe('any');
        await execute();
      } }, balance);
      expect(oldPanel.oddsPolicy).toBe('any');
    }
  }
}

export async function checkEbSlidingPanel(page: Page) {
  // 同一投注流程换成明确声明为水平滑动的离线控件，覆盖金额预检、单次提交和回执。
  await page.setContent('<iframe data-venue="EB体育" width="330" height="570"></iframe>');
  const changed = page.frames().find(f => f.parentFrame() === page.mainFrame())!;
  await changed.setContent(fixture);
  const balance = async () => Number(await changed.locator('.main-menu-right-money').innerText());
  const ctx = { page, venue: 'EB体育' as const, amount: 5, previous: [], shot: async () => {},
    startOnce: async () => { throw Error('体育不应触发开奖'); } };
  await changed.evaluate(() => {
    const w = window as any;
    w.slideCount = w.extraClicks = 0;
    const open = w.openSlip;
    w.openSlip = (i: number) => {
      open(i);
      const track = document.createElement('div');
      track.className = 'btn-submit';
      track.setAttribute('role', 'slider');
      track.style.cssText = 'position:relative; width:240px; height:44px; line-height:44px; touch-action:none';
      track.innerHTML = '<i class="slide-handle" style="position:absolute;left:2px;top:2px;width:40px;height:40px">›</i>' +
        '<span style="margin-left:52px">投注</span>';
      track.onclick = () => { w.extraClicks++; };
      track.addEventListener('touchend', e => {
        if (e.changedTouches[0].clientX - track.getBoundingClientRect().left > 200) {
          w.slideCount++;
          w.commit();
        }
      });
      document.querySelector('.btn-submit')!.replaceWith(track);
    };
  });
  const sliding = await playSports({ ...ctx, submit: async ({ submissionKind }, execute) => {
    expect(submissionKind).toBe('slide');
    await execute();
  } }, balance);
  expect(sliding.submissionKind).toBe('slide');
  expect(sliding.receiptOdds).toBe(2.35);
  expect(await changed.evaluate('[window.slideCount, window.extraClicks]')).toEqual([1, 0]);
}
