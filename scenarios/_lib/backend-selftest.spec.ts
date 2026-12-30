// Java 转 Go 对比的离线自检：接口失败记录、报告环境名、对比数据。不访问测试环境。
import { expect } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { saveSide, watchBackend } from './backend';
import { test } from './browser';
import { envLabel } from './final-report';

const old = { AI_TEST_BACKEND: process.env.AI_TEST_BACKEND, TESTENV_H5_URL: process.env.TESTENV_H5_URL };
test.afterEach(() => {
  for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});
const empty = { title: '存取款', started: '', result: 'PASS', changed: '', rows: [], others: [] };

test('只记会员端自己的失败接口，同一条只记一次', async ({ page }) => {
  process.env.AI_TEST_BACKEND = 'go';
  process.env.TESTENV_H5_URL = 'http://go.test/';
  const info = { annotations: [] as { type: string; description?: string }[] };
  watchBackend(page, info);
  await page.route('**/*', r => {
    const url = r.request().url();
    return url.includes('/down') ? r.abort('failed')
      : r.fulfill({ status: /missing|other/.test(url) ? 404 : 200, body: 'ok', headers: { 'access-control-allow-origin': '*' } });
  });
  await page.goto('http://go.test/');
  for (const url of ['/api/ok', '/api/missing/12345678?token=x', '/api/missing/12345678', '/missing.png', 'http://other.test/api/other', '/api/down']) {
    await page.evaluate(u => fetch(u).then(() => {}, () => {}), url);
  }
  const lines = () => info.annotations.map(a => a.description);
  await expect.poll(lines).toEqual(['GET /api/missing/… 返回 404', 'GET /api/down 请求失败 net::ERR_FAILED']);

  const dir = path.join(mkdtempSync(path.join(tmpdir(), 'backend-')), 'one');
  saveSide(dir, info.annotations, empty);
  expect(JSON.parse(readFileSync(path.join(dir, '对比数据.json'), 'utf8'))).toMatchObject({ backend: 'go', api: lines() });
  expect([envLabel('test'), envLabel('uat')]).toEqual(['SIT-Go', 'UAT-Go']);
});

test('没设置时不监听、不写文件，环境名不变', async ({ page }) => {
  delete process.env.AI_TEST_BACKEND;
  delete process.env.TESTENV_H5_URL;
  watchBackend(page, { annotations: [] });
  const dir = path.join(mkdtempSync(path.join(tmpdir(), 'backend-')), 'one');
  saveSide(dir, [], empty);
  expect(existsSync(dir)).toBe(false);
  expect(envLabel('test')).toBe('SIT');
});
