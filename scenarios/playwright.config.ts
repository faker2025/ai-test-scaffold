// 场景回归脚本配置。运行：python scripts/test-env.py run npx playwright test --config scenarios/playwright.config.ts [scenarios/<场景名>]
// test-env.py run 会把 test-env.toml 当前环境注入为 TESTENV_* 环境变量，脚本里只读 process.env，不写明文。
import { defineConfig, devices } from '@playwright/test';
import { production } from './_lib/testenv';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  outputDir: '../.playwright-mcp/scenario-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 5 * 60 * 1000,
  // redact-reporter：结束后把结果文本里的密钥值替换为 <secret 变量名>。
  // 需要机器可读结果时设 SCENARIO_JSON=<文件>，不要用命令行 --reporter（会覆盖掉 redact-reporter 和最终报告，失败快照里留下明文密码）
  reporter: [
    ['list'],
    ...(process.env.SCENARIO_JSON ? [['json', { outputFile: process.env.SCENARIO_JSON }] as const] : []),
    ['./_lib/redact-reporter.ts'],
    ['./_lib/final-report.ts'],
  ],
  use: {
    channel: 'chrome',
    // Playwright 默认 en-US，生产首页按浏览器语言显示 Login / Register，脚本认的是中文
    ...(production() ? { locale: 'zh-CN' } : {}),
    screenshot: 'only-on-failure',
    // trace 会记录输入框的明文（含密码），默认关闭；需要时设 SCENARIO_TRACE=1，trace 只留本机、不发给 AI
    trace: process.env.SCENARIO_TRACE === '1' ? 'retain-on-failure' : 'off',
    actionTimeout: 15 * 1000,
  },
  projects: [
    { name: 'pc', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'h5', use: { ...devices['iPhone 15'], browserName: 'chromium', channel: 'chrome' } },
  ],
});
