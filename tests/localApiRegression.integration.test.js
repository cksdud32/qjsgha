// API 회귀 테스트: 정상 요청 외에 잘못된 입력, 미인증, 없는 대상, 잘못된 메서드, DB 쓰기 실패를 확인한다.
// 임시 로컬 테스트 DB(npm run test:full)에서만 실행된다. 기대값은 현재 코드의 실제 동작이다.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const dbUrl = process.env.DATABASE_URL || '';
const isTempLocalDb = /@127\.0\.0\.1:\d+\/qjsgha_test/.test(dbUrl) && !dbUrl.includes('placeholder');
const SKIP = !isTempLocalDb ? 'DATABASE_URL 이 임시 로컬 테스트 DB 가 아님' : false;

const ADMIN = 'rg-admin';
const ADMIN_PW = 'rg-admin-password';
const sha256 = (t) => crypto.createHash('sha256').update(t).digest('hex');
process.env.APP_ENV = 'local';
process.env.AGENT_API_TOKEN = 'rg-agent-token';

let server;
let base;
let pool;

async function call(method, urlPath, { headers = {}, body, raw } = {}) {
  const init = { method, headers: { ...headers } };
  if (raw !== undefined) init.body = raw;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['content-type'] = 'application/json';
  }
  const res = await fetch(base + urlPath, init);
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, text, json };
}

const adminBody = (extra) => ({ username: ADMIN, password: sha256(ADMIN_PW), ...extra });

before(async () => {
  if (SKIP) return;
  const { pool: p } = await import(new URL('../lib/db.js', import.meta.url).href);
  pool = p;
  await pool.query(`INSERT INTO "AdminUsers" (username, password) VALUES ($1, $2)
                    ON CONFLICT (username) DO UPDATE SET password = EXCLUDED.password`, [ADMIN, sha256(ADMIN_PW)]);
  const { createApp } = await import(new URL('../scripts/local/server.js', import.meta.url).href);
  server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (SKIP) return;
  await new Promise((r) => server.close(r));
  await pool.end().catch(() => {});
});

// ── 퀴즈 ──────────────────────────────────────────────────
test('퀴즈 GET: 난이도 누락 400, 없는 난이도 404', { skip: SKIP }, async () => {
  assert.equal((await call('GET', '/api/quiz')).status, 400);
  assert.equal((await call('GET', '/api/quiz?difficulty=no-such-level')).status, 404);
});

test('퀴즈 건의 POST: 잘못된 난이도는 400, 정상 건의는 대기 상태로 저장', { skip: SKIP }, async () => {
  const bad = await call('POST', '/api/quiz', { body: { name: 'rg', question_text: 'q', answer: 'a', difficulty: 'zzz' } });
  assert.equal(bad.status, 400);
  const ok = await call('POST', '/api/quiz', { body: { name: 'rg-건의', question_text: 'rg-질문', answer: 'rg-답', difficulty: 'medium' } });
  assert.equal(ok.status, 200, ok.text);
  const { rows } = await pool.query(`SELECT status FROM "SuggestedQuestions" WHERE question_text = 'rg-질문'`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'pending');
});

// ── 랭킹 ──────────────────────────────────────────────────
test('랭킹 POST: 닉네임·점수·난이도 검증 (400)', { skip: SKIP }, async () => {
  const cases = [
    { name: '', score: 1, difficulty: 'easy' },
    { name: 'x'.repeat(50), score: 1, difficulty: 'easy' },
    { name: 'rg', score: -1, difficulty: 'easy' },
    { name: 'rg', score: 1.5, difficulty: 'easy' },
    { name: 'rg', score: 1, difficulty: 'no-such' },
  ];
  for (const c of cases) {
    const r = await call('POST', '/api/ranking', { body: c });
    assert.equal(r.status, 400, JSON.stringify(c) + ' → ' + r.text);
  }
});

test('랭킹 GET: 닉네임은 가려져 나온다 (원문 노출 없음)', { skip: SKIP }, async () => {
  const saved = await call('POST', '/api/ranking', { body: { name: 'rg-랭커', score: 9, difficulty: 'hard' } });
  assert.equal(saved.status, 200, saved.text);
  const got = await call('GET', '/api/ranking?type=current&diff=hard');
  assert.equal(got.status, 200);
  assert.ok(got.json.some((r) => r.score === 9), '저장한 점수가 목록에 있어야 함');
  assert.ok(!got.text.includes('rg-랭커'), '원문 닉네임이 응답에 있으면 안 됨');
});

// ── 티켓 연습 ──────────────────────────────────────────────
test('티켓 기록 갱신: 잘못된 id 400, 없는 id 404, 2초 미만 기록 400, 음수 400', { skip: SKIP }, async () => {
  assert.equal((await call('POST', '/api/ticketing', { body: { action: 'update', id: 'abc', stopwatch: 5000 } })).status, 400);
  assert.equal((await call('POST', '/api/ticketing', { body: { action: 'update', id: 999999999, stopwatch: 5000 } })).status, 404);
  const created = await call('POST', '/api/ticketing', { body: { action: 'create', name: 'rg-티켓', stopwatch: 0 } });
  assert.equal(created.status, 200, created.text);
  const id = created.json.id;
  assert.equal((await call('POST', '/api/ticketing', { body: { action: 'update', id, stopwatch: 1500 } })).status, 400);
  assert.equal((await call('POST', '/api/ticketing', { body: { action: 'update', id, stopwatch: -5 } })).status, 400);
});

test('티켓 기록 갱신: 더 짧은 기록만 유지되고, 같은 이름 재시작은 기존 기록을 잇는다', { skip: SKIP }, async () => {
  const created = await call('POST', '/api/ticketing', { body: { action: 'create', name: 'rg-유지', stopwatch: 0 } });
  const id = created.json.id;
  const first = await call('POST', '/api/ticketing', { body: { action: 'update', id, stopwatch: 5000 } });
  assert.equal(first.status, 200, first.text);
  const slower = await call('POST', '/api/ticketing', { body: { action: 'update', id, stopwatch: 9000 } });
  assert.equal(slower.json.kept, 'old', '느린 기록은 유지되지 않아야 함(이전 기록 유지)');
  const again = await call('POST', '/api/ticketing', { body: { action: 'create', name: 'rg-유지', stopwatch: 0 } });
  assert.equal(again.json.id, id, '같은 이름은 기존 기록 id 를 돌려줘야 함(중복 생성 없음)');
});

// ── 관리자 · 공연 ─────────────────────────────────────────
test('공연 관리 API: 잘못된 action 400, 미인증 401', { skip: SKIP }, async () => {
  const bad = await call('POST', '/api/inf-admin', { body: adminBody({ action: 'no-such-action' }) });
  assert.equal(bad.status, 400, bad.text);
  const unauth = await call('POST', '/api/inf-admin', { body: { action: 'get-all', username: ADMIN, password: 'x' } });
  assert.equal(unauth.status, 401);
});

test('공연 등록: 잘못된 날짜 형식은 DB 오류 응답이며 스택·SQL 내부 정보를 노출하지 않음', { skip: SKIP }, async () => {
  const r = await call('POST', '/api/inf-admin', { body: adminBody({ action: 'add-concert', name: 'rg-날짜', event_date: 'not-a-date' }) });
  assert.ok(r.status >= 400, `잘못된 날짜가 성공으로 처리됨: ${r.text}`);
  assert.doesNotMatch(r.text, /\n\s+at /, '스택 트레이스 노출');
  const { rows } = await pool.query(`SELECT count(*)::int n FROM concert WHERE name = 'rg-날짜'`);
  assert.equal(rows[0].n, 0, '실패한 등록이 DB 에 남으면 안 됨');
});

test('공연 등록 → 수정 → 삭제: DB 값과 응답이 일치하고, 없는 id 삭제는 DB 를 바꾸지 않는다', { skip: SKIP }, async () => {
  const add = await call('POST', '/api/inf-admin', { body: adminBody({ action: 'add-concert', name: 'rg-공연', event_date: '2099-06-06' }) });
  assert.equal(add.status, 200, add.text);
  const { rows } = await pool.query(`SELECT id, name FROM concert WHERE name = 'rg-공연'`);
  assert.equal(rows.length, 1);
  const upd = await call('POST', '/api/inf-admin', { body: adminBody({ action: 'update-concert', id: rows[0].id, name: 'rg-공연2' }) });
  assert.equal(upd.status, 200, upd.text);
  const after = await pool.query('SELECT name FROM concert WHERE id = $1', [rows[0].id]);
  assert.equal(after.rows[0].name, 'rg-공연2');
  const countBefore = (await pool.query('SELECT count(*)::int n FROM concert')).rows[0].n;
  await call('POST', '/api/inf-admin', { body: adminBody({ action: 'delete-concert', id: 999999999 }) });
  const countAfter = (await pool.query('SELECT count(*)::int n FROM concert')).rows[0].n;
  assert.equal(countAfter, countBefore, '없는 id 삭제가 다른 행을 지우면 안 됨');
  await call('POST', '/api/inf-admin', { body: adminBody({ action: 'delete-concert', id: rows[0].id }) });
});

// ── 서버 제어 · 공통 오류 형식 ──────────────────────────────
test('서버 제어 API: 존재하지 않는 명령 처리는 JSON 오류이고 스택을 노출하지 않는다', { skip: SKIP }, async () => {
  const r = await call('POST', '/api/agent/commands/no-such-command/processing', {
    headers: { authorization: 'Bearer rg-agent-token', 'x-agent-id': 'no-such-agent' },
  });
  assert.ok(r.status >= 400, r.text);
  assert.doesNotMatch(r.text, /\n\s+at /);
});

test('GET 전용 공연 API 에 POST 는 405', { skip: SKIP }, async () => {
  assert.equal((await call('POST', '/api/get-inf', { body: {} })).status, 405);
});

test('랭킹 동시 저장: 같은 닉네임의 동시 요청이 중복 행을 만들지 않고 최고 점수만 남는다', { skip: SKIP }, async () => {
  const name = 'rg-동시';
  await pool.query(`DELETE FROM quiz_ranking WHERE name = $1`, [name]);
  const scores = [3, 7, 5, 2, 7, 6];
  const replies = await Promise.all(scores.map((score) =>
    call('POST', '/api/ranking', { body: { name, score, difficulty: 'easy' } })));
  for (const r of replies) assert.equal(r.status, 200, r.text);
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n, max(score) AS best FROM quiz_ranking r JOIN difficulty d ON r.difficulty_id = d.id
     WHERE r.name = $1 AND d.db_value = 'easy' AND r.created_at >= DATE_TRUNC('month', CURRENT_DATE)`, [name]);
  assert.equal(rows[0].n, 1, `같은 닉네임 행이 ${rows[0].n}개 생김(중복)`);
  assert.equal(Number(rows[0].best), 7);
});
