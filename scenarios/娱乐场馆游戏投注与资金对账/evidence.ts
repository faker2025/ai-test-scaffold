import { writeFileSync } from 'node:fs';
import type { Frame, Locator, Page, TestInfo } from '@playwright/test';
import { reportMeta, reportProblem, reportRow, type Status } from '../_lib/final-report';
import { connectionProblem } from '../_lib/managed-browser';
import { oddsLabels, type Attempt, type Shot, type Venue } from './model';
import { BrokenRound, describe, localTime, type Plan } from './run';

const accounts = () => [process.env.TESTENV_ACCOUNTS_ADMIN_USERNAME, process.env.TESTENV_ACCOUNTS_CASH_USER_USERNAME]
  .filter((name): name is string => !!name);

// 去掉账号、网址、单号和长串标识，合并空白，避免破坏记录表格
export function scrub(text: string) {
  for (const name of accounts()) text = text.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '***');
  return text.replace(/(?:https?|wss?):\S+|PLAYER\d+|(?:\d{1,3}\.){3}\d{1,3}|\d{6,}|[A-Za-z0-9_-]{25,}/gi, '…').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
}

// 会员登录没完成。message 由 wallet.ts 用固定步骤名和脱敏后的页面提示拼成，可以直接写进报告；shot 是截图文件名。
export class LoginFailed extends Error {
  constructor(message: string, readonly shot?: string) { super(message); }
}

// 报告只留简短错误，避免把原始页面、动态码、网址或输入值写进记录。页面操作失败时写明卡在哪个元素。
export function safeReason(e: unknown): string {
  const interrupted = connectionProblem(e);
  if (interrupted) return interrupted;
  if (e instanceof BrokenRound || e instanceof LoginFailed) return e.message;
  const full = e instanceof Error ? e.message.replace(/\x1b\[[\d;]*m/g, '') : '';
  const first = full.split('\n', 1)[0];
  // 只有导航类错误标成加载失败。元素等待超时和明确的业务校验仍由下面的分支说明。
  if (/^(?:(?:page|frame)\.(?:goto|reload|goBack|goForward|waitForNavigation|waitForLoadState):|navigation timeout)/i.test(first)) {
    if (/timeout|timed out/i.test(first)) return '页面加载超时';
    if (/net::ERR_|NS_ERROR_/i.test(first)) return '页面加载失败，网络请求异常';
    return '页面导航失败';
  }
  if (/^page\.screenshot:/i.test(first)) return /timeout|timed out/i.test(first) ? '页面截图超时' : '页面截图失败';
  if (/[\u4e00-\u9fa5]/.test(first) && !/密码|验证码|令牌|输入值|用户名|locator\.|expect\(/i.test(first)) {
    return scrub(first).slice(0, 110);
  }
  const target = /(?:waiting for|Locator:)\s*(.+)/.exec(full)?.[1] ?? /strict mode violation: (.+?) resolved to/.exec(full)?.[1];
  if (!target || /密码|验证码|令牌|用户名|password|code|totp/i.test(target)) return '页面、环境或身份校验未通过，请在本地复核对应步骤';
  const count = /resolved to (\d+) elements/.exec(full)?.[1];
  const why = count ? '有 ' + count + ' 个相同元素' : /intercepts pointer events/.test(full) ? '被其他内容挡住' :
    /not enabled/.test(full) ? '不可点击' : /not stable/.test(full) ? '一直在移动' : /resolved to (?:\d+ )?hidden|unexpected value "hidden"/.test(full) ? '存在但不可见' : '没有等到';
  return '页面元素' + why + '：' + scrub(target).slice(0, 150);
}

// 投注结束、后台还没核完时先报的一行结果
export function frontSummary(venues: readonly Venue[], count: number, attempts: readonly Attempt[], errors: readonly string[]) {
  const line = (venue: Venue) => {
    const of = (status: Attempt['status']) => attempts.filter(a => a.venue === venue && a.status === status);
    const accepted = of('accepted');
    const pending = of('pending').length;
    return venue + ' 受理 ' + accepted.length + '/' + count + ' 笔共 ' + accepted.reduce((sum, a) => sum + a.amount, 0) + ' 元' +
      (pending ? '，待核 ' + pending + ' 笔' : '');
  };
  return venues.map(line).join('；') +
    (errors.length ? '。问题：' + errors.map(e => e.split(' | ').filter((_, i) => i === 1 || i === 3).join(' ')).join('；') : '');
}

// 要打码的会员编号、IP 和长数字（可能是手机号、卡号）。标着单号的注单号不打码，方便核对，11 位的仍按手机号盖住。长数字和 IP 须在同一段文字里，
// 否则数字键盘、一排赔率连起来也会被当成单号盖住，AI 就看不到按键
export const privateText = (frame: Frame) => [
  frame.getByText(/PLAYER\d+/i),
  frame.locator("xpath=//body//*[text()[contains(translate(., '123456789', '000000000'), '00000000000')]]" +
    "[not(text()[contains(translate(., '123456789', '000000000'), '000000000000')] and ancestor-or-self::*[position() <= 3][string-length(normalize-space(.)) < 80][contains(., '单号') or contains(., '单编号')])]"),
  frame.getByText(/(?:\d{1,3}\.){3}\d{1,3}/).and(frame.locator("xpath=//body//*[text()[string-length(.) - string-length(translate(., '.', '')) >= 3]]")),
];

// 仅存于本轮私有输出目录。主动留证，禁用未打码的默认失败截图和 trace。
export class Evidence {
  lines: string[] = [];
  pictures: string[] = [];
  errors: string[] = [];
  private warnings: string[] = [];
  constructor(private info: TestInfo, private plan: Plan) {}

  /** 登记最终报告的步骤：登录，再加每个场馆一行。查单要读到原轮次才知道有哪些场馆 */
  planned(only: readonly Venue[]) {
    const { mode, run, count } = this.plan, dry = mode === 'preview';
    const skip = dry ? { status: 'SKIP' as const, actual: '离线预演，没有访问网站' } : {};
    reportMeta(this.info, {
      mode: { preview: '离线预演', review: '复核，不提交', date: '按日期查单', check: '查单', new: this.plan.prepare ? '定位检查，会转账不投注' : '新轮次' }[mode], run,
      account: process.env.TESTENV_ACCOUNTS_CASH_USER_USERNAME,
      next: '不要补投，发送 /qa 查单 娱乐场馆游戏投注与资金对账 ' + (run || '<轮次>'),
    });
    reportRow(this.info, { id: 'S1', name: '登录与准备', expected: mode === 'new' || mode === 'review' ? '会员和后台都登录成功' : '后台登录成功', ...skip });
    for (const venue of only) reportRow(this.info, {
      id: venue, name: mode === 'review' ? '进场检查，不投注' : mode === 'check' || mode === 'date' ? '后台核单' : this.plan.prepare ? '定位检查，不投注' : '投注和对账', match: venue,
      expected: mode === 'new' && !this.plan.prepare ? count + ' 笔都受理，后台查到注单，金额一致，余额收回且钱包对得上' : '只检查，不投注，后台能查到对应记录', ...skip,
    });
  }

  passed(id: string, actual: string, status: Status = 'PASS') {
    reportRow(this.info, { id, status, actual });
  }

  log(stage: string, status: 'PASS' | 'WARN' | 'BLOCKED' | 'SKIP' | '观察', note: string) {
    const entry = [localTime(), stage, status, note].join(' | ');
    this.lines.push('| ' + entry + ' |');
    if (status === 'BLOCKED') {
      this.errors.push(entry);
      reportProblem(this.info, '未确认', stage + '：' + note);
    }
    if (status === 'WARN') {
      this.warnings.push(stage + ' ' + note);
      this.info.annotations.push({ type: 'WARN', description: stage + ' ' + note });
      // 钱包对不上的不能算通过，其他告警只写出来
      reportProblem(this.info, /钱包有差异/.test(note) ? '未确认' : '告警', stage + '：' + note);
    }
    console.log(entry);
  }

  shot(page: Page, venue: string, admin = false): Shot {
    return async (label: string, masks: Locator[] = []) => {
      if (!/^[a-z0-9-]+$/i.test(label)) throw Error('检查点名称异常');
      // 每分钟核单一次，同名的查询截图用新的盖掉旧的
      const name = label + '-' + venue + (label.startsWith('cp-6-1-query-') ? '' : '-' + (this.pictures.length + 1)) + '.png';
      const mask = [...masks];
      for (const frame of page.frames()) {
        mask.push(frame.locator('input[type=password],input[autocomplete=one-time-code],input#code,input#keyCode,img[alt="验证码"]'));
        for (const account of accounts()) mask.push(frame.getByText(account, { exact: false }));
        mask.push(...privateText(frame));
      }
      if (admin) mask.push(page.locator('header,.dl-header,.ant-layout-header'));
      const viewport = page.viewportSize();
      const clip = admin && viewport ? { x: 0, y: 95, width: viewport.width, height: viewport.height - 95 } : undefined;
      const file = this.info.outputPath(name);
      await page.screenshot({ path: file, scale: 'css', mask, clip, timeout: 8500 });
      if (!this.pictures.includes(name)) this.pictures.push(name);
      await this.info.attach(name, { path: file, contentType: 'image/png' });
    };
  }

  async failed(page: Page, stage: string, venue: Venue, admin = false) {
    if (page.isClosed() || await page.locator('input[type=password]:visible,input#code:visible').count().catch(() => 1)) return;
    const masks = admin ? page.frames().flatMap(f => [f.locator('table,.ant-table,.ant-select,input,.ant-dropdown')]) : [];
    const taken = this.pictures.length;
    await this.shot(page, venue, admin)('fail-' + stage + '-1', masks).catch(() => {});
    if (admin) return;
    // 游戏画面保留在截图里，账号和长单号照常遮住。再记下当时的文字，供判断是维护、弹窗还是加载慢。
    const frames = page.frames().slice(1);
    const texts = await Promise.all((frames.length ? frames : [page.mainFrame()])
      .map(f => f.locator('body').innerText({ timeout: 2000 }).catch(() => '')));
    const seen = scrub(texts.join(' '));
    this.log('S' + stage + ' ' + venue + ' 失败画面', '观察', (this.pictures[taken] ?? '截图失败') +
      '，游戏内文字：' + (seen.slice(0, 200) || '无'));
  }

  async finish(attempts: Attempt[]) {
    const warning = this.warnings.length ? '⚠️ 有 ' + this.warnings.length + ' 项告警：' + this.warnings.join('；') : '';
    if (warning) console.warn(warning);
    const report = [
      '# 娱乐场馆游戏投注与资金对账 · ' + this.plan.mode + ' ' + this.plan.run, '',
      ...(warning ? ['> ' + warning, ''] : []),
      this.plan.mode === 'preview' ? '仅离线预演，未登录，未执行业务步骤。' :
        '环境 ' + process.env.TESTENV_NAME + '（模拟额度），账号键 cash_user / admin，上海时间。草稿待人工复核。', '',
      describe(this.plan), '', '| 时间 | 段 | 结果 | 说明 |', '|---|---|---|---|', ...this.lines, '',
      '## 逐笔流水', '',
      ...attempts.map((a, index) => '- #' + (index + 1) + ' ' + a.venue + ' ' + localTime(a.at) + ' 计划金额 ' + a.amount +
        ({ pending: ' 待核，不得补投', 'not-submitted': ' 提交前停止，未提交', booked: ' 人工核实已入账',
          'not-booked': ' 人工核实未入账', accepted: ' 已受理' })[a.status] +
        (a.nativeBefore === undefined ? '' : '，提交前场馆原生余额 ' + a.nativeBefore) +
        (a.submissionKind ? '，提交方式 ' + (a.submissionKind === 'slide' ? '向右滑动' : '点击') : '') +
        (a.previewOdds === undefined ? '' : '，自动接受设置 ' + oddsLabels[a.oddsPolicy ?? 'unknown'] + '，预览赔率 ' + a.previewOdds +
          '，回执赔率 ' + (a.receiptOdds ?? '未核') + (a.backendOdds === undefined ? '' : '，后台赔率 ' + a.backendOdds)) +
        (a.before === undefined ? '' : '，显示余额 ' + a.before + ' → ' + a.after) +
        (a.slotBalance ? '，后台派彩 ' + a.payout + '，核算余额 ' + a.slotBalance.before + ' → ' + a.slotBalance.after :
          a.payout === undefined ? (a.venue === 'PP电子' && a.after !== undefined ? '，派彩待后台核对' : '') : (a.status === 'accepted' || a.previewOdds !== undefined ? '，返还 ' : '，原余额推算返还 ') + a.payout) +
        (a.review ? '，复核 ' + localTime(a.review.at) + '，证据 ' + a.review.ref : '') +
        (a.issue ? ' 期号 ' + a.issue : '') + (a.ticket ? ' 尾号 ' + a.ticket : '')),
      attempts.length ? '' : '本次没有加载或生成投注流水。查单返回的行数只反映查询范围。', '',
      '## 证据', '', ...this.pictures.map(p => '- [' + p + '](./' + p + ')'), '',
    ];
    if (this.errors.length) writeFileSync(this.info.outputPath('fail.md'), this.errors.join('\n') + '\n');
    const file = this.info.outputPath('执行记录.md');
    writeFileSync(file, report.join('\n'));
    await this.info.attach('执行记录', { path: file, contentType: 'text/markdown' });
    console.log('执行记录 ' + file);
  }
}
