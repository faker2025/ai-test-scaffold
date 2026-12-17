// 仅测试可识别的离线控件。12 月 17 日的截图无法证明真实页面采用哪一种手势。
import { expect, type Page } from '@playwright/test';
import { ebSubmission } from './eb-submit';

const thumb = '<div class="slide-handle">›</div>';
const track = `<div class="slide-track" role="slider" aria-orientation="horizontal"
  aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">${thumb}<span>投注</span></div>`;
const nativeButton = '<button data-submit>投注</button>';
const blank = { clicks: 0, starts: 0, moves: 0, ends: 0, slides: 0, unexpected: 0 };

export async function checkEbSubmission(page: Page): Promise<void> {
  // 故意让内嵌页偏离主页面原点，不能直接用 iframe 内局部坐标触摸。
  await page.setContent('<iframe width="340" height="380" style="margin:57px 0 0 21px"></iframe>');
  const frame = page.frames().find(f => f.parentFrame() === page.mainFrame())!;
  const read = () => frame.evaluate<typeof blank>('window.actions');
  async function mount(control: string) {
    await frame.setContent(`
      <style>
        .bet-info { margin:65px 0 15px 10px; }
        .slide-track { position:relative; width:250px; height:44px; line-height:44px; touch-action:none; }
        .slide-track span { margin-left:50px; }
        .slide-handle { position:absolute; left:2px; top:2px; width:40px; height:40px; touch-action:none; }
      </style>
      <button>预约</button><div class="bet-info">${control}</div><button>+串</button>
      <script>
        (() => {
          const actions = window.actions = ${JSON.stringify(blank)};
          let start;
          document.addEventListener('click', e => {
            actions.clicks++;
            if (!e.target.closest('[data-submit]')) actions.unexpected++;
          }, true);
          for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
            document.addEventListener(type, e => {
              if (!e.target.closest('.slide-handle') || type === 'touchcancel' || e.changedTouches.length !== 1) {
                actions.unexpected++;
                return;
              }
              const p = e.changedTouches[0];
              if (type === 'touchstart') {
                start = p;
                actions.starts++;
              } else if (!start || start.identifier !== p.identifier || Math.abs(p.clientY - start.clientY) > 5) {
                actions.unexpected++;
              } else if (type === 'touchmove') {
                actions.moves++;
              } else {
                actions.ends++;
                const rect = e.target.closest('.slide-track').getBoundingClientRect();
                if (p.clientX - start.clientX > rect.width * 0.7 && p.clientX <= rect.right) actions.slides++;
                start = null;
              }
            }, true);
          }
        })();
      </script>`);
    return frame.locator('.bet-info:visible').getByText('投注', { exact: true });
  }

  const legacy = '<div class="nonebox4-first-right-window-nums">250.00</div><span class="money-number">5</span>' +
    '<span class="nonebox4-fourth-num-sun">5</span><span data-submit>投注</span>';
  for (const markup of [nativeButton, '<div role="button" data-submit><span>投注</span></div>', legacy]) {
    const action = await ebSubmission(await mount(markup));
    expect(action.kind).toBe('click');
    expect(await read()).toEqual(blank);
    await action.execute();
    await expect(action.execute()).rejects.toThrow();
    expect(await read()).toEqual({ ...blank, clicks: 1 });
  }

  const slide = await ebSubmission(await mount(track));
  expect(slide.kind).toBe('slide');
  expect(await read()).toEqual(blank);
  await slide.execute();
  await expect(slide.execute()).rejects.toThrow();
  const actual = await read();
  expect(actual.moves).toBeGreaterThan(0);
  expect(actual).toEqual({ ...blank, starts: 1, moves: actual.moves, ends: 1, slides: 1 });

  // 箭头、语义不明或状态冲突都不能作为点击授权，也不试探性滑动。
  for (const markup of [
    '<div><i>›</i><span>投注</span><i>&gt;&gt;&gt;</i></div>',
    '<button><span>投注</span><i>&gt;&gt;&gt;</i></button>',
    '<button disabled>投注</button>',
    '<span role="button" aria-disabled="true">投注</span>',
    track.replace('horizontal', 'vertical'),
    track.replace('role="slider"', 'role="slider" aria-label="滑动验证码"'),
    track.replace('aria-valuenow="0"', 'aria-valuenow="70"'),
    track.replace(thumb, ''),
    track.replace(thumb, thumb + thumb),
    track + '<div style="position:fixed;inset:0;background:gray"></div>',
    track.replace(thumb, thumb.replace('<div ', '<div style="left:190px" ')),
    track.replace('<span>投注</span>', nativeButton),
  ]) {
    const target = await mount(markup);
    await expect(ebSubmission(target), markup).rejects.toThrow(/EB 体育/);
    expect(await read()).toEqual(blank);
  }

  // 预检后被替换的手柄不能继承提交授权。
  const stale = await ebSubmission(await mount(track));
  await frame.locator('.slide-handle').evaluate(handle => handle.replaceWith(handle.cloneNode(true)));
  await expect(stale.execute()).rejects.toThrow();
  await expect(stale.execute()).rejects.toThrow();
  expect(await read()).toEqual(blank);
}
