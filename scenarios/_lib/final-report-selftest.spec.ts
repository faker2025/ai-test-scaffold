// 最终报告的离线检查，只用编造的数据，不访问网站。
import { expect, test, type TestInfo } from '@playwright/test';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import FinalReporter, { buildReport, failLevel, reportMeta, reportProblem, reportRow, type RunData } from './final-report';

const fake = () => ({ annotations: [] as { type: string; description?: string }[] }) as unknown as TestInfo;
const run = (info: TestInfo, more: Partial<RunData> = {}): RunData => ({
  title: '注册到完善个人资料', env: 'SIT', started: Date.UTC(2026, 11, 23, 2), duration: 371_000, passed: false, cut: '', notes: info.annotations,
  steps: [], errors: [], shots: [], version: { commit: 'abc1234', changed: '' }, ...more,
});
const nine = () => {
  const info = fake();
  reportMeta(info, { mode: '完整流程', account: 'automock1', next: '发送 /qa 补绑 SIT automock1' });
  for (let i = 1; i <= 9; i++) reportRow(info, { id: `S${i}`, name: `第 ${i} 步`, expected: '预期内容' });
  return info;
};
const pass = (info: TestInfo, ...ids: number[]) => ids.forEach(i => reportRow(info, { id: `S${i}`, status: 'PASS', actual: '与预期一致' }));

test('S5 点击超时：前面通过的保留，S5 未确认，后面未执行，不判 PASS 也不判业务失败', () => {
  const info = nine();
  pass(info, 1, 2, 3, 4);
  reportRow(info, { id: 'S5', status: failLevel(Error('locator.click: Timeout 15000ms exceeded.')), actual: 'S5：点「添加本人银行卡」超时' });
  const { result, text, html } = buildReport(run(info, { errors: ['失败的段'], shots: ['01-CP1-2 我的页.png', '02-FAIL S5.png'] }));
  expect(result).toBe('部分完成');
  for (const part of ['⚠️ 注册到完善个人资料：部分完成', '共 9 步：PASS 4，未确认 1，未执行 4', '账号：automock1', '10:00:00 至 10:06:11', '耗时：6 分 11 秒', '✅ S1 第 1 步\n✅ S2', '⚠️ S5', '⏸️ S9', '下一步：发送 /qa 补绑 SIT automock1']) expect(text).toContain(part);
  expect(text).not.toContain('失败的段');
  const page = html(shot => 'img:' + shot);
  expect(page).toMatch(/S5 第 5 步[\s\S]*src="img:02-FAIL S5\.png"[\s\S]*S6 第 6 步/);
  expect(page).not.toContain('其他截图');
});

test('全部通过才是 PASS，脚本改过就只能待复核', () => {
  const info = nine();
  pass(info, 1, 2, 3, 4, 5, 6, 7, 8, 9);
  expect(buildReport(run(info, { passed: true })).result).toBe('PASS');
  expect(buildReport(run(info, { passed: true })).text).not.toContain('下一步');
  reportMeta(info, { notice: '以往轮次还没核清：体育单关串关与资金对账 20261216-09' });
  const noted = buildReport(run(info, { passed: true }));
  expect(noted.result).toBe('PASS');
  expect(noted.text).toContain('📌 提醒：以往轮次还没核清：体育单关串关与资金对账 20261216-09');
  const edited = buildReport(run(info, { passed: true, version: { commit: 'abc1234', changed: '脚本有改动：scenarios/x.ts' } }));
  expect(edited.result).toBe('待复核');
  expect(edited.text).toContain('不能用来验收');
  expect(buildReport(run(info)).result).toBe('FAIL'); // 步骤都过但测试没过
});

test('软断言、阻塞和笔号归到对应步骤，检查点不符盖过通过', () => {
  const info = fake();
  reportRow(info, { id: 'S1', name: '存款', expected: '两笔', match: '^(?:FAIL )?(?:S1 |CP1 |D\\d)', status: 'PASS', actual: '2 笔' });
  reportRow(info, { id: 'S3', name: '后台核对存款', expected: '一致', status: 'PASS', actual: '后台查到 2 笔' });
  reportRow(info, { id: 'S5', name: '会员互转', expected: '一笔' });
  reportProblem(info, '未确认', 'D2 支付宝/x：超时');
  info.annotations.push({ type: 'S5 BLOCKED', description: '余额不足' });
  const { result, text } = buildReport(run(info, { errors: ['CP3-3 D1 金额', '别的错误'], shots: ['01-FAIL D2 支付宝.png'] }));
  expect(result).toBe('FAIL');
  expect(text).toMatch(/⚠️ S1 存款：未确认[\s\S]*2 笔\s+D2 支付宝\/x：超时\s+说明：自动化没做完/);
  expect(text).toMatch(/❌ S3[\s\S]*CP3-3 D1 金额/);
  expect(text).toMatch(/⛔ S5[\s\S]*余额不足/);
  expect(text).toMatch(/其他问题\n• 别的错误/);
});

test('没有注单可核对时不打勾，复核不写成通过，汇总错误不重复列', () => {
  const info = fake();
  reportMeta(info, { mode: '复核，不提交' });
  reportRow(info, { id: 'S1', name: '登录', expected: 'x', status: 'PASS', actual: '与预期一致' });
  reportRow(info, { id: 'OP 单关', name: '填写注单，不投注', expected: 'x', match: '^S[234] OP 单关', status: 'PASS', actual: '与预期一致' });
  reportRow(info, { id: 'S5', name: '后台查询检查', expected: 'x', status: '未核单', actual: '没有注单可核对' });
  const review = buildReport(run(info, { passed: true }));
  expect(review.result).toBe('仅复核，未提交');
  expect(review.text).toMatch(/➖ S5 后台查询检查：未核单\n　　没有注单可核对/);
  reportMeta(info, { mode: '查单' });
  expect(buildReport(run(info, { passed: true })).result).toBe('未核单');
  reportProblem(info, '未确认', 'S2 OP 单关 没有盘口');
  const failed = buildReport(run(info, { errors: ['2026-12-23 14:42:22 | S2 OP 单关 | BLOCKED | 没有盘口'] }));
  expect(failed.result).toBe('部分完成');
  expect(failed.text).toContain('⚠️ OP 单关');
  expect(failed.text).not.toContain('其他问题');
});

test('只告警不影响结论，预演不算通过，没开始和做到一半超时都写清楚', () => {
  const warned = fake();
  reportRow(warned, { id: 'OP体育', name: '投注', expected: 'x', match: 'OP体育', status: 'PASS', actual: '已核对' });
  reportProblem(warned, '告警', 'S2 OP体育：开关没读到');
  expect(buildReport(run(warned, { passed: true })).result).toBe('PASS');
  const dry = fake();
  reportMeta(dry, { mode: '离线预演' });
  reportRow(dry, { id: 'S1', name: '登录', expected: 'x', status: 'SKIP' });
  expect(buildReport(run(dry, { passed: true })).result).toBe('仅预演，未执行');
  const none = buildReport(run(fake(), { errors: ['缺少环境变量 TESTENV_H5_URL'] }));
  expect(none.result).toBe('BLOCKED');
  expect(none.text).toContain('• 缺少环境变量 TESTENV_H5_URL');
  const cut = nine();
  pass(cut, 1);
  const { text } = buildReport(run(cut, { cut: '脚本超时', steps: [{ title: 'S1 注册', duration: 9000 }, { title: 'S2 姓名', duration: -1 }] }));
  expect(text).toMatch(/S1 第 1 步（9 秒）[\s\S]*⚠️ S2[\s\S]*做到一半就停了（脚本超时）[\s\S]*⏸️ S3/);
});

test('报告写进单独目录，不带密码和自动失败截图', ({}, info) => {
  const dir = info.outputPath('reports');
  mkdirSync(dir, { recursive: true });
  const data = nine(), old = process.env.TESTENV_ACCOUNTS_X_PASSWORD, print = console.log;
  const printed: string[] = [];
  process.env.TESTENV_ACCOUNTS_X_PASSWORD = 'mock-secret-1';
  console.log = (s: string) => void printed.push(s);
  try {
    const png = { contentType: 'image/png', body: Buffer.from('x') };
    const result = { status: 'failed', startTime: new Date(), duration: 1000, annotations: data.annotations, steps: [], errors: [{ message: 'Error: \x1b[31m输入 mock-secret-1 <b>失败\x1b[39m\n更多' }],
      attachments: [{ ...png, name: 'CP5-2 银行卡', body: Buffer.from('旧图') }, { ...png, name: 'CP5-2 银行卡' }, { ...png, name: 'screenshot' }] };
    const spec = (file: string) => ({ location: { file } });
    const reporter = new FinalReporter({ dir });
    type Args = Parameters<FinalReporter['onTestEnd']>;
    reporter.onTestEnd(spec('/x/存取款/other-selftest.spec.ts') as Args[0], result as unknown as Args[1]);
    expect(readdirSync(dir)).toEqual([]);
    reporter.onTestEnd(spec('/x/存取款/scenario.spec.ts') as Args[0], result as unknown as Args[1]);
  } finally {
    console.log = print;
    if (old === undefined) delete process.env.TESTENV_ACCOUNTS_X_PASSWORD; else process.env.TESTENV_ACCOUNTS_X_PASSWORD = old;
  }
  const [one] = readdirSync(dir);
  expect(one).toMatch(/^存取款-\d{8}-\d{6}$/);
  expect(readdirSync(`${dir}/${one}`).sort()).toEqual(['01-CP5-2 银行卡.png', '最终报告-存取款.html', '最终报告.txt']);
  const page = readFileSync(`${dir}/${one}/最终报告-存取款.html`, 'utf8');
  expect(page).toContain('&lt;b&gt;失败');
  expect(page).toContain(`src="data:image/png;base64,${Buffer.from('x').toString('base64')}"`);
  expect(page).not.toContain(Buffer.from('旧图').toString('base64')); // 同名只留最后一张
  for (const text of [printed.join('\n'), readFileSync(`${dir}/${one}/最终报告.txt`, 'utf8'), page.replace(/&lt;/g, '<').replace(/&gt;/g, '>')]) {
    expect(text).toContain('输入 <secret TESTENV_ACCOUNTS_X_PASSWORD> <b>失败');
    expect(text).not.toMatch(/mock-secret-1|\x1b/);
  }
  expect(printed.join('\n')).toContain('[最终报告]');
});
