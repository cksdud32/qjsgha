// 단위 테스트(DB 불필요, npm test 포함): POST /api/ranking 입력 검증.
// 잘못된 입력은 DB 접근 전에 400 으로 거부되어야 한다.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import rankingHandler from '../api/ranking.js';

function fakeRes() {
  return {
    statusCode: 200,
    payload: undefined,
    status(c) { this.statusCode = c; return this; },
    json(p) { this.payload = p; return this; },
    send(p) { this.payload = p; return this; },
  };
}
async function post(body) {
  const res = fakeRes();
  await rankingHandler({ method: 'POST', query: {}, body }, res);
  return res;
}

test('name 이 문자열이 아니면 400', async () => {
  assert.equal((await post({ name: 123, score: 1, difficulty: 'easy' })).statusCode, 400);
  assert.equal((await post({ name: null, score: 1, difficulty: 'easy' })).statusCode, 400);
  assert.equal((await post({ score: 1, difficulty: 'easy' })).statusCode, 400);
});

test('name 이 비었거나 20자 초과면 400', async () => {
  assert.equal((await post({ name: '   ', score: 1, difficulty: 'easy' })).statusCode, 400);
  assert.equal((await post({ name: 'x'.repeat(21), score: 1, difficulty: 'easy' })).statusCode, 400);
});

test('score 가 정수가 아니거나 음수/과대면 400', async () => {
  for (const score of [-1, 1.5, 'abc', NaN, 999999999, {}, '10; DROP']) {
    assert.equal((await post({ name: 'me', score, difficulty: 'easy' })).statusCode, 400, `score=${JSON.stringify(score)}`);
  }
});

test('body 가 없어도 예외 없이 400', async () => {
  const res = await post(undefined);
  assert.equal(res.statusCode, 400);
});
