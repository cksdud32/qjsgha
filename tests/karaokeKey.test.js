// 노래방 중복 판정 키 시험.
// - JS 정규화와 SQL 정규화가 같은 결과를 내는지 DB 에서 직접 비교한다.
// - 같은 곡의 동시 등록은 한 건만 성공하는지 확인한다 (QA 전용 DB, 시험 데이터는 접두사로 정리).
// 실행: node --test tests/karaokeKey.test.js  (로컬 E2E DB 필요: qjsgha_e2e)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PREFIX = '시험키_';
const DB_NAME = 'qjsgha_e2e';

if (!process.env.DATABASE_URL) {
  const pw = fs.readFileSync(path.join(os.homedir(), 'qjsgha-local-data', 'dev-db.password'), 'utf8').trim();
  process.env.DATABASE_URL = `postgres://postgres:${encodeURIComponent(pw)}@127.0.0.1:54330/${DB_NAME}`;
}
// 로컬 PostgreSQL 은 SSL 을 쓰지 않는다.
process.env.DATABASE_SSL ??= 'disable';
process.env.APP_ENV ??= 'local';

const { pool } = await import('../lib/db.js');
const { normalizeKaraokeTitle, KARAOKE_KEY_SQL_CLASS } = await import('../lib/karaokeKey.js');
const { insertKaraokeIfAbsent, KaraokeDuplicateError } = await import('../lib/karaokeInsert.js');

const SAMPLES = [
  'Lent Lily',
  'lent lily',
  '  Lent-Lily!  ',
  '心予報',
  'ハロ、ハワユ',
  '노래 방 (Live)',
  'Hello How are you/ハロ/ハワユ. RAP',
  '  ',
  '',
];

before(async () => {
  await pool.query('DELETE FROM karaoke_number WHERE song_title LIKE $1', [`${PREFIX}%`]);
});

after(async () => {
  await pool.query('DELETE FROM karaoke_number WHERE song_title LIKE $1', [`${PREFIX}%`]);
  await pool.end();
});

test('같은 곡으로 보는 규칙: 대소문자·공백·기호는 무시, 일본어·한글은 유지', () => {
  assert.equal(normalizeKaraokeTitle('Lent Lily'), 'lentlily');
  assert.equal(normalizeKaraokeTitle('  Lent-Lily!  '), 'lentlily');
  assert.equal(normalizeKaraokeTitle('心予報'), '心予報');
  assert.equal(normalizeKaraokeTitle('ハロ、ハワユ'), 'ハロハワユ');
  assert.equal(normalizeKaraokeTitle('노래 방 (Live)'), '노래방live');
  assert.equal(normalizeKaraokeTitle('  '), '');
});

test('서로 다른 일본어 곡은 다른 키를 가진다 (빈 키로 뭉개지지 않음)', () => {
  assert.notEqual(normalizeKaraokeTitle('心予報'), normalizeKaraokeTitle('ハロ、ハワユ'));
  assert.notEqual(normalizeKaraokeTitle('心予報'), '');
});

test('JS 정규화와 SQL 정규화가 모든 시험 문자열에서 같다', async () => {
  for (const sample of SAMPLES) {
    const { rows } = await pool.query(
      `SELECT regexp_replace(lower($1), $2, '', 'g') AS key`,
      [sample, KARAOKE_KEY_SQL_CLASS]
    );
    assert.equal(rows[0].key, normalizeKaraokeTitle(sample), `불일치: ${JSON.stringify(sample)}`);
  }
});

test('같은 곡 10건을 동시에 등록하면 한 건만 들어간다', async () => {
  const variants = ['시험키_Test Song', '시험키_test-song!', '시험키_TEST  SONG', '시험키_Test Song'];
  const jobs = Array.from({ length: 10 }, (_, i) =>
    insertKaraokeIfAbsent({ songTitle: variants[i % variants.length], songType: '한국 커버곡', number1: String(91000 + i) })
      .then(() => 'ok')
      .catch((e) => (e instanceof KaraokeDuplicateError ? 'dup' : `err:${e.message}`))
  );
  const results = await Promise.all(jobs);
  assert.equal(results.filter((r) => r === 'ok').length, 1, JSON.stringify(results));
  assert.equal(results.filter((r) => r === 'dup').length, 9, JSON.stringify(results));
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM karaoke_number WHERE regexp_replace(lower(song_title), $1, '', 'g') = $2`,
    [KARAOKE_KEY_SQL_CLASS, normalizeKaraokeTitle('시험키_Test Song')]
  );
  assert.equal(rows[0].n, 1);
});

test('서로 다른 곡은 동시에 등록되어도 모두 들어간다', async () => {
  const titles = ['시험키_곡A', '시험키_곡B', '시험키_곡C', '시험키_곡D'];
  const results = await Promise.all(
    titles.map((t, i) => insertKaraokeIfAbsent({ songTitle: t, songType: '오리지널', number1: String(92000 + i) }))
  );
  assert.equal(results.length, 4);
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM karaoke_number WHERE song_title LIKE '시험키_곡%'`
  );
  assert.equal(rows[0].n, 4);
});

test('이미 있는 곡은 KaraokeDuplicateError 로 거부되고 기존 행을 바꾸지 않는다', async () => {
  await insertKaraokeIfAbsent({ songTitle: '시험키_유일곡', songType: '오리지널', number1: '93001' });
  await assert.rejects(
    () => insertKaraokeIfAbsent({ songTitle: '시험키_유일곡!', songType: '오리지널', number1: '93002' }),
    (e) => e instanceof KaraokeDuplicateError && e.status === 409
  );
  const { rows } = await pool.query(`SELECT number1 FROM karaoke_number WHERE song_title = '시험키_유일곡'`);
  assert.equal(rows[0].number1, '93001');
});
