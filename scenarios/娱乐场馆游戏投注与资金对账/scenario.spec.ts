// 由 scenario.md 生成。默认离线预演，显式 --review 只读，--new 仅限本轮授权的测试环境模拟额度。
// npm run scenario:venues -- --review
// npm run scenario:venues -- --preview
import { test, expect, type Browser, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { openBrowser } from '../_lib/browser';
import { env } from '../_lib/testenv';
import { loginAdmin, isAdminLoggedIn } from '../_lib/admin-login';
import { baseline, enterVenue, leaveVenue, loginMember, reconcileWallet, recoverAll, reviewReturn, reviewZeroWallet, type Wallet } from './wallet';
import { oddsLabels, policyAllowed, type Attempt, type Venue } from './model';
import { amounts, describe, type Journal, ledgerRoot, isTestHost, localDay, localTime, planFrom, playOnce, requireSafe, UnresolvedRound } from './run';
import { pollVenues, reviewDeadline, verify } from './verify';
import { isSports } from './accounting';
import { needsQuery, switchStatus, type Matches } from './review';
import { playLottery } from './lottery';
import { playLive, prepareF08 } from './live';
import { playSports, prepareSports } from './sports';
import { playSlots } from './slots';
import { Evidence, frontSummary } from './evidence';
import { openSession } from './session';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.describe.configure({ retries: 0 });

function preflight() {
  const result = execFileSync('python', ['scripts/test-env.py', 'show'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONUTF8: '1' },
  });
  requireSafe(!/\[WARN\]|\[FAIL\]/.test(result) && result.includes('当前环境：' + env('TESTENV_NAME') + '（'),
    '环境不一致或有警告。检查该环境的 test-env.py show，未登录');
  for (const key of ['TESTENV_ADMIN_URL', 'TESTENV_H5_URL']) {
    const url = new URL(env(key));
    const field = key === 'TESTENV_ADMIN_URL' ? 'admin_url' : 'h5_url';
    const configured = result.split(/\r?\n/).find(line => line.startsWith(field + ' = '))?.split(' = ')[1];
    const protocol = url.protocol === 'https:' || (field === 'admin_url' && url.protocol === 'http:');
    requireSafe(protocol && isTestHost(url, process.env) && !url.username && !url.password &&
      configured && new URL(configured).href === url.href, '必须使用环境工具配置的测试站点');
  }
}

test('娱乐场馆游戏投注与资金对账 · S1 到 S6', async ({ headless }, info) => {
  test.skip(info.project.name !== 'h5', 'H5 为唯一入口，PC 会话在同一测试内创建');
  const plan = planFrom(process.env);
  const dry = plan.mode === 'preview';
  const write = plan.mode === 'new';
  const front = write || plan.mode === 'review';
  test.setTimeout((write ? 110 : 45) * 60_000);
  const evidence = new Evidence(info, plan);
  let journal: Journal | undefined;
  let recheck = false;
  let candidate: Attempt | undefined;
  let reviewRows: Matches | undefined;
  let release: (() => void) | undefined;
  let pc: Browser | undefined, mobile: Browser | undefined;
  let admin: Page, h5: Page | undefined;
  try {
    await test.step('S1 环境、范围及独立会话', async () => {
      evidence.log('S1', '观察', describe(plan));
      if (dry) {
        evidence.log('S1', 'SKIP', '离线预演，未访问环境。新轮次必须另行授权，EB 体育需复核历史未决记录');
        return;
      }
      preflight();
      requireSafe(!info.retry && !info.repeatEachIndex && info.config.workers === 1 &&
        info.project.repeatEach === 1, '禁止重复或并行运行');
      ({ journal, release } = await openSession(plan, ledgerRoot(process.env),
        env('TESTENV_ACCOUNTS_CASH_USER_USERNAME'), env('TESTENV_ACCOUNTS_ADMIN_USERNAME')));
      if (journal) {
        if (plan.resolution) candidate = journal.candidate(plan.resolution);
        plan.only = journal.header.only;
        requireSafe(plan.only.every(v => env('TESTENV_VENUES').split(',').map(n => n.trim()).includes(v)), '原场馆不在环境配置范围内');
      }
      recheck = plan.mode === 'check' && !!journal?.outstanding.length && !plan.walletReviewed && !plan.resolution;
      // 预演和锁冲突不启动浏览器。后台经公司测试网络直连，前台沿用默认网络。
      pc = await openBrowser({ channel: 'chrome', headless, args: ['--no-proxy-server'] });
      admin = await pc.newPage({ viewport: { width: 1560, height: 970 }, timezoneId: 'Asia/Shanghai' });
      if (front || recheck) {
        mobile = await openBrowser({ channel: 'chrome', headless });
        h5 = await mobile.newPage({ viewport: { width: 393, height: 659 }, deviceScaleFactor: 1,
          isMobile: true, hasTouch: true, userAgent: info.project.use.userAgent, timezoneId: 'Asia/Shanghai' });
        await loginMember(h5);
      }
      await loginAdmin(admin, { account: 'admin', storageStatePath: false });
      expect(await isAdminLoggedIn(admin)).toBe(true);
      expect(h5?.context()).not.toBe(admin.context());
      evidence.log('S1', 'PASS', h5 ? '双端登录完成，会员已核实，后台原窗口只读' : '仅登录后台，前台未打开');
    });
    if (dry) {
      for (const s of ['S2 开关与基线', 'S3 转入', 'S4 受理与扣款', 'S5 离场对账', 'S6 后台核单']) {
        await test.step(s, async () => evidence.log(s, 'SKIP', '仅预演，不操作页面'));
      }
      return;
    }

    const jobs: { venue: Venue; fallback: string; attempts: Attempt[] }[] = [];
    let walletUnclear = false;
    // 收回余额后按转账记录复核。差异只告警，钱仍在场馆或有未决提交时才停下。
    const recheckWallet = async (venue: Venue, at: number) => {
      const list = journal!.attempts.filter(a => a.venue === venue);
      requireSafe(!list.some(a => a.status === 'pending'), '存在未决提交，先查单核对');
      requireSafe(await recoverAll(h5!, venue), '已点一次「一键回收」，钱仍在场馆，请稍后重新查单');
      let status: 'PASS' | 'WARN' = 'PASS', note: string;
      try {
        note = await reviewReturn(h5!, venue, at, list, evidence.shot(h5!, venue));
      } catch (e) {
        status = 'WARN';
        note = '钱包有差异，待查：' + safeReason(e) + '。余额已收回，不影响继续投注';
        await evidence.failed(h5!, '5', venue);
      }
      journal!.checkedWallet(venue);
      return { status, note };
    };
    if (write) {
      await test.step('S2 回收全部场馆余额', async () => {
        const done = await recoverAll(h5!, plan.only[0]).catch(() => false);
        evidence.log('S2 回收余额', done ? 'PASS' : 'WARN', done ? '各场馆余额均不到 1 元' : '未能确认全部收回，继续按各场馆进场前余额核对');
      });
    }
    for (const venue of plan.only) {
      const shot = h5 && evidence.shot(h5, venue);
      let before: Wallet | undefined;
      let entry: Awaited<ReturnType<typeof enterVenue>> | undefined;
      let entered = false;
      let accepted = false;
      const attempts = () => journal?.attempts.map((a, i) => candidate && i === plan.resolution?.index ? candidate : a)
        .filter(a => a.venue === venue && needsQuery(a)) ?? [];
      if (write && walletUnclear) {
        evidence.log('S2–S5 ' + venue, 'BLOCKED', '前场钱包未核清，停止后续资金操作');
        continue;
      }
      async function section(n: number, name: string, active: boolean,
          fn: () => Promise<string | { status: 'WARN' | 'PASS'; note: string }>) {
        const label = 'S' + n + ' ' + venue + ' ' + name;
        await test.step(label, async () => {
          if (!active) {
            evidence.log(label, 'SKIP', write ? '未满足前置条件' : '只读模式');
            return;
          }
          try {
            const result = await fn();
            if (typeof result === 'string') evidence.log(label, 'PASS', result);
            else evidence.log(label, result.status, result.note);
          } catch (e) {
            if (h5) await evidence.failed(h5, String(n), venue);
            evidence.log(label, 'BLOCKED', safeReason(e));
          }
        });
      }
      await section(2, '开关与基线', front, async () => {
        const snapshot = await baseline(h5!, venue, shot!, write);
        expect(Number.isFinite(snapshot.main) && Number.isFinite(snapshot.game)).toBe(true);
        const status = switchStatus(snapshot.enabled, write);
        if (write) requireSafe(snapshot.main > 0, '主账户无可转入余额，不进场');
        if (plan.mode === 'review' && snapshot.main === 0 && snapshot.game === 0) {
          const funds = await reviewZeroWallet(h5!, shot!);
          evidence.log('CP2-2 ' + venue, 'WARN', '转账页两项均为 0，我的页中心钱包 ' + funds.center + '，锁定钱包 ' + funds.locked);
        }
        before = snapshot;
        return { status, note: '自动转账' + (before.enabled ? '开启' : '关闭，未满足进场条件，只读继续查单') +
          '，主账户 ' + before.main + '，场馆 ' + before.game };
      });
      await section(3, '进场与转入', write && !!before, async () => {
        journal!.enter(venue);
        entered = true;
        entry = await enterVenue(h5!, venue, before!, shot!);
        expect(entry.netDebit).toBeGreaterThan(0);
        return (isSports(venue) ? '主账户净扣减 ' : '自动转入 ') + entry.netDebit + '，进场显示余额 ' + entry.game + '，游戏已就绪';
      });
      await section(4, plan.prepare ? '定位检查' : '逐笔受理和扣款', write && !!entry && entry.netDebit > 0, async () => {
        if (plan.prepare) {
          if (venue === 'EB真人') {
            await prepareF08(h5!);
            await shot!('cp-4-1-f08');
          } else {
            requireSafe(isSports(venue), '不支持此场馆定位检查');
            const { odds, oddsPolicy, submission } = await prepareSports({ venue, page: h5!, previous: [], amount: amounts(plan, venue)[0], shot: shot! });
            evidence.log('CP4-1 ' + venue, '观察', '预览赔率 ' + odds + '，自动接受设置 ' + oddsLabels[oddsPolicy] +
              '，识别提交方式 ' + (submission.kind === 'slide' ? '向右滑动' : '点击') + '，未执行');
            requireSafe(policyAllowed(venue, oddsPolicy), '自动接受赔率设置不符合提交条件，未提交');
          }
          return '已验证' + (venue === 'EB真人' ? ' F08 桌台' : '早盘单项预览') + '，未提交';
        }
        const play = venue === 'OP彩票' ? playLottery : venue === 'EB真人' ? playLive :
          venue === 'PP电子' ? playSlots : playSports;
        for (const amount of amounts(plan, venue)) {
          requireSafe(await isAdminLoggedIn(admin), '后台窗口失效，禁止发起新的投注');
          const receipt = await playOnce(plan, journal!, { venue, page: h5!, shot: shot! }, play, {
            incoming: entry!.netDebit, entryGame: entry!.game, baseline: before!.game,
          });
          expect(receipt.amount).toBe(amount);
          expect(receipt.status).toBe('accepted');
          evidence.log('CP4-2 ' + venue, 'PASS', '扣款 ' + amount + '，显示余额 ' + receipt.before + ' → ' + receipt.after +
            (receipt.nativeBefore === undefined ? '' : '，提交前场馆原生余额 ' + receipt.nativeBefore) +
            (receipt.payout === undefined ? '，派彩待后台核对' : '，返还 ' + receipt.payout));
        }
        accepted = attempts().length === plan.count;
        expect(accepted).toBe(true);
        return attempts().length + ' 笔已受理，后台注单在全部投注后统一核对';
      });
      if (entered) walletUnclear = true;
      await section(5, '离场与转账记录', entered, async () => {
        const list = attempts();
        // 有待核单，或派彩要等后台：先收回余额，后台核单后再核对钱包，不耽误后面的场馆
        const pending = list.filter(a => a.status === 'pending').length;
        if (pending || list.some(a => a.payout === undefined)) {
          await leaveVenue(h5!, venue, before!, shot!).catch(() => {});
          requireSafe(await recoverAll(h5!, venue), '已点一次「一键回收」，钱仍在场馆，请稍后重新查单');
          journal!.recovered(venue);
          walletUnclear = false;
          return { status: pending ? 'WARN' : 'PASS', note: '余额已收回，' + (pending ? pending + ' 笔待核，' : '') + '钱包在后台核单后核对' };
        }
        try {
          const result = await leaveVenue(h5!, venue, before!, shot!);
          evidence.log('CP5-2 ' + venue, '观察', (result.priorReturn ? '转入前已转回 ' + result.priorReturn + '，' : '') +
            '转入 ' + result.incoming + '，离场转回 ' + (result.returned ?? '未见') +
            '，离场主账户 ' + result.main + '，平台场馆余额 ' + result.game);
          const { note, tail } = reconcileWallet(venue, before!, result, list, entry?.netDebit, entry?.game);
          journal!.reconciled(venue, tail);
          walletUnclear = false;
          return note;
        } catch (e) {
          const reason = safeReason(e);
          const { status, note } = await recheckWallet(venue, before!.at);
          walletUnclear = false;
          return { status, note: note + (status === 'PASS' ? '' : '。离场时：' + reason) };
        }
      });
      const fallback = plan.mode === 'date' || plan.mode === 'review' ? plan.run : localDay(before?.at ?? journal?.header.opened);
      jobs.push({ venue, fallback, attempts: attempts() });
    }
    // 汇总复查按各笔真实投注时间筛选，包含跨日窗口。核清后补核等待中的钱包。
    const priceReview = candidate?.status === 'booked' && candidate.previewOdds !== undefined ? candidate : undefined;
    if (write && !plan.prepare) {
      const open = journal!.attempts.filter(needsQuery);
      evidence.log('[前台完成]', '观察', frontSummary(plan.only, plan.count, journal!.attempts, evidence.errors) +
        (open.length ? '。后台核对中，最晚到 ' + localTime(reviewDeadline(open)) : ''));
    }
    await pollVenues(jobs, async job => {
      if (priceReview && !job.attempts.includes(priceReview)) {
        evidence.log('S6 ' + job.venue, 'SKIP', '本次仅人工核对指定赔率异常单，其他流水状态不变');
        return 'done';
      }
      return test.step('S6 ' + job.venue + ' 只读核单', async () => {
        try {
          const pending = candidate ? undefined : journal?.settleable(job.venue);
          const rows = await verify(admin, job.venue, job.fallback, job.attempts, evidence, pending, priceReview);
          if (rows === 'retry') return 'retry';
          if (rows && pending) {
            journal!.settle(job.venue, rows);
            evidence.log('S6 ' + job.venue, '观察', '待核的一笔' + (pending.before === undefined ? '没有前台回执，' : '') + '后台唯一匹配且赔率一致，已自动结案');
          } else if (rows && journal && !priceReview) {
            const saved = journal.confirmOrders(job.venue, rows);
            if (saved) evidence.log('S6 ' + job.venue, '观察', '本机已记录 ' + saved + ' 笔受理单的后台核实结果');
          }
          if (candidate && job.attempts.includes(candidate)) reviewRows = rows;
          const enteredAt = write ? journal!.enteredAt(job.venue) : undefined;
          if (enteredAt !== undefined) {
            const { status, note } = await recheckWallet(job.venue, enteredAt);
            evidence.log('S5 ' + job.venue + ' 钱包', status, note);
          }
          evidence.log('CP6-1 ' + job.venue, 'PASS', '场馆、投注日和会员均已核对');
        } catch (e) {
          await evidence.failed(admin, '6', job.venue, true);
          evidence.log('S6 ' + job.venue, 'BLOCKED', safeReason(e));
        }
        return 'done';
      });
    });
    if (evidence.errors.length) throw Error('存在阻塞，请查看本轮执行记录。禁止重复提交');
    if (plan.resolution) {
      requireSafe(candidate && journal && reviewRows, '缺少人工结案对应的后台复核结果');
      journal.resolve(plan.resolution, candidate, reviewRows);
      if (priceReview && journal.unverifiedOrders.length) {
        evidence.log('S6', '观察', '仍有其他受理单未核实，请单独 --check 原轮次，不得补投');
      }
      evidence.log('S6 ' + candidate.venue, '观察', '原流水 #' + (plan.resolution.index + 1) +
        (candidate.status === 'booked' ? ' 人工核实已入账' : ' 人工核实未入账') + '，追加结案记录 ' + plan.resolution.ref);
    }
    if (plan.walletReviewed) {
      requireSafe(plan.mode === 'check' && journal?.enteredAt(plan.walletReviewed) !== undefined && plan.walletRef, '需先核对原场馆和原轮次及凭证');
      journal.confirmWallet(plan.walletReviewed, plan.walletRef);
      evidence.log('S5 ' + plan.walletReviewed, '观察', '按本次人工确认登记钱包已复核，证据 ' + plan.walletRef);
    } else if (recheck && journal && h5) {
      for (const [venue, at] of journal.outstanding) {
        try {
          const { status, note } = await recheckWallet(venue, at);
          evidence.log('S5 ' + venue, status, note);
        } catch (e) {
          await evidence.failed(h5, '5', venue);
          evidence.log('S5 ' + venue, 'BLOCKED', safeReason(e));
          throw e;
        }
      }
    }
  } catch (e) {
    if (!evidence.errors.length) evidence.log('S1', 'BLOCKED', safeReason(e));
    throw Error(evidence.errors.join('\n'));
  } finally {
    try {
      await mobile?.close().catch(() => {});
      await pc?.close().catch(() => {});
      await evidence.finish(journal?.attempts ?? []);
    } finally {
      release?.();
    }
  }
});

// 报告只留简短错误，避免把原始页面、动态码、网址或输入值写进记录。
function safeReason(e: unknown): string {
  if (e instanceof UnresolvedRound) return e.message;
  const msg = e instanceof Error ? e.message.split('\n', 1)[0] : '';
  const text = msg.replace(/https?:\S+|\d{5,}|[A-Za-z0-9_-]{25,}/gi, '…');
  if (!/[\u4e00-\u9fa5]/.test(text) || /密码|验证码|令牌|输入值|用户名|locator\.|expect\(/i.test(text)) {
    return '页面、环境或身份校验未通过，请在本地复核对应步骤';
  }
  return text.slice(0, 110);
}
