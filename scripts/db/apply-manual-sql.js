import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import pg from 'pg';
import { assertLocalDatabaseUrl, hostOf, isLocalHost } from '../../lib/localGuard.js';

const { Pool } = pg;

// prisma migrate/db push는 이 DB의 기존(원시 SQL로 만든) 테이블들을 drop하려고 시도하므로 쓸 수 없다.
// 대신 prisma/manual/ 아래의 SQL 파일을 직접, 트랜잭션으로 실행한다.
//
// 기본 동작(안전 장치):
//   - 대상은 DATABASE_URL 이며, host 가 로컬(localhost / 127.0.0.1 / ::1)이어야 한다.
//   - 로컬이 아니면 연결 전에 중단한다. 운영 DB 에 적용하려면 아래 --allow-remote 가 필요하다.
//   - 운영 DB 적용은 사용자의 명시적 승인 후에만 실행한다.
//
// 사용법:
//   node scripts/db/apply-manual-sql.js prisma/manual/0001_server_control_tables.sql
//   node scripts/db/apply-manual-sql.js --allow-remote prisma/manual/0004_....sql   (운영 적용, 승인 필요)

const args = process.argv.slice(2);
const allowRemote = args.includes('--allow-remote');
const file = args.find((a) => !a.startsWith('--'));

if (!file) {
  console.error('사용법: node scripts/db/apply-manual-sql.js [--allow-remote] <sql 파일 경로>');
  process.exit(1);
}

let connectionString;
let useSsl;
try {
  if (allowRemote) {
    // 원격 적용: 기존 운영 경로와 같게 POSTGRES_URL 을 우선한다. 승인 없이 쓰지 않는다.
    connectionString = process.env.POSTGRES_URL || process.env.DATABASE_URL;
    if (!connectionString) throw new Error('POSTGRES_URL 또는 DATABASE_URL 이 없습니다.');
    useSsl = { rejectUnauthorized: false };
    console.warn(`[apply-manual-sql] 원격 적용 모드(--allow-remote). host=${hostOf(connectionString)}`);
  } else {
    connectionString = assertLocalDatabaseUrl(process.env.DATABASE_URL, 'DATABASE_URL');
    if (!isLocalHost(hostOf(connectionString))) throw new Error('로컬 host 가 아닙니다.');
    useSsl = false;
    console.log(`[apply-manual-sql] 로컬 대상 확인 → host=${hostOf(connectionString)}`);
  }
} catch (error) {
  console.error(`[apply-manual-sql] 중단: ${error.message}`);
  process.exit(1);
}

const sql = fs.readFileSync(path.resolve(file), 'utf8');

const pool = new Pool({ connectionString, ssl: useSsl });

const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query(sql);
  await client.query('COMMIT');
  console.log(`적용 완료: ${file}`);
} catch (error) {
  await client.query('ROLLBACK');
  console.error('적용 실패, 롤백함:', error.message);
  process.exit(1);
} finally {
  client.release();
  await pool.end();
}
