// 단위 테스트(DB 불필요, npm test 포함): lib/cronAuth.js isAuthorizedCron.

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { isAuthorizedCron } from '../lib/cronAuth.js';

const ORIGINAL = process.env.CRON_SECRET;
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = ORIGINAL;
});

function req(authorization) {
  return { headers: authorization === undefined ? {} : { authorization } };
}

test('CRON_SECRET 미설정이면 무조건 거부 (Bearer undefined 우회 차단)', () => {
  delete process.env.CRON_SECRET;
  assert.equal(isAuthorizedCron(req('Bearer undefined')), false);
  assert.equal(isAuthorizedCron(req(undefined)), false);
  assert.equal(isAuthorizedCron(req('Bearer ')), false);
});

test('CRON_SECRET 설정 + 헤더 없음/틀림 → 거부', () => {
  process.env.CRON_SECRET = 's3cr3t-value';
  assert.equal(isAuthorizedCron(req(undefined)), false);
  assert.equal(isAuthorizedCron(req('Bearer wrong')), false);
  assert.equal(isAuthorizedCron(req('s3cr3t-value')), false); // "Bearer " 접두사 누락
  assert.equal(isAuthorizedCron(req('Bearer undefined')), false);
});

test('CRON_SECRET 설정 + 정확히 일치 → 허용', () => {
  process.env.CRON_SECRET = 's3cr3t-value';
  assert.equal(isAuthorizedCron(req('Bearer s3cr3t-value')), true);
});

test('길이가 달라도 예외 없이 false (timingSafeEqual 길이 가드)', () => {
  process.env.CRON_SECRET = 'abc';
  assert.doesNotThrow(() => isAuthorizedCron(req('Bearer abcdef')));
  assert.equal(isAuthorizedCron(req('Bearer abcdef')), false);
});
