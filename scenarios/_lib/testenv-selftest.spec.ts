// 自测：生成的虚拟币地址。不访问测试环境。
import { expect, test } from '@playwright/test';
import { fakeTronAddress } from './testenv';

test('TRC20 地址的编码和校验位正确，每次不同', () => {
  // 公开的 USDT-TRC20 合约地址，作为已知答案
  expect(fakeTronAddress(Buffer.from('a614f803b6fd780986a42c78ec9c7f77e6ded13c', 'hex'))).toBe('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');
  const many = Array.from({ length: 200 }, () => fakeTronAddress());
  for (const a of many) expect(a).toMatch(/^T[1-9A-HJ-NP-Za-km-z]{33}$/);
  expect(new Set(many).size).toBe(200);
});
