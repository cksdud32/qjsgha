// 로컬 API 통합 테스트 (실제 HTTP 서버 + 실제 DB).
//
// - DATABASE_URL 이 로컬 임시 DB(npm run test:full)일 때만 실행한다. 아니면 건너뛴다.
// - 외부 네트워크 호출은 하지 않는다. Discord 서명은 테스트에서 만든 키쌍으로 검증한다.
// - 테스트가 넣은 행은 고유한 접두사(it-)로 구분한다.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import nacl from 'tweetnacl';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const pg = require('pg');

const dbUrl = process.env.DATABASE_URL || '';
const isTempLocalDb = /@127\.0\.0\.1:\d+\/qjsgha_test/.test(dbUrl) && !dbUrl.includes('placeholder');
const SKIP = !isTempLocalDb ? 'DATABASE_URL 이 임시 로컬 테스트 DB 가 아님 (npm run test:full 에서만 실행)' : false;

const ADMIN_USER = 'it-admin';
const ADMIN_PASSWORD = 'it-admin-password';
const sha256 = (t) => crypto.createHash('sha256').update(t).digest('hex');

// 테스트 전용 설정 (운영 값 아님)
const CRON_SECRET = 'it-cron-secret';
const AGENT_TOKEN = 'it-agent-token';
const keyPair = nacl.sign.keyPair();
process.env.DISCORD_PUBLIC_KEY = Buffer.from(keyPair.publicKey).toString('hex');
process.env.CRON_SECRET = CRON_SECRET;
process.env.AGENT_API_TOKEN = AGENT_TOKEN;
process.env.APP_ENV = 'local';
// 크론 알림 대상 설정(없으면 설정 오류로 500). 이 파일은 Discord 를 호출하지 않는다:
// 네트워크 가드가 외부 호출을 막아 대상 서버 조회가 실패해도 응답은 200 이어야 한다.
process.env.TARGET_USER_ID = 'it-target-user';

let server;
let base;
let pool;

async function startServer() {
  const { createApp } = await import(new URL('../scripts/local/server.js', import.meta.url).href);
  const { pool: p } = await import(new URL('../lib/db.js', import.meta.url).href);
  pool = p;
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}

async function seed() {
  await pool.query(`INSERT INTO "AdminUsers" (username, password) VALUES ($1, $2)
                    ON CONFLICT (username) DO UPDATE SET password = EXCLUDED.password`,
  [ADMIN_USER, sha256(ADMIN_PASSWORD)]);
  await pool.query(`INSERT INTO concert (name, event_date, date_label, status)
                    VALUES ('it-concert', '2099-03-01', 'it-날짜', '예매 예정')`);
  await pool.query(`INSERT INTO karaoke_number (song_title, song_type, number1, link_url, link_label)
                    VALUES ('it-곡', '오리지널', 'IT-1', 'https://example.com/it', 'it-링크')`);
  await pool.query(`INSERT INTO questions (question_text, answer, difficulty_id)
                    VALUES ('it-문제', 'it-답', 1)`);
}

async function call(method, urlPath, { headers = {}, body, raw } = {}) {
  const init = { method, headers: { ...headers } };
  if (raw !== undefined) {
    init.body = raw;
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['content-type'] = 'application/json';
  }
  const res = await fetch(base + urlPath, init);
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, text, json, headers: res.headers };
}

const adminHashHeaders = { 'x-admin-username': ADMIN_USER, 'x-admin-password-hash': sha256(ADMIN_PASSWORD) };
const adminBasic = { authorization: 'Basic ' + Buffer.from(`${ADMIN_USER}:${ADMIN_PASSWORD}`).toString('base64') };

before(async () => {
  if (SKIP) return;
  await startServer();
  await seed();
});

after(async () => {
  if (SKIP) return;
  await new Promise((r) => server.close(r));
  await pool.end().catch(() => {});
});

// ── 정적 파일 ─────────────────────────────────────────────
test('정적 페이지가 200 으로 제공된다', { skip: SKIP }, async () => {
  for (const p of ['/', '/html/inf.html', '/html/ins.html', '/html/lyrics.json']) {
    const r = await call('GET', p);
    assert.equal(r.status, 200, p);
  }
});

test('숨김 파일과 서버 코드는 404 (정적 보호)', { skip: SKIP }, async () => {
  assert.equal((await call('GET', '/.env')).status, 404);
  assert.equal((await call('GET', '/lib/db.js')).status, 404);
  assert.equal((await call('GET', '/package.json')).status, 404);
});

// ── 공연 · 노래방 · 가사 ────────────────────────────────────
test('공연 정보 API 가 콘서트/굿즈/공지/설정/대기 구조로 응답한다', { skip: SKIP }, async () => {
  const r = await call('GET', '/api/get-inf');
  assert.equal(r.status, 200, r.text);
  for (const key of ['concerts', 'goods', 'notices', 'config', 'waiting_groups']) {
    assert.ok(key in r.json, `응답에 ${key} 없음`);
  }
  const it = r.json.concerts.find((c) => c.name === 'it-concert');
  assert.ok(it, '삽입한 콘서트가 보여야 함');
  assert.equal(it.event_date, '2099-03-01T00:00:00.000Z', 'DATE 는 TZ=UTC 기준 날짜 그대로여야 함');
});

test('노래방 목록 API 가 링크 컬럼을 포함해 응답한다', { skip: SKIP }, async () => {
  const r = await call('GET', '/api/get-inf?section=karaoke');
  assert.equal(r.status, 200, r.text);
  const song = r.json.find((s) => s.song_title === 'it-곡');
  assert.ok(song, '삽입한 곡이 보여야 함');
  assert.equal(song.link_url, 'https://example.com/it');
});

// ── 퀴즈 · 랭킹 · 티켓 ─────────────────────────────────────
test('퀴즈: 난이도 필수, 문제 조회, 건의 저장과 잘못된 난이도 거부', { skip: SKIP }, async () => {
  assert.equal((await call('GET', '/api/quiz')).status, 400);
  const list = await call('GET', '/api/quiz?difficulty=easy');
  assert.equal(list.status, 200, list.text);
  assert.ok(list.json.some((q) => q.question_text === 'it-문제'));

  const ok = await call('POST', '/api/quiz', { body: { name: 'it-건의', question_text: 'it-q', answer: 'it-a', difficulty: 'easy' } });
  assert.equal(ok.status, 200, ok.text);
  const bad = await call('POST', '/api/quiz', { body: { name: 'it-건의', question_text: 'q', answer: 'a', difficulty: 'nope' } });
  assert.equal(bad.status, 400);
});

test('랭킹: 점수 저장 후 조회', { skip: SKIP }, async () => {
  const saved = await call('POST', '/api/ranking', { body: { name: 'it-랭커', score: 77, difficulty: 'easy' } });
  assert.equal(saved.status, 200, saved.text);
  const got = await call('GET', '/api/ranking?type=all&diff=easy');
  assert.equal(got.status, 200, got.text);
  assert.ok(Array.isArray(got.json));
});

test('티켓 연습: 기록 저장, 목록, 리더보드', { skip: SKIP }, async () => {
  const created = await call('POST', '/api/ticketing', { body: { name: 'it-티켓', stopwatch: 4321 } });
  assert.equal(created.status, 200, created.text);
  const records = await call('GET', '/api/ticketing?type=records');
  assert.equal(records.status, 200, records.text);
  assert.ok(records.json.records.some((r) => r.name === 'it-티켓'));
  const board = await call('GET', '/api/ticketing?type=leaderboard');
  assert.equal(board.status, 200, board.text);
});

// ── 관리자 인증 ────────────────────────────────────────────
test('레거시 관리자 API: 올바른 해시 헤더는 통과, 틀리거나 없으면 401', { skip: SKIP }, async () => {
  const ok = await call('GET', '/api/admin?action=get-suggestions', { headers: adminHashHeaders });
  assert.equal(ok.status, 200, ok.text);
  const wrong = await call('GET', '/api/admin?action=get-suggestions', {
    headers: { 'x-admin-username': ADMIN_USER, 'x-admin-password-hash': '00' },
  });
  assert.equal(wrong.status, 401);
  assert.equal((await call('GET', '/api/admin?action=get-suggestions')).status, 401);
});

test('공연 관리 API(inf-admin): 올바른 인증으로 조회, 틀리면 401', { skip: SKIP }, async () => {
  const ok = await call('POST', '/api/inf-admin', {
    body: { action: 'get-all', username: ADMIN_USER, password: sha256(ADMIN_PASSWORD) },
  });
  assert.equal(ok.status, 200, ok.text);
  const wrong = await call('POST', '/api/inf-admin', {
    body: { action: 'get-all', username: ADMIN_USER, password: '00' },
  });
  assert.equal(wrong.status, 401, wrong.text);
});

// ── 서버 제어 API (Mock Agent 흐름, 실제 홈서버 호출 없음) ─────────
test('서버 제어: 관리자 Basic 인증으로 Agent 생성 → 목록 → 하트비트 → 명령 폴링', { skip: SKIP }, async () => {
  const created = await call('POST', '/api/agents', { headers: adminBasic, body: { name: 'it-agent' } });
  assert.equal(created.status, 201, created.text);
  const agentId = created.json.data.id;

  const list = await call('GET', '/api/agents', { headers: adminBasic });
  assert.equal(list.status, 200, list.text);
  assert.ok(list.json.data.some((a) => a.id === agentId));

  const agentHeaders = { authorization: `Bearer ${AGENT_TOKEN}`, 'x-agent-id': agentId };
  const hb = await call('POST', '/api/agent/heartbeat', { headers: agentHeaders });
  assert.equal(hb.status, 200, hb.text);
  assert.equal(hb.json.data.agentId, agentId);

  const poll = await call('GET', '/api/agent/commands', { headers: agentHeaders });
  assert.equal(poll.status, 200, poll.text);
  assert.deepEqual(poll.json.data, []);
});

test('서버 제어: 관리자 인증 없이는 Agent 생성 불가, 잘못된 Agent 토큰은 401', { skip: SKIP }, async () => {
  assert.equal((await call('POST', '/api/agents', { body: { name: 'x' } })).status, 401);
  const bad = await call('POST', '/api/agent/heartbeat', { headers: { authorization: 'Bearer nope', 'x-agent-id': 'x' } });
  assert.equal(bad.status, 401);
});

// ── Discord (서명 검증만, 실제 발송 없음) ────────────────────────────
test('Discord 인터랙션: 잘못된 서명 401, 올바른 서명의 PING 은 PONG', { skip: SKIP }, async () => {
  const body = JSON.stringify({ type: 1 });
  const bad = await call('POST', '/api/discord-interactions', {
    headers: { 'x-signature-ed25519': '00'.repeat(64), 'x-signature-timestamp': '1700000000' },
    raw: body,
  });
  assert.equal(bad.status, 401);

  const ts = '1700000001';
  const sig = nacl.sign.detached(Buffer.from(ts + body, 'utf8'), keyPair.secretKey);
  const good = await call('POST', '/api/discord-interactions', {
    headers: { 'x-signature-ed25519': Buffer.from(sig).toString('hex'), 'x-signature-timestamp': ts },
    raw: body,
  });
  assert.equal(good.status, 200, good.text);
  assert.deepEqual(good.json, { type: 1 });
});

// ── 크론 ──────────────────────────────────────────────────
test('크론 알림: 시크릿 없으면 401, 올바른 시크릿이면 실행 (외부 발송 없이 200)', { skip: SKIP }, async () => {
  assert.equal((await call('GET', '/api/discord-notify?type=karaoke')).status, 401);
  const ok = await call('GET', '/api/discord-notify?type=karaoke', { headers: { authorization: `Bearer ${CRON_SECRET}` } });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.success, true, ok.text);
});

// ── 라우팅 ────────────────────────────────────────────────
test('알 수 없는 API 경로는 404', { skip: SKIP }, async () => {
  assert.equal((await call('GET', '/api/no-such-endpoint')).status, 404);
});
