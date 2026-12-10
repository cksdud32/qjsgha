// 영속(persistent) 로컬 개발 DB 실행기.
//
// - 테스트 DB(with-test-db.mjs, 임시·매번 삭제, 포트 54329)와 완전히 분리된다.
//   · 데이터 디렉터리: ~/qjsgha-local-data/pgdata   (저장소 밖, 삭제하지 않음)
//   · 포트: 54330, 바인딩 127.0.0.1 전용 (외부 네트워크 접속 불가)
//   · DB 이름: qjsgha_dev
// - 운영 DB 와 아무 연결이 없다. 접속 문자열의 host 가 로컬이 아니면 중단한다.
// - 마이그레이션은 local_schema_migrations 테이블로 적용 기록을 남겨 재실행해도 안전하다.
// - 운영 스키마 DDL 이 없으므로, 아래 "dev 스켈레톤" 은 비운영 임시 스키마다.
//
// 사용법:
//   node scripts/local/dev-db.mjs            # 시작(포그라운드, Ctrl+C 로 정지. 데이터는 보존)
//   node scripts/local/dev-db.mjs --init-only  # 초기화/마이그레이션만 하고 종료

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import { execFile } from 'node:child_process';
import pg from 'pg';
import EmbeddedPostgres from 'embedded-postgres';
import { assertLocalDatabaseUrl, hostOf } from '../../lib/localGuard.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA_ROOT = path.join(os.homedir(), 'qjsgha-local-data');
const PG_DIR = process.env.LOCAL_PG_DIR || path.join(DATA_ROOT, 'pgdata');
const SECRET_FILE = path.join(DATA_ROOT, 'dev-db.password');
const PORT = Number(process.env.LOCAL_PG_PORT) || 54330;
const DB_NAME = 'qjsgha_dev';
const TEST_TMP_DIR = path.join(os.tmpdir(), 'qjsgha-test-pg');

import { applyMigrations } from './migrations.mjs';

function log(msg) {
  console.log(`[dev-db] ${msg}`);
}

function assertSafeDataDir(dir) {
  const resolved = path.resolve(dir);
  if (resolved === path.resolve(TEST_TMP_DIR) || resolved.startsWith(path.resolve(TEST_TMP_DIR) + path.sep)) {
    throw new Error('개발 DB 데이터 경로가 테스트 임시 경로와 겹칩니다. 중단합니다.');
  }
  if (!resolved.toLowerCase().includes('qjsgha')) {
    throw new Error(`개발 DB 데이터 경로가 예상과 다릅니다: ${resolved}`);
  }
}

function readPassword() {
  if (!fs.existsSync(SECRET_FILE)) {
    throw new Error(`개발 DB 비밀번호 파일이 없습니다: ${SECRET_FILE}\n  .env 의 DATABASE_URL 과 함께 준비되어야 합니다.`);
  }
  return fs.readFileSync(SECRET_FILE, 'utf8').trim();
}

function devUrl(password) {
  return `postgres://postgres:${encodeURIComponent(password)}@127.0.0.1:${PORT}/${DB_NAME}`;
}

async function ensureDatabase(password) {
  const admin = new pg.Client({
    host: '127.0.0.1', port: PORT, user: 'postgres', password, database: 'postgres',
  });
  await admin.connect();
  try {
    const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB_NAME]);
    if (rowCount === 0) {
      await admin.query(`CREATE DATABASE "${DB_NAME}"`);
      log(`데이터베이스 생성: ${DB_NAME}`);
    }
  } finally {
    await admin.end();
  }
}

// 같은 포트에 이미 PostgreSQL 이 떠 있으면 두 번째 인스턴스를 띄우지 않는다(같은 데이터 디렉터리 충돌 방지).
function portInUse(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(true));
    probe.once('listening', () => probe.close(() => resolve(false)));
    probe.listen(port, host);
  });
}

// 같은 패키지에 들어 있는 pg_ctl 을 찾는다. 없으면 null.
function findPgCtl() {
  const base = path.join(ROOT, 'node_modules', '@embedded-postgres');
  if (!fs.existsSync(base)) return null;
  const exe = process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl';
  for (const pkg of fs.readdirSync(base)) {
    const candidate = path.join(base, pkg, 'native', 'bin', exe);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

// pg_ctl stop -m fast: 진행 중인 세션을 끊고 체크포인트 후 정상 정지한다. 성공하면 resolve.
function runPgCtlStop(pgCtl, dataDir) {
  return new Promise((resolve, reject) => {
    execFile(pgCtl, ['stop', '-D', dataDir, '-m', 'fast', '-w', '-t', '30'], { timeout: 60000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${error.message} ${String(stderr || '').trim()}`.trim()));
      else resolve(stdout);
    });
  });
}

async function main() {
  const initOnly = process.argv.includes('--init-only');
  assertSafeDataDir(PG_DIR);
  if (await portInUse(PORT)) {
    const error = new Error(`포트 ${PORT} 이 이미 사용 중입니다. 기존 개발 DB 가 실행 중일 수 있습니다. 중복 인스턴스를 띄우지 않습니다.`);
    error.code = 'PORT_IN_USE';
    throw error;
  }
  const password = readPassword();
  const url = devUrl(password);
  // 접속 대상이 로컬인지 연결 전에 확인한다.
  assertLocalDatabaseUrl(url, 'dev DATABASE_URL');
  log(`대상: host=${hostOf(url)} port=${PORT} db=${DB_NAME} (운영 DB 아님)`);

  const initialised = fs.existsSync(path.join(PG_DIR, 'PG_VERSION'));
  const pg_ = new EmbeddedPostgres({
    databaseDir: PG_DIR,
    user: 'postgres',
    password,
    port: PORT,
    authMethod: 'password',
    persistent: true, // 종료해도 데이터 디렉터리를 지우지 않는다
    onLog: () => {},
    onError: (m) => console.error('[pg]', typeof m === 'string' ? m : m?.message ?? m),
  });

  if (!initialised) {
    log(`데이터 디렉터리 초기화: ${PG_DIR}`);
    await fs.promises.mkdir(PG_DIR, { recursive: true });
    await pg_.initialise();
  }
  await pg_.start();
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    // 1순위: 같은 패키지의 pg_ctl 로 정상 정지(-m fast). 라이브러리의 stop() 은 Windows 에서 강제 종료하므로 쓰지 않는다.
    const pgCtl = findPgCtl();
    if (pgCtl) {
      try {
        await runPgCtlStop(pgCtl, PG_DIR);
        log('정지 완료 (pg_ctl 정상 정지, 데이터 보존)');
        return;
      } catch (e) {
        console.error(`[dev-db] pg_ctl 정상 정지 실패, 기존 방식으로 전환: ${e.message}`);
      }
    }
    // 2순위(대체): 라이브러리 정지.
    await pg_.stop().catch((e) => console.error('[dev-db] 정지 오류:', e.message));
    log('정지 완료 (데이터 보존)');
  };
  process.on('SIGINT', () => stop().finally(() => process.exit(0)));
  process.on('SIGTERM', () => stop().finally(() => process.exit(0)));
  // 서비스 실행기가 stdin 에 'shutdown' 한 줄을 보내면 SIGINT 와 같은 경로로 정상 종료한다.
  // stdin 이 닫히는 것(end)만으로는 종료하지 않는다.
  if (process.stdin && !process.stdin.destroyed) {
    process.stdin.setEncoding('utf8');
    let buffer = '';
    process.stdin.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line === 'shutdown') {
          log('정지 요청: stdin shutdown');
          stop().finally(() => process.exit(0));
        }
      }
    });
  }

  try {
    await ensureDatabase(password);
    await applyMigrations(url, log);
    log('준비 완료');
  } catch (error) {
    await stop();
    throw error;
  }

  if (initOnly) {
    await stop();
    return;
  }
  log('실행 중. Ctrl+C 로 정지합니다.');
  // 포그라운드 유지
  await new Promise(() => {});
}

main().catch((error) => {
  console.error(`[dev-db] 실패: ${error.message}`);
  process.exit(error?.code === 'PORT_IN_USE' ? 5 : 1);
});
