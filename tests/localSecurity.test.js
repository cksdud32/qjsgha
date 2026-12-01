// 로컬 서버 보안 회귀 테스트 (DB 불필요).
//  - 심볼릭 링크·정션을 이용한 루트 밖 정적 파일 접근
//  - 요청 본문 크기 상한
//  - 미인증 관리자 API 거부
//  - 경로 인코딩 우회

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { resolveStaticFile, isBlockedStaticPath } from '../scripts/local/router.js';
import { createApp, MAX_BODY_BYTES } from '../scripts/local/server.js';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');

function makeSandbox() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'qj-sec-'));
  const root = path.join(base, 'root');
  const outside = path.join(base, 'outside');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'OUTSIDE-SECRET');
  fs.writeFileSync(path.join(root, 'ok.txt'), 'inside');
  return { base, root, outside };
}

test('정적 파일: 루트 안의 일반 파일은 제공된다', () => {
  const { base, root } = makeSandbox();
  try {
    assert.equal(resolveStaticFile('/ok.txt', root), path.join(root, 'ok.txt'));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('정적 파일: 루트 밖을 가리키는 디렉터리 정션을 통한 접근은 거부된다', (t) => {
  const { base, root, outside } = makeSandbox();
  try {
    try {
      // 디렉터리 정션은 관리자 권한 없이 만들 수 있다(Windows). 실패하면 건너뛴다.
      fs.symlinkSync(outside, path.join(root, 'linked'), 'junction');
    } catch (error) {
      t.skip(`정션 생성 불가: ${error.code}`);
      return;
    }
    assert.equal(resolveStaticFile('/linked/secret.txt', root), null);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('정적 파일: 루트 밖을 가리키는 파일 심볼릭 링크는 거부된다', (t) => {
  const { base, root, outside } = makeSandbox();
  try {
    try {
      fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'), 'file');
    } catch (error) {
      t.skip(`파일 심볼릭 링크 생성 불가(권한 필요): ${error.code}`);
      return;
    }
    assert.equal(resolveStaticFile('/link.txt', root), null);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('정적 파일: 인코딩된 경로 우회(%2e%2e, 역슬래시)는 차단된다', () => {
  for (const p of ['/%2e%2e/package.json', '/..%5c..%5cpackage.json', '/html/%2e%2e/%2e%2e/.env']) {
    assert.equal(isBlockedStaticPath(p), true, p);
    assert.equal(resolveStaticFile(p, ROOT), null, p);
  }
});

test('정적 파일: 이중 인코딩(%252e)은 한 번만 디코딩되므로 우회가 아니다 (존재하지 않는 이름으로 해석되어 null)', () => {
  // 서버는 URL 을 한 번만 디코딩한다. %252e%252e 는 문자 그대로 "%2e%2e" 라는 이름이 된다.
  assert.equal(resolveStaticFile('/%252e%252e/package.json', ROOT), null);
});

test('요청 본문: 상한(4.5MB)을 넘으면 413, 작은 본문은 통과', async () => {
  const server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const post = (body) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port, path: '/api/quiz', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } },
        (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, text: d })); }
      );
      req.on('error', reject);
      req.end(body);
    });
  try {
    assert.ok(MAX_BODY_BYTES >= 4 * 1024 * 1024 && MAX_BODY_BYTES <= 5 * 1024 * 1024);
    const big = JSON.stringify({ pad: 'a'.repeat(Number(MAX_BODY_BYTES) + 1024) });
    const r1 = await post(big);
    assert.equal(r1.status, 413, r1.text);
    const r2 = await post(JSON.stringify({ ok: 1 }));
    assert.notEqual(r2.status, 413);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
