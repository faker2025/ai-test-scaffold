// 统一的最终报告。场景脚本用 reportMeta / reportRow / reportProblem 登记，测试结束后由下面的 reporter 汇总。
// 放在 reporter 里生成：脚本超时、中途报错或还没开始就停下时，也一样有报告。
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import type { TestInfo } from '@playwright/test';
import { redact } from './redact-reporter';

/** 未确认：自动化没操作成功，还不能判定业务有没有问题。不给 status 且步骤已开始，按「未确认」算 */
export type Status = 'PASS' | 'FAIL' | '未确认' | 'BLOCKED' | 'SKIP' | '未执行';
/** match 用来把截图名、报错和步骤归到这一行，默认按段号认，如 S5 认「CP5-2 …」「FAIL S5」 */
type Row = { id: string; name: string; expected: string; match?: string; status?: Status; actual?: string };
type Meta = { mode?: string; account?: string; run?: string; next?: string };
type Problem = { level: 'FAIL' | '未确认' | 'BLOCKED' | '告警'; text: string };

const TYPE = '最终报告数据';
const push = (info: TestInfo, data: object) => void info.annotations.push({ type: TYPE, description: JSON.stringify(data) });
export const reportMeta = (info: TestInfo, meta: Meta) => push(info, { meta });
/** 先登记全部计划步骤，做完再用同一个 id 补 status 和 actual */
export const reportRow = (info: TestInfo, row: Partial<Row> & { id: string }) => push(info, { row });
/** text 开头写步骤号或笔号，用来归到对应步骤；对不上的列在「其他问题」 */
export const reportProblem = (info: TestInfo, level: Problem['level'], text: string) => push(info, { problem: { level, text } });

/** 检查点断言不符才算 FAIL；点不到、等不到、弹窗挡住只说明自动化没做成 */
export const failLevel = (e: unknown): 'FAIL' | '未确认' => e instanceof Error && e.message.includes('expect(') ? 'FAIL' : '未确认';

export const envLabel = (name = process.env.TESTENV_NAME ?? '') => ({ uat: 'UAT', test: 'SIT' } as Record<string, string>)[name] ?? name;

const at = (time: number) => new Date(time + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
const span = (ms: number) => ms < 60_000 ? `${Math.round(ms / 1000)} 秒` : `${Math.floor(ms / 60_000)} 分 ${Math.round(ms % 60_000 / 1000)} 秒`;
const firstLine = (text = '') => text.replace(/\x1b\[[\d;]*m/g, '').split('\n')[0].replace(/^Error: /, '').trim();

const git = (...args: string[]) => spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: path.resolve(__dirname, '../..'), encoding: 'utf8' });
/** 脚手架版本。跑的不是主分支上的脚本时返回 changed，这样的结果不能用来验收 */
export function scaffoldVersion(): { commit: string; changed: string } {
  const files = (git('status', '--porcelain', '-uall', '--', 'scenarios', 'scripts', ':!*.md').stdout ?? '').split('\n').filter(Boolean).map(l => l.slice(3));
  const local = git('merge-base', '--is-ancestor', 'HEAD', 'origin/main').status === 1;
  return {
    commit: git('rev-parse', '--short', 'HEAD').stdout?.trim() || '未知',
    changed: files.length ? `脚本有改动：${files.slice(0, 5).join('、')}${files.length > 5 ? ` 等 ${files.length} 个文件` : ''}` : local ? '有没进主分支的提交' : '',
  };
}

export type RunData = {
  title: string; env: string; started: number; duration: number; passed: boolean; cut: string;
  notes: { type: string; description?: string }[]; steps: { title: string; duration: number }[]; errors: string[]; shots: string[];
  version: { commit: string; changed: string };
};

const icon: Record<Status, string> = { PASS: '✅', FAIL: '❌', 未确认: '⚠️', BLOCKED: '⛔', SKIP: '➖', 未执行: '⏸️' };
const severity: Status[] = ['FAIL', '未确认', 'BLOCKED'];

export function buildReport(d: RunData): { result: string; text: string } {
  const meta: Meta = {};
  const rows = new Map<string, Row>();
  const problems: (Problem & { id?: string })[] = [];
  for (const { type, description = '' } of d.notes) {
    const id = type.match(/^(S\d+) BLOCKED$/)?.[1];
    if (id) problems.push({ level: 'BLOCKED', text: description, id });
    if (type !== TYPE) continue;
    const data: { meta?: Meta; row?: Row; problem?: Problem } = JSON.parse(description);
    Object.assign(meta, data.meta);
    if (data.row) rows.set(data.row.id, { ...rows.get(data.row.id), ...data.row });
    if (data.problem) problems.push(data.problem);
  }
  // 软断言不经过脚本的 catch，只在结果里有。「失败的…」是脚本自己的汇总断言，内容前面都登记过
  for (const e of d.errors) if (!/^失败的/.test(e)) problems.push({ level: 'FAIL', text: e });

  const used = new Set<unknown>();
  const list = [...rows.values()].map(row => {
    const re = new RegExp(row.match ?? `^(?:FAIL |BLOCKED |DRY )?(?:CP|S)${row.id.replace(/\D/g, '')}(?!\\d)`);
    const mine = problems.filter(p => p.id ? p.id === row.id : re.test(p.text));
    const shots = d.shots.filter(s => re.test(s.replace(/^\d+-/, '')));
    [...mine, ...shots].forEach(x => used.add(x));
    const steps = d.steps.filter(s => re.test(s.title));
    const worst = severity.find(s => mine.some(p => p.level === s));
    // 已判 FAIL 的不被较轻的问题盖住
    const status = severity.find(s => s === row.status || s === worst) ?? row.status ?? (steps.length ? '未确认' : '未执行');
    const actual = [row.actual, ...mine.map(p => p.text)].filter(Boolean);
    if (!actual.length) actual.push(status === '未确认' ? `做到一半就停了${d.cut ? `（${d.cut}）` : ''}` : status === '未执行' ? '前面停下了，没有做' : '无');
    return { ...row, status, actual: [...new Set(actual)].join('\n        '), shots, time: steps.reduce((sum, s) => sum + Math.max(0, s.duration), 0) };
  });
  const others = [...new Set(problems.filter(p => !used.has(p)).map(p => p.text))];
  if (d.cut && !others.length) others.push(d.cut);
  const count = (s: Status) => list.filter(r => r.status === s).length;
  const open = count('未确认') + count('BLOCKED') + count('未执行');
  let result = count('FAIL') ? 'FAIL' : open || !list.length ? count('PASS') ? '部分完成' : 'BLOCKED'
    : !d.passed ? 'FAIL' : count('PASS') ? 'PASS' : meta.mode?.includes('预演') ? '仅预演，未执行' : '没有要执行的步骤';
  if (result === 'PASS' && d.version.changed) result = '待复核';
  const tally = (Object.keys(icon) as Status[]).filter(count).map(s => `${s} ${count(s)}`).join('，');
  const todo = list.filter(r => !['PASS', 'SKIP'].includes(r.status));
  const rest = d.shots.filter(s => !used.has(s));
  const text = [
    `测试报告：${d.title}`,
    `结论：${result}${list.length ? `（共 ${list.length} 步：${tally}）` : '，没有开始执行'}`,
    `环境：${d.env || '未知'} ｜ 模式：${meta.mode ?? '未知'} ｜ 账号：${meta.account ?? '无'}${meta.run ? ` ｜ 轮次：${meta.run}` : ''}`,
    `时间：${at(d.started)} 至 ${at(d.started + d.duration).slice(11)}（${span(d.duration)}，上海时间）`,
    `脚手架版本：${d.version.commit}，${d.version.changed ? `⚠️ ${d.version.changed}。本次结果不能用来验收` : '脚本没有改动'}`,
    ...(list.length ? ['', '步骤明细'] : []),
    ...list.flatMap(r => [
      `${icon[r.status]} ${r.id} ${r.name}：${r.status}${r.time ? `（${span(r.time)}）` : ''}`,
      `  预期：${r.expected}`, `  实际：${r.actual}`, ...(r.shots.length ? [`  截图：${r.shots.join('、')}`] : []),
    ]),
    ...(others.length ? ['', '其他问题', ...others.map(t => `- ${t}`)] : []),
    ...(rest.length ? ['', `其他截图：${rest.join('、')}`] : []),
    '', '待处理',
    ...(todo.length ? todo.map(r => `- ${r.id} ${r.name}：${r.status === 'FAIL' ? '检查点不符，请对照截图确认是业务问题还是页面改版'
      : r.status === '未确认' ? '自动化没做完，不能判定业务有问题，也不能算通过' : r.status === 'BLOCKED' ? '前置条件没满足，处理后再测' : '还没测'}`)
      : [others.length || !d.passed ? '- 先处理上面的问题' : '- 无']),
    ...(meta.next && todo.length + others.length ? ['', `下一步：${meta.next}`] : []),
  ].join('\n');
  return { result, text: redact(text.replace(/\x1b\[[\d;]*m/g, '')) };
}

export default class FinalReporter implements Reporter {
  constructor(private options: { dir?: string } = {}) {}

  onTestEnd(test: TestCase, result: TestResult): void {
    // 娱乐场馆 AI 随机试玩要经 venue-ai.py 转发，在 ai.spec.ts 里自己出 [最终报告]
    if (path.basename(test.location.file) !== 'scenario.spec.ts' || result.status === 'skipped') return;
    try {
      const title = path.basename(path.dirname(test.location.file));
      const started = result.startTime.getTime();
      // 每轮单独一个目录，不会被下一轮清掉，截图也不会和以前的混在一起
      const dir = path.join(this.options.dir ?? path.resolve(__dirname, '../../.playwright-mcp/reports'), `${title}-${at(started).replace(/[-:]/g, '').replace(' ', '-')}`);
      fs.mkdirSync(dir, { recursive: true });
      const shots: string[] = [];
      for (const a of result.attachments) {
        // Playwright 自动截的失败图可能停在令牌密钥页，不放进报告
        if (a.contentType !== 'image/png' || a.name === 'screenshot') continue;
        const name = `${String(shots.length + 1).padStart(2, '0')}-${a.name.replace(/\.png$/, '').replace(/[\\/:*?"<>|\s]+/g, ' ')}.png`;
        if (a.body) fs.writeFileSync(path.join(dir, name), a.body);
        else if (a.path) fs.copyFileSync(a.path, path.join(dir, name));
        shots.push(name);
      }
      const { text } = buildReport({
        title, env: envLabel(), started, duration: result.duration, passed: result.status === 'passed',
        cut: result.status === 'timedOut' ? '脚本超时' : result.status === 'interrupted' ? '脚本被中断' : '',
        notes: result.annotations, steps: result.steps.map(s => ({ title: s.title, duration: s.duration })),
        errors: result.errors.map(e => firstLine(e.message)).filter(m => m && !/^Test timeout/.test(m)), shots, version: scaffoldVersion(),
      });
      fs.writeFileSync(path.join(dir, '最终报告.md'), text.replace(/\n/g, '  \n') + '\n');
      console.log(`\n[最终报告]\n${text}\n报告和截图目录：${dir}\n[报告结束]`);
    } catch (e) {
      console.log(`\n[最终报告] 没能生成：${firstLine(String(e))}。这次执行没有报告，不能算完成`);
    }
  }
}
