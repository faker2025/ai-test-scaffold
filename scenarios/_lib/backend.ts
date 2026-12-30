// Java 转 Go 对比。AI_TEST_BACKEND=java 或 go 时记下失败的接口和步骤结果，由 scripts/compare-backends.py 对比；没设置时什么都不做。
import { mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { env } from './testenv';

const API_FAIL = '接口失败';
export const backend = () => process.env.AI_TEST_BACKEND ?? '';

/** 只看会员端自己的 /api/，不看第三方。接口内容是加密的，只记路径和状态码，业务报错看步骤结果 */
export function watchBackend(page: Page, info: Pick<TestInfo, 'annotations'>): void {
  if (!backend()) return;
  const host = new URL(env('TESTENV_H5_URL')).host;
  const seen = new Set<string>();
  const note = (method: string, raw: string, reason: string) => {
    const url = new URL(raw);
    if (url.host !== host || !url.pathname.startsWith('/api/')) return;
    const line = `${method} ${url.pathname.replace(/\d{4,}/g, '…')} ${reason}`;
    if (seen.has(line)) return;
    seen.add(line);
    info.annotations.push({ type: API_FAIL, description: line });
    console.log(`[接口] ${line}`);
  };
  page.context().on('response', r => { if (r.status() >= 400) note(r.request().method(), r.url(), `返回 ${r.status()}`); });
  page.context().on('requestfailed', r => {
    const reason = r.failure()?.errorText ?? '';
    if (reason !== 'net::ERR_ABORTED') note(r.method(), r.url(), `请求失败 ${reason}`); // 换页时浏览器会取消没完成的请求
  });
}

type Side = {
  title: string; started: string; result: string; mode?: string; account?: string; changed: string;
  rows: { id: string; name: string; status: string; actual: string }[]; others: string[];
};
export function saveSide(dir: string, notes: TestInfo['annotations'], side: Side): void {
  if (!backend()) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, '对比数据.json'), JSON.stringify({
    env: process.env.TESTENV_NAME ?? '', backend: backend(), ...side,
    api: notes.filter(n => n.type === API_FAIL).map(n => n.description),
  }, null, 2));
}
