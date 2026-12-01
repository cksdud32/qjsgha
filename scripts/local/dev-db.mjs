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

// 마이그레이션 순서. 0001 은 CREATE TYPE 이라 재실행이 불가하므로 기록으로 1회만 적용한다.
// 비운영 dev 스켈레톤(테스트와 동일한 최소 테이블). 운영 스키마와 같다고 가정하지 않는다.
// 0004 가 pending_karaoke 를 ALTER 하므로 스켈레톤을 0004 보다 먼저 적용한다(테스트 하네스와 같은 순서).
const DEV_SKELETON = 'scripts/test/test-legacy-tables.sql';
const MIGRATIONS_BEFORE_SKELETON = [
  'prisma/manual/0001_server_control_tables.sql',
  'prisma/manual/0002_server_control_agent_command_enhancements.sql',
  'prisma/manual/0003_admin_logs.sql',
];
const MIGRATIONS_AFTER_SKELETON = [
  'prisma/manual/0004_pending_karaoke_tj_artist.sql',
];
// 로컬 호환 스키마(코드가 쓰는 컬럼 보완). 운영 DDL 이 아니다. scripts/local/schema/ 참고.
const LOCAL_COMPAT = 'scripts/local/schema/dev-compat-0001.sql';
const ORDER = [...MIGRATIONS_BEFORE_SKELETON, DEV_SKELETON, ...MIGRATIONS_AFTER_SKELETON, LOCAL_COMPAT];
// 파일이 작업 트리에 없으면 건너뛸 수 있는 선택 마이그레이션(아직 커밋되지 않은 WIP 등).
const OPTIONAL_MIGRATIONS = new Set(['prisma/manual/0004_pending_karaoke_tj_artist.sql']);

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

async function applyMigrations(url) {
  const pool = new pg.Pool({ connectionString: url, ssl: false });
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS local_schema_migrations (
        name       TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    const { rows } = await client.query('SELECT name FROM local_schema_migrations');
    const done = new Set(rows.map((r) => r.name));

    for (const rel of ORDER) {
      if (done.has(rel)) {
        log(`건너뜀(이미 적용): ${rel}`);
        continue;
      }
      if (!fs.existsSync(path.join(ROOT, rel))) {
        if (OPTIONAL_MIGRATIONS.has(rel)) {
          log(`건너뜀(파일 없음, 선택 마이그레이션): ${rel}`);
          continue;
        }
        throw new Error(`마이그레이션 파일이 없습니다: ${rel}`);
      }
      const sql = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO local_schema_migrations (name) VALUES ($1)', [rel]);
        await client.query('COMMIT');
        log(`적용: ${rel}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`${rel} 적용 실패(롤백함): ${error.message}`);
      }
    }
  } finally {
    client.release();
    await pool.end();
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

async function main() {
  const initOnly = process.argv.includes('--init-only');
  assertSafeDataDir(PG_DIR);
  if (await portInUse(PORT)) {
    throw new Error(`포트 ${PORT} 이 이미 사용 중입니다. 기존 개발 DB 가 실행 중일 수 있습니다. 중복 인스턴스를 띄우지 않습니다.`);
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
    await pg_.stop().catch((e) => console.error('[dev-db] 정지 오류:', e.message));
    log('정지 완료 (데이터 보존)');
  };
  process.on('SIGINT', () => stop().finally(() => process.exit(0)));
  process.on('SIGTERM', () => stop().finally(() => process.exit(0)));

  try {
    await ensureDatabase(password);
    await applyMigrations(url);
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
  process.exit(1);
});
