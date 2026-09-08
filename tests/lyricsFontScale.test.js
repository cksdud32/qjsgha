// 단위 테스트(DB 불필요, npm test 포함): js/lyricsFontScale.js 순수 로직.
// 브라우저 전역 스크립트라서 fake window 로 로드해 검증한다.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const src = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '../js/lyricsFontScale.js'),
  'utf8',
);
const win = {};
new Function('window', src)(win);
const LFS = win.LyricsFontScale;

test('상수: 80~200%, 10%p 간격, 기본 100%', () => {
  assert.deepEqual(
    { MIN: LFS.MIN, MAX: LFS.MAX, STEP: LFS.STEP, DEFAULT: LFS.DEFAULT },
    { MIN: 80, MAX: 200, STEP: 10, DEFAULT: 100 },
  );
});

test('clamp: 범위를 벗어나면 최소/최대로', () => {
  assert.equal(LFS.clamp(50), 80);
  assert.equal(LFS.clamp(250), 200);
  assert.equal(LFS.clamp(120), 120);
  assert.equal(LFS.clamp(80), 80);
  assert.equal(LFS.clamp(200), 200);
});

test('parseStored: 유효한 저장값은 그대로', () => {
  for (const v of ['80', '100', '130', '170', '200', 120]) {
    assert.equal(LFS.parseStored(v), Number(v));
  }
});

test('parseStored: 없음/이상값/범위밖/스텝불일치는 기본값(100)', () => {
  for (const v of [null, undefined, '', 'abc', '0', '90.5', '95', '210', '75', '100px', NaN, {}, '1e2 ']) {
    assert.equal(LFS.parseStored(v), 100, `입력=${JSON.stringify(v)}`);
  }
});

test('parseShowControl: "enabled" 만 true', () => {
  assert.equal(LFS.parseShowControl('enabled'), true);
  for (const v of ['disabled', '', null, undefined, 'true', '1', 'Enabled']) {
    assert.equal(LFS.parseShowControl(v), false, `입력=${JSON.stringify(v)}`);
  }
});
