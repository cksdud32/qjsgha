// 내보내기 폴더(schema.sql + data/*.sql + manifest.json)를 로컬 복원 DB 에 복원하고 행 수를 검증한다.
//
//   node scripts/local/restore-export.mjs <내보내기 폴더> <복원 DB 이름>
//
// 안전 장치:
//   - 대상 DB 이름은 qjsgha_restore_* 만 허용한다. 개발·E2E·운영 이름은 거부한다.
//   - 접속은 127.0.0.1 개발 인스턴스만 한다. 운영 주소는 연결하지 않는다.
//   - 이미 있는 복원 DB 는 덮어쓰지 않는다(--reset 은 qjsgha_restore_* 에만 동작).
//   - SQL 은 schema.sql 과 data/*.sql 만 실행한다. 허용되지 않은 구문이 있으면 중단한다.
//   - 출력에 행의 값은 포함하지 않는다(테이블별 행 수만 출력).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const pg = require('pg');

const PORT = Number(process.env.LOCAL_PG_PORT) || 54330;
const SECRET_FILE = path.join(os.homedir(), 'qjsgha-local-data', 'dev-db.password');
const RESTORE_NAME = /^qjsgha_restore_[a-z0-9_]+$/;
const FORBIDDEN = /\b(DROP|TRUNCATE|DELETE|UPDATE|GRANT|REVOKE|COPY|CREATE\s+(ROLE|DATABASE|EXTENSION)|ALTER\s+(ROLE|DATABASE))\b|\\connect/i;

export function assertSafeSql(sql, label) {
  const m = sql.match(FORBIDDEN);
  if (m) throw new Error(`${label}: 허용되지 않은 구문 발견(${m[0]}). 중단합니다.`);
}

// Prisma Postgres 플랫폼 전용 객체(ppg 스키마)는 로컬에서 만들 수 없고 팬사이트 데이터도 아니므로 건너뛴다.
// 제외한 정의는 로그에 이름만 남긴다.
export function stripPlatformObjects(sql) {
  const re = /CREATE VIEW ("ppg"|"public")\."(query_stats|pg_stat_statements[a-z_]*)" AS[\s\S]*?;\s*\n/g;
  const removed = [...sql.matchAll(re)].map((m) => m[2]);
  return { sql: sql.replace(re, ''), removed };
}

export function parseArgs(argv) {
  const [exportDir, dbName, flag] = argv;
  return { exportDir, dbName, reset: flag === '--reset' };
}

async function main() {
  const { exportDir, dbName, reset } = parseArgs(process.argv.slice(2));
  if (!exportDir || !dbName) {
    console.error('사용법: node scripts/local/restore-export.mjs <내보내기 폴더> <qjsgha_restore_* DB 이름> [--reset]');
    process.exit(1);
  }
  if (!RESTORE_NAME.test(dbName)) {
    console.error(`[restore] 중단: DB 이름은 qjsgha_restore_* 여야 합니다 (받은 값: ${dbName}).`);
    process.exit(1);
  }
  if (!fs.existsSync(SECRET_FILE)) {
    console.error('[restore] 중단: 개발 DB 비밀번호 파일이 없습니다.');
    process.exit(1);
  }

  const schemaPath = path.join(exportDir, 'schema.sql');
  const manifestPath = path.join(exportDir, 'manifest.json');
  const rawSchema = fs.readFileSync(schemaPath, 'utf8');
  const { sql: schemaSql, removed } = stripPlatformObjects(rawSchema);
  if (removed.length) console.log(`[restore] 플랫폼 전용 뷰 제외: ${removed.join(', ')}`);
  assertSafeSql(schemaSql, 'schema.sql');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  const password = fs.readFileSync(SECRET_FILE, 'utf8').trim();
  const base = `postgres://postgres:${encodeURIComponent(password)}@127.0.0.1:${PORT}`;

  const admin = new pg.Client({ connectionString: `${base}/postgres`, ssl: false, connectionTimeoutMillis: 5000 });
  await admin.connect();
  try {
    const exists = (await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName])).rowCount > 0;
    if (exists && reset) {
      await admin.query(`DROP DATABASE "${dbName}" WITH (FORCE)`);
      console.log(`[restore] 기존 복원 DB 삭제: ${dbName}`);
    } else if (exists) {
      console.log(`[restore] 중단: ${dbName} 이 이미 있습니다. 덮어쓰지 않습니다 (--reset 으로 다시 만들 수 있습니다).`);
      process.exit(1);
    }
    await admin.query(`CREATE DATABASE "${dbName}"`);
    console.log(`[restore] 복원 DB 생성: ${dbName}`);
  } finally {
    await admin.end();
  }

  const client = new pg.Client({ connectionString: `${base}/${dbName}`, ssl: false });
  await client.connect();
  try {
    const cur = (await client.query('SELECT current_database() AS db')).rows[0].db;
    if (cur !== dbName) throw new Error(`대상 DB 불일치: ${cur}`);

    await client.query(schemaSql);
    console.log('[restore] schema.sql 적용 완료');

    // 외래키 순서와 무관하게 적재하기 위해 로컬 세션에서만 제약 검사를 잠시 끈다.
    await client.query('SET session_replication_role = replica');
    for (const t of manifest.tables) {
      const name = t.table;
      const file = path.join(exportDir, 'data', `${name}.sql`);
      if (!fs.existsSync(file)) {
        if (t.rows === 0) continue;
        throw new Error(`데이터 파일 없음: ${name}`);
      }
      const sql = fs.readFileSync(file, 'utf8');
      if (!sql.trim()) continue;
      assertSafeSql(sql, `${name}.sql`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`${name} 적재 실패(롤백함): ${error.message.split('\n')[0]}`);
      }
    }
    await client.query('SET session_replication_role = DEFAULT');

    console.log('[restore] 테이블별 행 수 검증 (manifest 대비)');
    let ok = true;
    for (const t of manifest.tables) {
      const short = t.table.replace(/^public\./, '');
      const { rows } = await client.query(`SELECT count(*)::int AS n FROM "${short}"`);
      const match = rows[0].n === t.rows;
      if (!match) ok = false;
      console.log(`  ${match ? 'OK  ' : 'DIFF'} ${short.padEnd(22)} manifest=${t.rows} restored=${rows[0].n}`);
    }
    console.log(ok ? '[restore] 전체 행 수 일치' : '[restore] 일부 테이블 행 수 불일치 (위 DIFF 확인)');
    process.exitCode = ok ? 0 : 1;
  } finally {
    await client.end();
  }
}

const invoked = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (invoked) {
  main().catch((e) => {
    console.error('[restore] 실패:', e.message.split('\n')[0]);
    process.exit(2);
  });
}
