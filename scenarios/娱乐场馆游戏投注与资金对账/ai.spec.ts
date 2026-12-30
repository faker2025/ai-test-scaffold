// AI 随机试玩入口，由 scripts/venue-ai.py 启动。不带参数时跳过，不影响回归脚本。
import { test, type Browser } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { saveSide, watchBackend } from '../_lib/backend';
import { openBrowser } from '../_lib/browser';
import { connectionProblem, watchBrowser } from '../_lib/managed-browser';
import { adminSession, checkAdminSession, loginAdmin, preflightAdminOcr } from '../_lib/admin-login';
import { lockRun } from '../_lib/run-lock';
import { envLabel, scaffoldVersion } from '../_lib/final-report';
import { env } from '../_lib/testenv';
import { orderDays, readOrderTable, validatedOrders } from './admin';
import { Bridge, finalReport, frontCheck, matchBets, orderProgress, playVenue, sportOrders, toCheck, venueProgress, visitName, type Bet, type Check, type Visit } from './ai';
import { Evidence, LoginFailed, safeReason } from './evidence';
import { kinds, venues, type Venue } from './model';
import { ledgerRoot, localDay, localTime, requireSafe, requireTestEnv, type Plan } from './run';
import { preflight } from './session';
import { checkConnection, createVenueLedger, currentError, interruption, interruptionText, loadHome, readVenueLedger, reviewClock, visitVenues, type Job } from './venue-sequence';
import { pollVenues } from './verify';
import { baseline, betHistory, loginMember, openCard, openVenue, recoverAll } from './wallet';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.describe.configure({ retries: 0 });

const mode = process.env.SCENARIO_VENUE_AI;
const wait = 40; // 后台注单有时半小时才出来
const list = (name: string): string[] => (process.env[name] ?? '').split(',').map(s => s.trim()).filter(Boolean);

const real = process.env.TESTENV_PRODUCTION === 'true';

function chooseJobs(): Job[] {
  const open = env('TESTENV_VENUES').split(',').map(s => s.trim())
    .filter((v): v is Venue => venues.includes(v as Venue) && !(v === '双赢棋牌' && env('TESTENV_NAME') === 'uat'));
  requireSafe(open.length, '环境配置 venues 里没有认识的场馆，至少写一个：' + venues.join('、'));
  const types = list('SCENARIO_VENUE_TYPES');
  if (types.length) {
    requireSafe(types.every(t => kinds.includes(t)), '类型只能是：' + kinds.join('、'));
    return [...new Set(types)].map(kind => ({ kind, venue: '', wallet: open[0] }));
  }
  const only = [...new Set(list('SCENARIO_VENUE_ONLY'))];
  if (only.length) {
    // 生产场馆更多，不限于已登记的名单，由 AI 在页面上找
    requireSafe(real || only.every(v => open.includes(v as Venue)), '场馆不在可测范围内，可选：' + open.join('、'));
    return only.map(venue => ({ venue, wallet: open.find(v => v === venue) ?? open[0] }));
  }
  const order = open.map(v => [Math.random(), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  return order.slice(0, Number(process.env.SCENARIO_VENUE_RANDOM) || order.length).map(venue => ({ venue, wallet: venue }));
}

// AI 照页面读到的名称，可能少写类型，如电子类型下的「PP」
const registered = ({ kind, venue }: Pick<Visit, 'kind' | 'venue'>) => {
  const name = venue.replace(/\s+/g, '').toUpperCase();
  return venues.find(v => v === name || !!kind && v === name + kind);
};

test('娱乐场馆 AI 随机试玩', async ({ headless }, info) => {
  test.skip(!mode || info.project.name !== 'h5', '由 scripts/venue-ai.py 启动');
  test.setTimeout(240 * 60_000);
  const run = env('SCENARIO_VENUE_RUN');
  let count = Number(env('SCENARIO_VENUE_COUNT'));
  const limit = Number(env('SCENARIO_VENUE_LIMIT'));
  const bridge = new Bridge(env('SCENARIO_VENUE_BRIDGE'));
  const evidence = new Evidence(info, { mode: 'new', run } as Plan);
  const visits: Visit[] = [], notes: string[] = [];
  const started = localTime();
  const checks = new Map<Visit, Check | string>();
  let release: (() => void) | undefined, mobile: Browser | undefined, pc: Browser | undefined;
  let guard: ReturnType<typeof watchBrowser> | undefined;
  let journal: ReturnType<typeof createVenueLedger> | undefined;
  let names: string[] = [];
  let ok = false, front = '';
  const note = (text: string) => { notes.push(text); evidence.log('AI 试玩', 'WARN', text); };
  try {
    if (real || process.env.AI_TEST_PRODUCTION) {
      requireSafe(real && process.env.AI_TEST_PRODUCTION === process.env.TESTENV_NAME, '--production 只用于标记 production = true 的环境');
    } else {
      requireTestEnv(process.env);
      requireSafe(mode === 'check' || process.env.SCENARIO_VENUE_SANDBOX === '1', '需要本轮模拟额度授权');
    }
    requireSafe(/^\d{8}-\d{6}$/.test(run), '轮次应为 YYYYMMDD-HHMMSS');
    requireSafe([1, 2].includes(count) && limit >= 1 && limit <= 20, '每场 1 或 2 笔，单笔上限 1 至 20');
    preflight();
    // 生产后台的图片验证码不做自动识别，要有人在窗口里输入才查
    let checkAdmin = !real || process.env.ADMIN_MANUAL_CAPTCHA === '1';
    const member = env('TESTENV_ACCOUNTS_CASH_USER_USERNAME');
    release = await lockRun([member, process.env.TESTENV_ACCOUNTS_ADMIN_USERNAME || member]);
    const root = path.join(ledgerRoot(process.env), 'ai-runs');
    const ledger = path.join(root, run + '.jsonl');
    const cardFile = path.join(root, 'venues-' + env('TESTENV_NAME') + '.json');
    const cards = (): Record<string, { kind: string; img?: string }> => existsSync(cardFile) ? JSON.parse(readFileSync(cardFile, 'utf8')) : {};
    if (mode === 'check') {
      const saved = readVenueLedger(ledger, run);
      count = saved.count ?? count;
      visits.push(...saved.visits);
      for (const message of saved.notes) {
        notes.push(message);
        evidence.log('原轮次中断', 'BLOCKED', message);
      }
      if (!checkAdmin) for (const v of visits) checks.set(v, '生产不查后台，请按下面的时间和金额到注单记录里核对');
    } else {
      const chosen = chooseJobs();
      names = chosen.map(j => j.venue || j.kind + '（随机场馆）');
      const game = process.env.SCENARIO_VENUE_GAME || undefined;
      requireSafe(!game || chosen.length === 1 && chosen[0].venue, '指定游戏时要同时指定一个场馆');
      if (!real) preflightAdminOcr({ manualFallback: !headless });
      await checkAdminSession(headless);
      mkdirSync(root, { recursive: true });
      journal = createVenueLedger(ledger, count);
      const { save } = journal;
      evidence.log('AI 试玩', '观察', '本轮范围：' + names.join('、') + (game ? '「' + game + '」' : '') + '，每场 ' + count + ' 笔，单笔不超过 ' + limit + ' 元');
      mobile = await openBrowser({ channel: 'chrome', headless });
      const h5 = await mobile.newPage({ viewport: { width: 393, height: 659 }, deviceScaleFactor: 1,
        isMobile: true, hasTouch: true, userAgent: info.project.use.userAgent, timezoneId: 'Asia/Shanghai' });
      watchBackend(h5, info);
      const live = watchBrowser(mobile, h5);
      guard = live;
      bridge.setGuard(() => live.check());
      live.check();
      await loginMember(h5);
      await live.activity();
      const recover = async (venue: Venue) => {
        live.check();
        try {
          const returned = await recoverAll(h5, venue);
          await live.activity();
          return returned;
        } catch (e) {
          checkConnection(live, e);
          evidence.log(venue, 'WARN', '回收余额：' + safeReason(e));
          return false;
        }
      };
      if (!await recover(chosen[0].wallet)) note('开始前没确认全部余额已收回');
      await bridge.say('note', '[场馆进展] 已登录，共测 ' + names.length + ' 个场馆：' + names.join('、') + '。先测 ' + names[0]);
      await visitVenues(chosen, visits, live, {
        recover,
        progress: visit => bridge.say('note', venueProgress(visit, count, visits.length, names)),
        play: async ({ kind, venue, wallet }, draft) => {
          const name = venue || kind!;
          save({ visit: { kind, venue, from: draft.from, to: draft.from, picks: [] } });
          // 开关没读到不拦，进场后 AI 能从画面看出有没有余额
          await baseline(h5, wallet, async () => {}, true).catch(e => {
            checkConnection(live, e);
            evidence.log(name, 'WARN', '自动转账开关：' + safeReason(e));
          });
          const problem = await loadHome(live, () => h5.goto(env('TESTENV_H5_URL'), { waitUntil: 'domcontentloaded' }));
          if (problem) {
            evidence.log(name, 'WARN', problem);
            return { ...draft, to: Date.now(), problem };
          }
          live.check();
          const visit = await playVenue(h5, venue, {
            bridge, guard: live, count, limit, real, kind, game, skip: list('SCENARIO_VENUE_SKIP'),
            chose: picked => { save({ venue: picked }); draft.venue = picked; },
            opener: picked => {
              const known = registered({ kind, venue: picked });
              const type = kind ?? kinds.find(k => picked.endsWith(k));
              return known ? () => openVenue(h5, known) : type && (() => openCard(h5, type, picked, cards()[picked]?.img));
            },
            // 投出第一笔说明场馆进对了，记下入口，下次由脚本打开
            learned: (picked, kind, img) => {
              if (!img || registered({ kind, venue: picked })) return;
              writeFileSync(cardFile, JSON.stringify({ ...cards(), [picked]: { kind, img } }, null, 2));
              evidence.log(name, '观察', '已登记「' + picked + '」的入口，下次由脚本打开');
            },
            shot: async label => {
              await evidence.shot(h5, kind ?? wallet)(label);
              return info.outputPath(evidence.pictures.at(-1)!);
            },
            record: bet => { save({ bet }); draft.bets.push(bet); draft.picks.push(bet.game); },
            log: text => evidence.log(name, '观察', text),
          }).catch((e): Visit => {
            checkConnection(live, e);
            return { ...draft, to: Date.now(), problem: '脚本出错：' + safeReason(e) };
          });
          if (visit.problem) evidence.log(visitName(visit), 'WARN', visit.problem);
          return visit;
        },
      });
      if (visits.length < chosen.length) note('因 AI 没有回应，没测：' + names.slice(visits.length).join('、'));
      // OP、EB 体育在平台「注单」页有单号，再认一遍，没看到成功提示的也能找回来。其他类型在平台只有已结算的汇总，没有单号
      for (const visit of visits.filter(v => /^(?:OP|EB)体育$/.test(registered(v) ?? '') && v.bets.length)) {
        try {
          live.check();
          const read = await betHistory(h5, registered(visit)!.startsWith('EB') ? 'EB' : 'OP');
          let ids = new Map<Bet, string>(), extra: Visit['extra'];
          for (const end = Date.now() + 15_000; ids.size < visit.bets.length && Date.now() < end; await h5.waitForTimeout(1000)) {
            live.check();
            ({ ids, extra } = matchBets(visit, sportOrders(await read(), localDay().slice(0, 4))));
            await live.activity();
          }
          visit.extra = extra;
          for (const bet of visit.bets) if (ids.has(bet)) Object.assign(bet, { placed: true, order: ids.get(bet) });
          evidence.log(visitName(visit), ids.size < visit.bets.length ? 'WARN' : 'PASS', '「注单」页看到 ' + ids.size + '/' + visit.bets.length + ' 笔的注单号：' + [...ids.values()].join('、'));
        } catch (e) {
          checkConnection(live, e);
          evidence.log(visitName(visit), 'WARN', '「注单」页没打开：' + safeReason(e));
        }
      }
      live.check();
      // 前台一笔都没确认投出去，就不登录后台空等
      const sent = visits.some(toCheck);
      if (!sent) for (const v of visits) checks.set(v, v.bets.length ? '前台没看到注单号，没有查后台' : '没有投注');
      // 生产不登录后台，结果以前台注单记录为准
      const byRecord = !checkAdmin;
      if (byRecord) for (const v of visits) checks.set(v, frontCheck(v));
      checkAdmin &&= sent;
      front = '[前台完成] ' + visits.map(v => visitName(v) + ' 尝试投注 ' + v.bets.length + '/' + count + ' 笔' +
        (v.problem ? '，问题：' + v.problem : '')).join('；') + (checkAdmin ? '。正在查后台，每分钟一次，查到多少先报多少，最多 ' + wait + ' 分钟' : byRecord ? '。已按前台注单记录核对，不查后台' : '。没有已确认投出去的注单，不查后台，直接出报告');
      await bridge.say('note', front);
    }

    if (checkAdmin) try {
      guard?.check();
      pc = await openBrowser({ channel: 'chrome', headless, args: ['--no-proxy-server'] });
      const admin = await pc.newPage({ ...adminSession(), viewport: { width: 1560, height: 970 }, timezoneId: 'Asia/Shanghai' });
      guard?.dispose();
      const live = watchBrowser(pc, admin);
      guard = live;
      bridge.setGuard(() => live.check());
      live.check();
      await loginAdmin(admin, { account: 'admin', storageStatePath: false, manualCaptcha: real || undefined, manualFallback: !headless,
        // 带上前台结果，避免上一条还没被读走就被盖掉
        manualWaitMs: 15 * 60_000, onManual: text => bridge.say('note', [front, text].filter(Boolean).join('\n')) });
      await live.activity();
      const deadline = Date.now() + wait * 60_000;
      let told = '';
      await pollVenues(visits, async visit => {
        live.check();
        const venue = registered(visit);
        if (mode !== 'check' && visit.bets.length && !toCheck(visit)) {
          checks.set(visit, '前台没看到注单号，没有查后台');
          return 'done';
        }
        if (!venue) {
          checks.set(visit, visit.venue ? '这个场馆在后台的名称没登记，请人工核对' : '没抽到场馆，没有投注');
          return 'done';
        }
        try {
          const times = [visit.from, visit.to, ...visit.bets.map(b => b.at)];
          const days = orderDays(venue, times.map(at => ({ venue, amount: 1, at, status: 'pending' as const })), localDay());
          let frame = 0; // 每次查询都从 1 编号，同名截图只留最后一次的结果
          const { headers, cells } = await readOrderTable(admin, venue, member, days,
            masks => evidence.shot(admin, venue, true)('cp-6-1-query-' + (++frame), masks));
          await live.activity();
          const check = matchBets(visit, validatedOrders(venue, member, days, headers, cells).records);
          checks.set(visit, check);
          // 查到一笔报一笔，没变化不重复报
          const progress = mode === 'check' ? '' : orderProgress(visits, checks);
          if (progress && progress !== told) {
            told = progress;
            await bridge.say('note', progress + '\n没查到的继续每分钟查一次，最晚 ' + localTime(deadline) + ' 出最终报告');
          }
          return mode !== 'check' && check.missing.some(b => b.placed !== false) && Date.now() < deadline ? 'retry' : 'done';
        } catch (e) {
          checkConnection(live, e);
          checks.set(visit, safeReason(e));
          return 'done';
        }
      }, reviewClock(live));
      live.check();
    } catch (e) {
      checkConnection(guard, e);
      note('后台没有核对：' + safeReason(e));
    }
  } catch (e) {
    if (e instanceof LoginFailed && e.shot) evidence.pictures.push(e.shot);
    const reason = connectionProblem(currentError(guard, e));
    if (reason) {
      const stop = interruption(reason, names, visits);
      const message = interruptionText(stop, run);
      try { journal?.save({ interruption: stop }); }
      catch { note('中断状态写入失败，原流水可能不完整，必须人工核对，不可按查单结果验收'); }
      notes.push(message);
      evidence.log('AI 试玩', 'BLOCKED', message);
    } else note('中途停止：' + safeReason(e));
  } finally {
    journal?.close();
    guard?.dispose();
    await mobile?.close().catch(() => {});
    await pc?.close().catch(() => {});
    release?.();
    const { commit, changed } = scaffoldVersion();
    if (changed) notes.push(changed + '，本次结果不能用来验收');
    const result = finalReport(['娱乐场馆 AI 随机试玩，环境 ' + envLabel() + (real ? '（测试资金）' : '') + '，轮次 ' + run,
      '账号：' + (process.env.TESTENV_ACCOUNTS_CASH_USER_USERNAME ?? '未配置') + '，开始时间：' + started + '，脚手架版本：' + commit,
      '预期：每个场馆投注 ' + count + ' 笔，前台受理，后台查到对应注单，余额收回'].join('\n'), count, visits, checks, notes);
    ok = result.ok;
    // 只查后台的轮次没有前台结果，不参与对比
    if (mode !== 'check') saveSide(path.resolve(__dirname, '../../.playwright-mcp/reports', '娱乐场馆AI试玩-' + run), info.annotations, {
      title: '娱乐场馆 AI 随机试玩', started, result: ok ? 'PASS' : '未全部通过', mode: '每场 ' + count + ' 笔', account: process.env.TESTENV_ACCOUNTS_CASH_USER_USERNAME, changed, rows: result.rows, others: notes });
    const file = info.outputPath('执行记录.md');
    writeFileSync(file, '# 娱乐场馆 AI 随机试玩 ' + run + '\n\n' + result.text + '\n\n## 过程\n\n| 时间 | 段 | 结果 | 说明 |\n|---|---|---|---|\n' +
      evidence.lines.join('\n') + '\n\n## 截图\n\n' + evidence.pictures.map(p => '- [' + p + '](./' + p + ')').join('\n') + '\n');
    const full = '[最终报告]\n' + result.text + '\n记录：' + file + (evidence.pictures.length ? '\n本轮截图在同一目录：' + evidence.pictures.join('、') : '');
    console.log(full);
    await bridge.say('done', full);
    bridge.close();
  }
  if (!ok) throw Error('本轮未全部通过，见最终报告');
});
