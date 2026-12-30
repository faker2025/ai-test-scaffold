// npm run scenario:sports                 离线预演
// npm run scenario:sports -- --review    草稿预检，零提交，其他环境加 --env <环境键>
import { test, expect, type Browser, type Locator, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { watchBackend } from '../_lib/backend';
import { openBrowser } from '../_lib/browser';
import { env, production } from '../_lib/testenv';
import { lockRun } from '../_lib/run-lock';
import { noBets, reportMeta, reportProblem, reportRow } from '../_lib/final-report';
import { adminSession, isAdminLoggedIn, loginAdmin } from '../_lib/admin-login';
import { betHistory, loginMember, recoverAll } from '../娱乐场馆游戏投注与资金对账/wallet';
import { queryOrders } from '../娱乐场馆游戏投注与资金对账/admin';
import { safeReason } from '../娱乐场馆游戏投注与资金对账/evidence';
import { ledgerRoot, localDay, localTime, requireSafe } from '../娱乐场馆游戏投注与资金对账/run';
import { oldRounds } from '../娱乐场馆游戏投注与资金对账/session';
import { planFrom, preflight } from './plan';
import { kinds, providers, labelOf, type Provider, type Slip } from './model';
import { gapNote, minNext, SportsLedger } from './ledger';
import { enterSports, inspectEbDuringUpgrade, openProvider, prepare, clearDraft, submitOnce, closeReceipt } from './front';
import { verifySports, sportsDays } from './admin';
import { matchHistory } from './history';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.describe.configure({ retries: 0 });

test('体育单关串关与资金对账', async ({ headless }, info) => {
  test.skip(info.project.name !== 'h5', '体育页仅使用 H5 入口');
  const plan = planFrom(process.env);
  const resume = plan.mode === 'resume';
  // 续跑需先核对原单，再核对本次新单，各自最多等待 30 分钟。
  test.setTimeout((resume ? 78 : 48) * 60_000);
  const create = plan.mode === 'new' || resume;
  const review = plan.mode === 'review';
  const frontOnly = plan.mode !== 'preview' && production(); // 生产不登录后台
  const records: string[] = [], images: string[] = [], blocked: string[] = [];
  let scope: readonly Provider[] = plan.only ? [plan.only] : providers;
  let ledger: SportsLedger | undefined, release: (() => void) | undefined;
  let h5: Page | undefined, admin: Page | undefined;
  let pc: Browser | undefined, mobile: Browser | undefined;
  let stage = 'S1', member = '';
  const log = (status: string, text: string) => {
    const line = [localTime(), stage, status, text].join(' | ');
    records.push('| ' + line + ' |');
    if (status === 'BLOCKED') {
      blocked.push(line);
      reportProblem(info, '未确认', stage + ' ' + text);
    }
    console.log(line);
  };
  // 最终报告的步骤：登录、逐张注单、后台核单
  const skip = plan.mode === 'preview' ? { status: 'SKIP' as const, actual: '离线预演，没有访问网站' } : {};
  reportMeta(info, {
    mode: { preview: '离线预演', review: '复核，不提交', check: '查单', new: '新轮次', resume: '续跑' }[plan.mode], run: plan.run,
    account: process.env.TESTENV_ACCOUNTS_CASH_USER_USERNAME,
    next: frontOnly ? '不要补投，请在平台「注单」页按时间和金额核对本轮' : '不要补投，发送 /qa 查单 体育单关串关与资金对账 ' + (plan.run || '<轮次>'),
  });
  reportRow(info, { id: 'S1', name: '登录与准备', expected: frontOnly ? '会员登录成功' : '会员和后台都登录成功', match: '^(S1|CP1|cp-1|fail-1)(?!\\d)', ...skip });
  if (plan.mode !== 'check') for (const provider of scope) for (const kind of kinds) reportRow(info, {
    id: labelOf(provider, kind), name: review ? '填写注单，不投注' : '投注 ' + plan.amount + ' 元',
    expected: review ? '能填好注单，不提交' : '提交一次，前台受理，体育余额减少 ' + plan.amount,
    match: '^(S[234] ' + labelOf(provider, kind) + '|cp-[234]-' + provider.toLowerCase() + '-' + kind + ')(?![a-z0-9])', ...skip,
  });
  if (frontOnly && !review) reportRow(info, { id: 'S5', name: '注单记录核对（未查后台）', expected: '每张注单都在平台「注单」页查到，本金和时间一致', match: '^(S5|cp-5|fail-5)(?!\\d)' });
  else if (!frontOnly) reportRow(info, { id: 'S5', name: review ? '后台查询检查' : '后台核单', expected: review ? '后台能按场馆、日期和会员查询' : '每张注单都在后台查到，会员、场馆、金额和对阵一致', match: '^(S5|cp-5|fail-5)(?!\\d)', ...skip });
  async function shot(page: Page, label: string, masks: Locator[] = []) {
    if (await page.locator('input[type=password]:visible,input#code:visible').count()) return;
    const mask = [...masks];
    for (const f of page.frames()) {
      for (const who of [member, process.env.TESTENV_ACCOUNTS_ADMIN_USERNAME].filter((w): w is string => !!w)) mask.push(f.getByText(who));
      // 不要把键盘上连排的 1～9 当成账号。后台输出保留场馆和投注时间，仅隐藏会员等敏感列。
      mask.push(f.getByText(/(?:\d{1,3}\.){3}\d{1,3}/), f.locator('input:not(#minCreateTime):not(#maxCreateTime), img[alt="验证码"]'));
      if (page === admin) mask.push(f.locator('header,.dl-header,.ant-layout-header'), f.getByText(/\d{8,}/));
      else mask.push(f.locator('body :not(:has(*))').filter({ hasText: /\d{8,}/ }));
      if (label.startsWith('fail') && page === admin) mask.push(f.locator('table,.ant-table,.ant-dropdown'));
    }
    // 每分钟核单一次，同名的后台截图用新的盖掉旧的
    const name = label + (label.includes('-admin-') ? '' : '-' + (images.length + 1)) + '.png';
    const clip = page === admin ? { x: 0, y: 95, width: 1560, height: 1505 } : undefined;
    await page.screenshot({ path: info.outputPath(name), mask, maskColor: '#425260', clip, scale: 'css', timeout: 9000 });
    if (!images.includes(name)) images.push(name);
    await info.attach(name, { path: info.outputPath(name), contentType: 'image/png' });
  }
  const fail = async (e: unknown, page?: Page) => {
    log('BLOCKED', safeReason(e));
    if (page && !page.isClosed()) await shot(page, 'fail-' + stage.slice(1, 2)).catch(() => {});
  };
  try {
    await test.step('S1 核实环境、轮次及登录', async () => {
      const summary = plan.mode === 'check' ? '只读原轮次 ' + plan.run :
        scope.join('、') + ' 各一张单关和一张 2 串 1，每张 ' + plan.amount + '，计划总本金 ' + plan.amount * scope.length * kinds.length;
      log('计划', plan.mode + ' ' + summary);
      if (plan.mode === 'preview') return;
      preflight();
      requireSafe(!info.retry && !info.repeatEachIndex && info.config.workers === 1 && info.project.repeatEach === 1,
        '禁止并发、重复和自动重试');
      const ledgers = ledgerRoot(process.env), root = join(ledgers, 'sports-runs');
      member = env('TESTENV_ACCOUNTS_CASH_USER_USERNAME');
      release = await lockRun(frontOnly ? [member] : [member, env('TESTENV_ACCOUNTS_ADMIN_USERNAME')]);
      if (create) {
        const notice = oldRounds(ledgers, member, plan.run);
        if (notice) {
          log('观察', notice);
          reportMeta(info, { notice });
        }
        if (!resume) ledger = SportsLedger.create(root, plan.run, member, plan.only);
      } else if (plan.mode === 'check') {
        ledger = SportsLedger.read(root, plan.run, member, plan.reviewed ? 'reviewed' : 'check');
      }
      log('PASS', 'CP1-1 ' + env('TESTENV_NAME') + ' 配置与模式校验通过');
      if (!frontOnly) {
        pc = await openBrowser({ channel: 'chrome', headless, args: ['--no-proxy-server'] });
        admin = await pc.newPage({ ...adminSession(), viewport: { width: 1560, height: 1600 }, timezoneId: 'Asia/Shanghai' });
        await loginAdmin(admin, { account: 'admin', storageStatePath: false, manualFallback: !headless });
        expect(await isAdminLoggedIn(admin)).toBe(true);
      }
      if (resume) {
        ledger = await SportsLedger.resume(root, plan.run, member, plan.amount, orders =>
          verifySports(admin!, member, orders, (label, masks) => shot(admin!, 'cp-1-' + label, masks),
            text => log('复核', text)));
        scope = ledger.scope;
        for (const provider of providers) if (!scope.includes(provider)) for (const kind of kinds) {
          reportRow(info, { id: labelOf(provider, kind), status: 'SKIP', actual: '不在原轮次范围内' });
        }
        log('PASS', '原单均已核实，仅执行剩余 ' + (scope.length * kinds.length - ledger.orders.length) + ' 张');
      }
      if (review || create) {
        mobile = await openBrowser({ channel: info.project.use.channel ?? 'chrome', headless });
        h5 = await mobile.newPage({ viewport: { width: 393, height: 730 }, isMobile: true, hasTouch: true,
          deviceScaleFactor: 1, userAgent: info.project.use.userAgent, timezoneId: 'Asia/Shanghai' });
        watchBackend(h5, info);
        await loginMember(h5);
        if (create) {
          const done = await recoverAll(h5, 'OP体育').catch(() => false);
          log(done ? 'PASS' : '观察', done ? '已回收余额，各场馆均不到 1 元' : '未能确认场馆余额全部收回，继续按体育页余额核对');
        }
      }
      if (admin) expect(h5?.context()).not.toBe(admin.context());
      log('PASS', 'CP1-2 ' + (frontOnly ? '会员已核实，生产不登录后台' : h5 ? '前后台隔离，会员已核实' : '仅登录只读后台'));
      reportRow(info, { id: 'S1', status: 'PASS', actual: h5 ? '与预期一致' : '后台登录成功，本次不用登录会员' });
    });
    if (plan.mode === 'preview') {
      for (stage of ['S1', 'S2', 'S3', 'S4', 'S5']) log('SKIP', '离线检查计划，不访问站点');
      return;
    }
    if (h5) {
      const front = h5;
      stage = 'S2';
      try {
        await test.step('S2 从底部体育进入', async () => enterSports(front));
        let last = ledger?.changes.at(-1)?.after;
        let lastProvider = ledger?.orders.at(-1)?.provider;
        for (const provider of scope) for (const kind of kinds) {
          const name = labelOf(provider, kind);
          if (resume && ledger?.orders.some(o => o.provider === provider && o.kind === kind)) {
            log('跳过', name + ' 原单已扣款且已核实，不再提交');
            reportRow(info, { id: name, status: 'SKIP', actual: '上次已投注并核实，本次没有重投' });
            continue;
          }
          const id = provider.toLowerCase() + '-' + kind;
          stage = 'S2 ' + name;
          const floor = last === undefined ? 0 : minNext(last, lastProvider !== provider);
          lastProvider = provider;
          const before = await test.step(stage, async () => {
            const balance = await openProvider(front, provider, plan.amount, floor);
            if (last !== undefined && balance < last) log('观察', '体育余额由 ' + last + ' 变为 ' + balance + '，减少 ' + (last - balance).toFixed(2) + (balance >= floor ? '，为切换场馆留下的小数尾款' : ''));
            requireSafe(balance >= floor, '体育余额比上一张扣款后减少，超出小数尾款，来源不明');
            if (last !== undefined && balance > last) log('观察', '两张之间余额增加 ' + (balance - last).toFixed(2) + '，可能是旧单派彩，来源未核');
            await shot(front, 'cp-2-' + id);
            log('PASS', 'CP2-1 早盘就绪，CP2-2 余额 ' + balance);
            return balance;
          });
          stage = 'S3 ' + name;
          const slip: Slip = await test.step(stage, async () => {
            const current = await prepare(front, provider, kind, plan.amount, before);
            await shot(front, 'cp-3-' + id);
            log('PASS', 'CP3-1 独立赛事 ' + current.legs.length + ' 场，CP3-2 整张本金 ' + current.amount);
            return current;
          });
          stage = 'S4 ' + name;
          last = await test.step(stage, async () => {
            if (review) {
              await clearDraft(front, slip, before);
              log('PASS', 'CP4-1 本次草稿已清除，余额未变');
              log('SKIP', 'CP4-2 未提交，未发生扣款测试');
              reportRow(info, { id: name, status: 'PASS', actual: '注单已填好并清除，没有提交' });
              return before;
            }
            requireSafe(create && ledger && (frontOnly || await isAdminLoggedIn(admin!)), '提交前授权或后台状态无效');
            const after = await submitOnce(front, slip, before, ledger, plan.run);
            log('PASS', 'CP4-1 本张一次点击，CP4-2 体育余额 ' + before + ' → ' + after + (frontOnly ? '，待核对注单记录' : '，待后台核单'));
            reportRow(info, { id: name, status: 'PASS', actual: '前台已受理，体育余额 ' + before + ' → ' + after });
            return after;
          });
          if (review) await shot(front, 'cp-4-' + id);
          else log('观察', await closeReceipt(front, slip, () => shot(front, 'cp-4-' + id)));
        }
      } catch (e) {
        await fail(e, front);
        if (review && stage === 'S2') {
          try {
            const observation = await inspectEbDuringUpgrade(front);
            if (observation) {
              await shot(front, 'cp-2-eb-upgrade');
              log('观察', observation);
            }
          } catch {
            log('观察', '未能独立确认 EB 页签，不推断其状态');
          }
        }
        log('SKIP', '停止后续前台动作，仍可只读查单');
      }
    } else log('SKIP', '仅后台复查，跳过 S2 至 S4');

    stage = 'S5';
    if (frontOnly && review) log('SKIP', '复核不投注，没有注单可核对');
    else if (frontOnly) await test.step('S5 按平台「注单」页核对', async () => {
      const orders = ledger?.orders ?? [], found: string[] = [], problems: string[] = [];
      if (!orders.length) {
        log('SKIP', '本轮一张都没有投出，不用核单');
        return reportRow(info, { id: 'S5', status: '未执行' });
      }
      for (const provider of scope) {
        const group = orders.filter(o => o.provider === provider);
        if (!group.length) continue;
        const result = await matchHistory(group, await betHistory(h5!, provider));
        await shot(h5!, 'cp-5-' + provider.toLowerCase());
        found.push(...result.found);
        problems.push(...result.missing.map(name => name + ' 在「注单」页没对上'), ...result.extra.map(text => provider + ' 本轮时段多出 ' + text));
      }
      reportRow(info, { id: 'S5', actual: found.join('\n') || '一张都没对上' });
      requireSafe(!problems.length, problems.join('，') + '。请看截图核对，不要补投');
      if (!ledger!.complete) return log('BLOCKED', '有注单扣款没确认，仅列出「注单」页结果，不补投');
      ledger!.markVerified();
      log('PASS', 'CP5-1 ' + orders.length + ' 张注单在「注单」页的本金和时间都对上，未查后台');
      reportRow(info, { id: 'S5', status: 'PASS' });
    });
    else await test.step('S5 后台按场馆、投注时间和会员复查', async () => {
      const orders = ledger?.orders ?? [];
      if (create && !orders.length) {
        log('SKIP', '本轮一张都没有投出，不用核单');
        reportRow(info, { id: 'S5', status: '未执行' });
        return;
      }
      const evidence = (label: string, masks: Locator[]) => shot(admin!, 'cp-5-' + label, masks);
      requireSafe(review || orders.length, '原轮次无注单，未执行查单或人工结案');
      if (review || plan.reviewed) {
        for (const provider of scope) {
          const group = orders.filter(o => o.provider === provider);
          if (!review && !group.length) continue;
          const days = group.length ? sportsDays(group, Date.now()) : [localDay()];
          const rows = await queryOrders(admin!, provider === 'OP' ? 'OP体育' : 'EB体育', member, days, [],
            masks => evidence(provider.toLowerCase(), masks));
          log('PASS', 'CP5-1 ' + provider + ' ' + days.join('、') + ' ' + rows.summary);
        }
        if (plan.reviewed && ledger) {
          ledger.closeReviewed(plan.reviewed);
          log('人工复核', '已按人工复核登记 ' + plan.reviewed + '，保留原始状态');
        }
        log('SKIP', 'CP5-2 本次未自动逐笔核销');
        reportRow(info, { id: 'S5', ...(review ? { status: '未核单', actual: '复核不投注，没有注单可核对，只确认了后台能查询' }
          : { status: 'PASS', actual: '已按人工复核登记 ' + plan.reviewed + '，脚本没有逐笔核对' }) });
        return;
      }
      let progress = '';
      await verifySports(admin!, member, orders, evidence, text => log('观察', text), text => {
        console.log(text);
        // 核不齐也把已经查到的注单号写进报告
        reportRow(info, { id: 'S5', actual: progress = text.split('\n').slice(1, -1).join('\n') });
      });
      if (ledger?.complete && !ledger.reviewed) {
        ledger.markVerified();
        log('PASS', 'CP5-1 查询条件及归属已核对，CP5-2 ' + orders.length + ' 张注单与扣款均匹配');
        reportRow(info, { id: 'S5', status: 'PASS', actual: orders.length + ' 张注单都已查到\n' + progress });
      } else log('BLOCKED', '原流水不完整或已人工结案，仅列出订单匹配结果，不补投');
    });
  } catch (e) {
    await fail(e, stage === 'S5' ? admin ?? h5 : undefined);
  } finally {
    await h5?.close().catch(() => {});
    await mobile?.close().catch(() => {});
    await pc?.close().catch(() => {});
    release?.();
    if (plan.mode === 'new' && !ledger?.orders.length) reportMeta(info, { next: noBets });
    const header = '# 体育单关串关与资金对账\n\n' + (blocked.length ? '存在阻塞，禁止补投' :
      review ? '仅预检，未提交' : plan.mode === 'preview' ? '离线预演，未访问环境' : '原流水 ' + plan.run);
    const changes = ledger?.changes ?? [];
    const report = [header, '', '| 时间 | 阶段 | 状态 | 记录 |', '|---|---|---|---|', ...records,
      '', '## 原轮次逐张账变', '',
      ...(changes.length ? ['| 时间 | 注单 | 本金 | 两张之间的余额变动 | 扣款前 | 扣款后 | 实扣 | 对阵和选项 |', '|---|---|---:|---|---:|---:|---:|---|',
        ...changes.map((change, index) => ({ ...change, gap: gapNote(change, changes[index - 1]) })).map(({ order: o, before, after, gap }) => '| ' + [localTime(o.at), labelOf(o.provider,o.kind),
          o.amount, gap,
          before, after ?? '待核', after === undefined ? '待核' : (before - after).toFixed(2),
          o.legs.map(l => l.home + ' VS ' + l.away + ' ' + l.pick + ' @' + l.odds).join('、').replace(/[|<>]/g, ' ')].join(' | ') + ' |')]
        : ['本次未产生或加载注单。']),
      ledger?.pending ? '最近一张仍待核，禁止重投。' : '', '', '## 证据', '', ...images.map(n => '- [' + n + '](./' + n + ')')];
    writeFileSync(info.outputPath('执行记录.md'), report.join('\n') + '\n');
    if (blocked.length) writeFileSync(info.outputPath('fail.md'), blocked.join('\n'));
    console.log('体育场景记录', info.outputPath('执行记录.md'));
  }
  if (blocked.length) throw Error(blocked.join('\n'));
});
