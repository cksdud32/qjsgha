// 관리자 API 오류 응답 시험.
// - 500 응답에는 내부 DB 문구가 나가지 않아야 한다.
// - 401·409 처럼 사용자에게 보일 문구는 그대로 나가야 한다.
// 실제 DB 에 접속하지 않는다. pool.query 를 가짜로 바꾼다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.DATABASE_URL ??= 'postgres://test:test@127.0.0.1:1/qjsgha_unit_fake';
process.env.DATABASE_SSL ??= 'disable';

const { pool } = await import('../lib/db.js');
const { updateKaraokeSong } = await import('../api/admin.js');

const SECRET_DB_TEXT = 'SECRET_RELATION_karaoke_number_internal_detail';

function fakeResponse() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (data) => { res.body = data; return res; };
  return res;
}

function installPool(handler) {
  pool.query = async (sql, params) => handler(String(sql), params);
}

const creds = { username: 'tester', password: 'pw' };
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const validBody = {
  ...creds,
  songId: 1,
  song_title: '시험 곡',
  song_type: '오리지널',
  number1: '12345',
};

test('관리자 인증 실패는 401 과 안내 문구를 그대로 돌려준다', async () => {
  installPool(() => { throw new Error('should not be called'); });
  const res = fakeResponse();
  await updateKaraokeSong({ method: 'POST', body: { songId: 1, song_title: 'x', song_type: '오리지널', number1: '1' } }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, '아이디와 비밀번호가 필요합니다.');
});

test('DB 오류 500 응답은 내부 문구를 노출하지 않는다', async () => {
  installPool((sql) => {
    if (/FROM "AdminUsers"/.test(sql)) return { rows: [{ id: 1 }] };
    if (/regexp_replace/.test(sql)) return { rows: [] };
    throw new Error(`${SECRET_DB_TEXT} does not exist`);
  });
  const res = fakeResponse();
  await updateKaraokeSong({ method: 'POST', body: validBody }, res);
  assert.equal(res.statusCode, 500);
  assert.ok(!JSON.stringify(res.body).includes(SECRET_DB_TEXT), '내부 DB 문구가 응답에 있으면 안 됨');
  assert.match(res.body.error, /서버에서 오류가 발생했습니다/);
});

test('같은 곡이 이미 있으면 409 와 사용자용 안내를 돌려준다', async () => {
  installPool((sql) => {
    if (/FROM "AdminUsers"/.test(sql)) return { rows: [{ id: 1 }] };
    if (/regexp_replace/.test(sql)) return { rows: [{ id: 7, song_title: '시험 곡' }] };
    throw new Error('should not reach update');
  });
  const res = fakeResponse();
  await updateKaraokeSong({ method: 'POST', body: validBody }, res);
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /이미 등록된 곡입니다/);
});
