// 디스코드 기각 버튼이 기각 이력(karaoke_rejected)을 남기는지 확인한다.
// 실제 Discord·DB 를 호출하지 않는다. 서명은 테스트에서 만든 키로 직접 서명하고, pool.query 는 가짜로 바꾼다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import nacl from 'tweetnacl';

const keys = nacl.sign.keyPair();
process.env.DISCORD_PUBLIC_KEY = Buffer.from(keys.publicKey).toString('hex');
process.env.ADMIN_USER_ID = '111111';
// lib/db.js 가 연결 문자열을 요구한다. 실제로 연결하지 않는다(pool.query 를 가짜로 바꾼다).
process.env.DATABASE_URL ??= 'postgres://test:test@127.0.0.1:1/qjsgha_unit_fake';

const { pool } = await import('../lib/db.js');
const { default: handler } = await import('../api/discord-interactions.js');

function signedRequest(body) {
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const sig = nacl.sign.detached(Buffer.from(timestamp + raw, 'utf8'), keys.secretKey);
  const req = Readable.from([Buffer.from(raw, 'utf8')]);
  req.method = 'POST';
  req.headers = {
    'x-signature-ed25519': Buffer.from(sig).toString('hex'),
    'x-signature-timestamp': timestamp,
  };
  return req;
}

function fakeResponse() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (data) => { res.body = data; return res; };
  res.send = (data) => { res.body = data; return res; };
  return res;
}

function installFakePool({ failInsert = false } = {}) {
  const calls = [];
  pool.query = async (sql, params) => {
    calls.push({ sql: String(sql), params });
    if (/SELECT id, track_title/.test(sql)) {
      return { rows: [{ id: 5, track_title: '시험 기각곡', tj_number: '90201', nat_type: 1, is_cover: true }] };
    }
    if (/INSERT INTO karaoke_rejected/.test(sql) && failInsert) {
      throw new Error('simulated: relation karaoke_rejected does not exist');
    }
    return { rows: [], rowCount: 1 };
  };
  return calls;
}

const rejectInteraction = {
  type: 3,
  data: { custom_id: 'rej:5' },
  member: { user: { id: '111111' } },
};

test('기각 버튼은 이력을 INSERT 한 뒤 pending 을 DELETE 한다', async () => {
  const calls = installFakePool();
  const res = fakeResponse();
  await handler(signedRequest(rejectInteraction), res);

  const insertIdx = calls.findIndex((c) => /INSERT INTO karaoke_rejected/.test(c.sql));
  const deleteIdx = calls.findIndex((c) => /DELETE FROM pending_karaoke/.test(c.sql));
  assert.ok(insertIdx >= 0, '이력 INSERT 가 있어야 함');
  assert.ok(deleteIdx > insertIdx, 'DELETE 는 이력 INSERT 뒤에 와야 함');
  assert.deepEqual(calls[insertIdx].params, ['시험 기각곡', '90201']);
  assert.match(String(res.body?.data?.content ?? ''), /기각/);
});

test('이력 저장이 실패하면 pending 을 지우지 않는다 (다음 실행에서 재처리 가능)', async () => {
  const calls = installFakePool({ failInsert: true });
  const res = fakeResponse();
  await handler(signedRequest(rejectInteraction), res);

  const deleted = calls.some((c) => /DELETE FROM pending_karaoke/.test(c.sql));
  assert.equal(deleted, false, '이력 저장 실패 시 pending 을 지우면 안 됨');
});

test('256KB 를 넘는 본문은 서명 확인 전에 413 으로 거부하고 DB 를 건드리지 않는다', async () => {
  const calls = installFakePool();
  const big = Buffer.alloc(300 * 1024, 0x61); // 300KB
  const req = Readable.from([big]);
  req.method = 'POST';
  req.headers = { 'x-signature-ed25519': '00', 'x-signature-timestamp': '1' };
  const res = fakeResponse();
  await handler(req, res);

  assert.equal(res.statusCode, 413);
  assert.equal(calls.length, 0, '큰 요청은 DB 호출 없이 끝나야 함');
});
