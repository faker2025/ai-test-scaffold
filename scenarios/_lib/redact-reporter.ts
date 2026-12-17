// 运行结束后，把输出目录里文本文件（如 error-context.md）中出现的密钥值替换成 <secret 变量名>。
// Playwright 的失败上下文会记录页面快照，密码框的值会以明文出现；AI 分析失败时会读这些文件。
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { FullConfig, Reporter, Suite } from '@playwright/test/reporter';

const SECRET_VAR = /PASSWORD|PASSWD|PWD|SECRET|TOKEN|API_?KEY|COOKIE/i;
const TEXT_FILE = /\.(md|txt|json|log|html)$/i;

function walk(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (TEXT_FILE.test(name)) out.push(p);
  }
}

export default class RedactReporter implements Reporter {
  private dirs = new Set<string>();

  onBegin(config: FullConfig, _suite: Suite): void {
    for (const project of config.projects) this.dirs.add(project.outputDir);
  }

  async onEnd(): Promise<void> {
    const secrets = Object.entries(process.env)
      .filter(([k, v]) => k.startsWith('TESTENV_') && SECRET_VAR.test(k) && v && v.length >= 4)
      .sort((a, b) => b[1]!.length - a[1]!.length);
    if (secrets.length === 0) return;
    let count = 0;
    const files: string[] = [];
    for (const d of this.dirs) walk(d, files);
    for (const f of files) {
      let text = fs.readFileSync(f, 'utf-8');
      let changed = false;
      for (const [name, value] of secrets) {
        if (text.includes(value!)) {
          text = text.split(value!).join(`<secret ${name}>`);
          changed = true;
        }
      }
      if (changed) {
        fs.writeFileSync(f, text, 'utf-8');
        count++;
      }
    }
    if (count > 0) console.log(`[redact] 已在 ${count} 个结果文件中把密钥值替换为 <secret 变量名>`);
  }
}
