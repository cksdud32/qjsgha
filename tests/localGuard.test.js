// 로컬 실행 안전장치 테스트 (DB 불필요).
//  - 로컬 DB 주소 검증(localGuard)
//  - APP_ENV=local 에서 lib/db.js 가 운영 별칭을 무시하는지
//  - 로컬 .env 에 운영 DB 주소가 없는지 (값은 출력하지 않음)
//  - 외부 fetch 차단

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertLocalDatabaseUrl,
  hostOf,
  isLocalAppEnv,
  remoteAliasNamesPresent,
} from '../lib/localGuard.js';
import { createFetchGuard } from '../scripts/local/server.js';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const SENTINEL_HOST = 'sentinel-prod.invalid';
const SENTINEL = `postgres://u:p@${SENTINEL_HOST}:5432/live`;

function baseEnv(extra) {
  const env = { ...process.env, ...extra };
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_OPTIONS;
  return env;
}

test('assertLocalDatabaseUrl: 로컬 host 는 통과', () => {
  for (const url of [
    'postgres://u:p@127.0.0.1:54330/qjsgha_dev',
    'postgres://u:p@localhost:5432/x',
    'postgres://u:p@[::1]:5432/x',
  ]) {
    assert.equal(assertLocalDatabaseUrl(url), url);
  }
});

test('assertLocalDatabaseUrl: 원격 host / 빈 값 / 잘못된 값은 거부하고 자격증명을 메시지에 넣지 않음', () => {
  const secretUrl = 'postgres://user:SUPERSECRET@db.example.com:5432/prod';
  assert.throws(() => assertLocalDatabaseUrl(secretUrl), (err) => {
    assert.match(err.message, /db\.example\.com/);
    assert.doesNotMatch(err.message, /SUPERSECRET/);
    return true;
  });
  assert.throws(() => assertLocalDatabaseUrl(undefined), /없습니다/);
  assert.throws(() => assertLocalDatabaseUrl('not a url'), /파싱/);
});

test('hostOf / isLocalAppEnv / remoteAliasNamesPresent', () => {
  assert.equal(hostOf('postgres://u:p@[::1]:5432/x'), '::1');
  assert.equal(isLocalAppEnv({ APP_ENV: 'local' }), true);
  assert.equal(isLocalAppEnv({ APP_ENV: 'LOCAL ' }), true);
  assert.equal(isLocalAppEnv({}), false);
  assert.equal(isLocalAppEnv({ APP_ENV: 'production' }), false);
  assert.deepEqual(remoteAliasNamesPresent({ POSTGRES_URL: 'x', PRISMA_DATABASE_URL: '' }), ['POSTGRES_URL']);
});

test('APP_ENV=local 이면 lib/db.js 는 POSTGRES_URL 별칭을 무시하고, DATABASE_URL 이 없으면 실패한다', () => {
  const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts/test/_print-db-cs.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    env: baseEnv({ APP_ENV: 'local', DATABASE_URL: '', POSTGRES_URL: SENTINEL, PRISMA_DATABASE_URL: SENTINEL }),
  });
  assert.notEqual(res.status, 0, '운영 별칭으로 연결 문자열을 만들면 안 됩니다');
  assert.doesNotMatch(`${res.stdout}${res.stderr}`, new RegExp(SENTINEL_HOST));
});

test('APP_ENV=local 이고 DATABASE_URL 이 원격 host 면 lib/db.js 는 거부한다', () => {
  const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts/test/_print-db-cs.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    env: baseEnv({ APP_ENV: 'local', DATABASE_URL: SENTINEL, POSTGRES_URL: '', PRISMA_DATABASE_URL: '' }),
  });
  assert.notEqual(res.status, 0);
  assert.match(`${res.stdout}${res.stderr}`, /로컬이 아닙니다/);
  // 호스트 이름은 진단용으로 나올 수 있지만, 자격증명(u:p@)은 나오면 안 된다.
  assert.doesNotMatch(`${res.stdout}${res.stderr}`, /u:p@/);
});

test('APP_ENV=local 이고 DATABASE_URL 이 로컬이면 그 주소로 풀을 만든다', () => {
  const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts/test/_print-db-cs.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    env: baseEnv({
      APP_ENV: 'local',
      DATABASE_URL: 'postgres://u:p@127.0.0.1:54330/qjsgha_dev',
      POSTGRES_URL: SENTINEL,
      PRISMA_DATABASE_URL: SENTINEL,
    }),
  });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /127\.0\.0\.1:54330/);
  assert.doesNotMatch(res.stdout, new RegExp(SENTINEL_HOST));
});

test('로컬 .env 에는 운영 DB 주소가 없고 APP_ENV=local 이 설정되어 있다 (값은 출력하지 않음)', (t) => {
  const envFile = path.join(ROOT, '.env');
  if (!fs.existsSync(envFile)) {
    t.skip('.env 없음(CI 등)');
    return;
  }
  const text = fs.readFileSync(envFile, 'utf8');
  assert.doesNotMatch(text, /db\.prisma\.io/, '운영 DB 호스트가 .env 에 남아 있습니다');
  assert.doesNotMatch(text, /^\s*(POSTGRES_URL|PRISMA_DATABASE_URL)\s*=/m, '운영 레거시 별칭이 .env 에 남아 있습니다');
  assert.match(text, /^\s*APP_ENV\s*=\s*local\s*$/m);
});

test('외부 fetch 가드: 외부 호스트는 모의 503, 루프백은 원래 fetch 로 전달', async () => {
  const calls = [];
  const original = async (input) => {
    calls.push(String(input));
    return new Response('ok', { status: 200 });
  };
  const guarded = createFetchGuard(original, {});

  const blocked = await guarded('https://discord.com/api/v10/channels/1/messages');
  assert.equal(blocked.status, 503);
  const body = await blocked.json();
  assert.equal(body.blocked, true);
  assert.equal(body.host, 'discord.com');
  assert.equal(calls.length, 0, '외부 요청이 실제로 나가면 안 됩니다');

  const local = await guarded('http://127.0.0.1:3000/health');
  assert.equal(local.status, 200);
  assert.equal(calls.length, 1);
});

test('ALLOW_EXTERNAL_FETCH=1 을 명시하면 외부 호출도 원래 fetch 로 전달된다', async () => {
  let called = false;
  const original = async () => {
    called = true;
    return new Response('ok', { status: 200 });
  };
  const guarded = createFetchGuard(original, { ALLOW_EXTERNAL_FETCH: '1' });
  await guarded('https://example.com/');
  assert.equal(called, true);
});

// ── 셸 환경변수로 원격 DATABASE_URL 을 주입하는 우회 경로 ─────────────
const REMOTE_SHELL = 'postgres://u:p@db.example.invalid:5432/x';

test('셸의 원격 DATABASE_URL 이 있으면 로컬 웹 서버는 부팅 단계에서 거부한다', () => {
  const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts/local/server.js')], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    env: baseEnv({ APP_ENV: 'local', DATABASE_URL: REMOTE_SHELL, PORT: '0' }),
  });
  assert.notEqual(res.status, 0);
  assert.match(`${res.stdout}${res.stderr}`, /로컬이 아닙니다/);
  assert.doesNotMatch(`${res.stdout}${res.stderr}`, /u:p@/);
});

test('Prisma 래퍼는 원격 DATABASE_URL 이면 db pull/push 를 연결 전에 거부한다', () => {
  for (const sub of [['db', 'pull', '--print'], ['db', 'push']]) {
    const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts/local/prisma-local.mjs'), ...sub], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 60_000,
      env: baseEnv({ DATABASE_URL: REMOTE_SHELL }),
    });
    assert.notEqual(res.status, 0, `거부되어야 함: ${sub.join(' ')}`);
    assert.match(`${res.stdout}${res.stderr}`, /로컬이 아닙니다/);
  }
});

test('Prisma 래퍼: generate 는 DB 검사 없이 실행된다 (원격 주소가 있어도)', () => {
  const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts/local/prisma-local.mjs'), 'validate'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 60_000,
    env: baseEnv({ DATABASE_URL: REMOTE_SHELL }),
  });
  assert.equal(res.status, 0, res.stderr);
});

test('server/db.js(Prisma) 는 APP_ENV=local 에서 원격 DATABASE_URL 을 거부한다', () => {
  const code = "import('./server/db.js').then(()=>console.log('LOADED')).catch(e=>{console.log('REFUSED:'+e.message);process.exit(3)})";
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 60_000,
    env: baseEnv({ APP_ENV: 'local', DATABASE_URL: REMOTE_SHELL }),
  });
  assert.equal(res.status, 3, `${res.stdout}${res.stderr}`);
  assert.match(res.stdout, /REFUSED:.*로컬이 아닙니다/);
  assert.doesNotMatch(res.stdout + res.stderr, /u:p@/);
});
