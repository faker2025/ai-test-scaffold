// AI 随机试玩入口，由 scripts/venue-ai.py 启动。不带参数时跳过，不影响回归脚本。
import { test, type Browser } from '@playwright/test';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openBrowser } from '../_lib/browser';
import { loginAdmin } from '../_lib/admin-login';
import { lockRun } from '../_lib/run-lock';
import { env } from '../_lib/testenv';
import { orderDays, readOrderTable, validatedOrders } from './admin';
import { Bridge, finalReport, matchBets, playVenue, type Bet, type Check, type Visit } from './ai';
import { Evidence, safeReason } from './evidence';
import { venues, type Venue } from './model';
import { ledgerRoot, localDay, requireSafe, requireTestEnv, type Plan } from './run';
import { preflight } from './session';
import { pollVenues } from './verify';
import { baseline, loginMember, recoverAll } from './wallet';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.describe.configure({ retries: 0 });

const mode = process.env.SCENARIO_VENUE_AI;
const list = (name: string) => (process.env[name] ?? '').split(',').map(s => s.trim()).filter(Boolean);

function chooseVenues(): Venue[] {
  const open = env('TESTENV_VENUES').split(',').map(s => s.trim())
    .filter((v): v is Venue => venues.includes(v as Venue) && !(v === '双赢棋牌' && env('TESTENV_NAME') === 'uat'));
  const only = list('SCENARIO_VENUE_ONLY');
  // EB 体育有历史未决记录，沿用回归脚本的规则：复核过才测
  const reviewed = process.env.SCENARIO_VENUE_EB_REVIEWED === '1';
  requireSafe(reviewed || !only.includes('EB体育'), 'EB 体育历史未决尝试须先复核，再加 --eb-reviewed');
  if (only.length) {
    requireSafe(only.every(v => open.includes(v as Venue)), '场馆不在可测范围内，可选：' + open.join('、'));
    return [...new Set(only)] as Venue[];
  }
  const order = open.filter(v => reviewed || v !== 'EB体育').map(v => [Math.random(), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  return order.slice(0, Number(process.env.SCENARIO_VENUE_RANDOM) || order.length);
}

test('娱乐场馆 AI 随机试玩', async ({ headless }, info) => {
  test.skip(!mode || info.project.name !== 'h5', '由 scripts/venue-ai.py 启动');
  test.setTimeout(240 * 60_000);
  const run = env('SCENARIO_VENUE_RUN');
  let count = Number(env('SCENARIO_VENUE_COUNT'));
  const limit = Number(env('SCENARIO_VENUE_LIMIT'));
  const bridge = new Bridge(env('SCENARIO_VENUE_BRIDGE'));
  const evidence = new Evidence(info, { mode: 'new', run } as Plan);
  const visits: Visit[] = [], notes: string[] = [];
  const checks = new Map<Visit, Check | string>();
  let release: (() => void) | undefined, mobile: Browser | undefined, pc: Browser | undefined;
  const real = process.env.TESTENV_PRODUCTION === 'true';
  let ok = false;
  const note = (text: string) => { notes.push(text); evidence.log('AI 试玩', 'WARN', text); };
  try {
    if (real || process.env.AI_TEST_PRODUCTION) {
      requireSafe(real && process.env.AI_TEST_PRODUCTION === process.env.TESTENV_NAME, '--production 只用于标记 production = true 的环境');
    } else {
      requireTestEnv(process.env);
      requireSafe(mode === 'check' || process.env.SCENARIO_VENUE_SANDBOX === '1', '需要本轮模拟额度授权');
    }
    requireSafe(/^\d{8}-\d{6}$/.test(run), '轮次应为 YYYYMMDD-HHMMSS');
    requireSafe([1, 2].includes(count) && limit >= 1 && limit <= 10, '每场 1 或 2 笔，单笔上限 1 至 10');
    preflight();
    // 生产后台的图片验证码不做自动识别，要有人在窗口里输入才查
    const checkAdmin = !real || process.env.ADMIN_MANUAL_CAPTCHA === '1';
    const member = env('TESTENV_ACCOUNTS_CASH_USER_USERNAME');
    release = await lockRun([member, process.env.TESTENV_ACCOUNTS_ADMIN_USERNAME || member]);
    const root = path.join(ledgerRoot(process.env), 'ai-runs');
    const ledger = path.join(root, run + '.jsonl');
    const save = (entry: object) => appendFileSync(ledger, JSON.stringify(entry) + '\n', { flush: true });

    if (mode === 'check') {
      for (const line of readFileSync(ledger, 'utf8').split('\n').filter(Boolean)) {
        const entry: { count?: number; visit?: Visit; bet?: Bet } = JSON.parse(line);
        count = entry.count ?? count;
        if (entry.visit) visits.push({ ...entry.visit, bets: [] });
        const last = visits.at(-1);
        if (entry.bet && last) {
          last.bets.push(entry.bet);
          last.picks = [entry.bet.game];
          last.to = Math.max(last.to, entry.bet.at);
        }
      }
    } else {
      const chosen = chooseVenues();
      mkdirSync(root, { recursive: true });
      writeFileSync(ledger, JSON.stringify({ count }) + '\n', { flag: 'wx' });
      evidence.log('AI 试玩', '观察', '本轮场馆：' + chosen.join('、') + '，每场 ' + count + ' 笔，单笔不超过 ' + limit + ' 元');
      mobile = await openBrowser({ channel: 'chrome', headless });
      const h5 = await mobile.newPage({ viewport: { width: 393, height: 659 }, deviceScaleFactor: 1,
        isMobile: true, hasTouch: true, userAgent: info.project.use.userAgent, timezoneId: 'Asia/Shanghai' });
      await loginMember(h5);
      const recover = async (venue: Venue) => recoverAll(h5, venue).catch(e => {
        evidence.log(venue, 'WARN', '回收余额：' + safeReason(e));
        return false;
      });
      if (!await recover(chosen[0])) note('开始前没确认全部余额已收回');
      for (const venue of chosen) {
        const from = Date.now();
        const bets: Bet[] = [];
        save({ visit: { venue, from, to: from, picks: [] } });
        // 开关没读到不拦，进场后 AI 能从画面看出有没有余额
        await baseline(h5, venue, async () => {}, true).catch(e => evidence.log(venue, 'WARN', '自动转账开关：' + safeReason(e)));
        await h5.goto(env('TESTENV_H5_URL'), { waitUntil: 'domcontentloaded' }).catch(() => {});
        const visit = await playVenue(h5, venue, {
          bridge, count, limit, real, skip: list('SCENARIO_VENUE_SKIP'),
          shot: async label => {
            await evidence.shot(h5, venue)(label);
            return info.outputPath(evidence.pictures.at(-1)!);
          },
          record: bet => { save({ bet }); bets.push(bet); },
          log: text => evidence.log(venue, '观察', text),
        }).catch((e): Visit => ({ venue, from, to: Date.now(), bets, picks: bets.map(b => b.game), problem: '脚本出错：' + safeReason(e) }));
        visits.push(visit);
        if (visit.problem) evidence.log(venue, 'WARN', visit.problem);
        visit.returned = await recover(venue);
        if (visit.silent) {
          const rest = chosen.slice(visits.length);
          if (rest.length) note('因 AI 没有回应，没测：' + rest.join('、'));
          break;
        }
      }
      await bridge.say('note', '[前台完成] ' + visits.map(v => v.venue + ' 投注 ' + v.bets.length + '/' + count + ' 笔' +
        (v.problem ? '，问题：' + v.problem : '')).join('；') + (checkAdmin ? '。正在查后台，最多 10 分钟' : '。后台待人工核对'));
    }

    if (checkAdmin) try {
      pc = await openBrowser({ channel: 'chrome', headless, args: ['--no-proxy-server'] });
      const admin = await pc.newPage({ viewport: { width: 1560, height: 970 }, timezoneId: 'Asia/Shanghai' });
      await loginAdmin(admin, { account: 'admin', storageStatePath: false, manualCaptcha: real || undefined });
      const deadline = Date.now() + 10 * 60_000;
      await pollVenues(visits, async visit => {
        try {
          const times = [visit.from, visit.to, ...visit.bets.map(b => b.at)];
          const days = orderDays(visit.venue, times.map(at => ({ venue: visit.venue, amount: 1, at, status: 'pending' as const })), localDay());
          const { headers, cells } = await readOrderTable(admin, visit.venue, member, days, masks => evidence.shot(admin, visit.venue, true)('cp-6-1-query', masks));
          const check = matchBets(visit, validatedOrders(visit.venue, member, days, headers, cells).records);
          checks.set(visit, check);
          return mode !== 'check' && check.missing.length && Date.now() < deadline ? 'retry' : 'done';
        } catch (e) {
          checks.set(visit, safeReason(e));
          return 'done';
        }
      });
    } catch (e) {
      note('后台没有核对：' + safeReason(e));
    }
  } catch (e) {
    note('中途停止：' + safeReason(e));
  } finally {
    await mobile?.close().catch(() => {});
    await pc?.close().catch(() => {});
    release?.();
    const result = finalReport('娱乐场馆 AI 随机试玩，环境 ' + process.env.TESTENV_NAME + (real ? '（生产，测试资金）' : '') + '，轮次 ' + run, count, visits, checks, notes);
    ok = result.ok;
    const file = info.outputPath('执行记录.md');
    writeFileSync(file, '# 娱乐场馆 AI 随机试玩 ' + run + '\n\n' + result.text + '\n\n## 过程\n\n| 时间 | 段 | 结果 | 说明 |\n|---|---|---|---|\n' +
      evidence.lines.join('\n') + '\n\n## 截图\n\n' + evidence.pictures.map(p => '- [' + p + '](./' + p + ')').join('\n') + '\n');
    const full = '[最终报告]\n' + result.text + '\n记录：' + file;
    console.log(full);
    await bridge.say('done', full);
    bridge.close();
  }
  if (!ok) throw Error('本轮未全部通过，见最终报告');
});
