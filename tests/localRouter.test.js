// 로컬 서버 라우팅/정적 파일 보호 테스트 (DB 불필요, 실제 HTTP 서버 사용).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  resolveApiRoute,
  isBlockedStaticPath,
  resolveStaticFile,
  buildQuery,
} from '../scripts/local/router.js';
import { createApp } from '../scripts/local/server.js';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const API_DIR = path.join(ROOT, 'api');

function rel(p) {
  return p ? path.relative(ROOT, p).split(path.sep).join('/') : null;
}

test('API 라우팅: 정확히 일치하는 파일', () => {
  const r = resolveApiRoute('/api/get-inf', API_DIR);
  assert.equal(rel(r.file), 'api/get-inf.js');
  assert.deepEqual(r.query, {});
});

test('API 라우팅: 폴더의 index.js', () => {
  const r = resolveApiRoute('/api/agents', API_DIR);
  assert.equal(rel(r.file), 'api/agents/index.js');
});

test('API 라우팅: 동적 catch-all 은 나머지 조각을 query.path 로 넘김', () => {
  const r = resolveApiRoute('/api/agent/commands/abc/processing', API_DIR);
  assert.equal(rel(r.file), 'api/agent/[...path].js');
  assert.deepEqual(r.query.path, ['commands', 'abc', 'processing']);

  const p = resolveApiRoute('/api/projects/x/start', API_DIR);
  assert.equal(rel(p.file), 'api/projects/[...path].js');
  assert.deepEqual(p.query.path, ['x', 'start']);
});

test('API 라우팅: 존재하지 않거나 위험한 경로는 null', () => {
  assert.equal(resolveApiRoute('/api/nope', API_DIR), null);
  assert.equal(resolveApiRoute('/api/agent', API_DIR), null, 'catch-all 은 최소 한 조각 필요');
  assert.equal(resolveApiRoute('/api/%2e%2e/package', API_DIR), null);
  assert.equal(resolveApiRoute('/api/commands/a%2Fb/cancel', API_DIR), null, '인코딩된 슬래시 거부');
  assert.equal(resolveApiRoute('/api/x%00y', API_DIR), null, 'NUL 거부');
  assert.equal(resolveApiRoute('/html/inf.html', API_DIR), null);
});

test('정적 파일 보호: 숨김 파일, 서버 코드, 개발 스크립트, 인코딩 우회 차단', () => {
  for (const p of [
    '/.env', '/.env.local', '/.git/config', '/node_modules/pg/package.json',
    '/api/admin.js', '/lib/db.js', '/server/db.js', '/prisma/schema.prisma',
    '/scripts/local/dev-db.mjs', '/tests/auth.test.js', '/docs/DB-MIGRATION.md',
    '/%2e%2e/package.json', '/%2Eenv', '/html/..%2F..%2F.env', '/a\\b',
  ]) {
    assert.equal(isBlockedStaticPath(p), true, `차단되어야 함: ${p}`);
  }
});

test('정적 파일 보호: 사이트 페이지와 자산은 허용', () => {
  for (const p of ['/', '/index.html', '/html/inf.html', '/css/inf.css', '/js/inf.js', '/index.json']) {
    assert.equal(isBlockedStaticPath(p), false, `허용되어야 함: ${p}`);
  }
});

test('정적 파일 해석: 루트 밖 경로와 디렉터리 인덱스', () => {
  assert.equal(resolveStaticFile('/../package.json', ROOT), null);
  assert.equal(rel(resolveStaticFile('/', ROOT)), 'index.html');
  assert.equal(resolveStaticFile('/html/', ROOT), null, 'html/ 에 index.html 이 없으면 null');
});

test('buildQuery: 반복 키는 배열, 단일 키는 문자열', () => {
  const q = buildQuery(new URLSearchParams('a=1&b=2&b=3'));
  assert.deepEqual(q, { a: '1', b: ['2', '3'] });
});

test('HTTP: 정적 페이지 200, 숨김/서버 파일 404, 미등록 API 404, 응답 헤더 확인', async () => {
  const server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const get = (p) =>
    new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: p }, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
      }).on('error', reject);
    });
  try {
    const home = await get('/');
    assert.equal(home.status, 200);
    assert.match(home.headers['content-type'], /text\/html/);

    assert.equal((await get('/.env')).status, 404);
    assert.equal((await get('/api/admin.js')).status, 404);
    assert.equal((await get('/%2e%2e/package.json')).status, 404);
    assert.equal((await get('/api/does-not-exist')).status, 404);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
