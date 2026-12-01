// 로컬 DB 마이그레이션 순서와 적용기. dev-db.mjs 와 provision-db.mjs 가 함께 쓴다.
//
// - 적용 기록은 local_schema_migrations 테이블에 남긴다(재실행 안전).
// - 0001 은 CREATE TYPE 이라 재실행이 불가하므로 기록으로 1회만 적용한다.
// - 스켈레톤(test-legacy-tables.sql)은 비운영 최소 테이블이다. 운영 스키마와 같다고 가정하지 않는다.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { assertLocalDatabaseUrl } from '../../lib/localGuard.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const DEV_SKELETON = 'scripts/test/test-legacy-tables.sql';
const MIGRATIONS_BEFORE_SKELETON = [
  'prisma/manual/0001_server_control_tables.sql',
  'prisma/manual/0002_server_control_agent_command_enhancements.sql',
  'prisma/manual/0003_admin_logs.sql',
];
const MIGRATIONS_AFTER_SKELETON = [
  'prisma/manual/0004_pending_karaoke_tj_artist.sql',
];
const LOCAL_COMPAT = 'scripts/local/schema/dev-compat-0001.sql';

export const MIGRATION_ORDER = [...MIGRATIONS_BEFORE_SKELETON, DEV_SKELETON, ...MIGRATIONS_AFTER_SKELETON, LOCAL_COMPAT];

// 파일이 작업 트리에 없으면 건너뛸 수 있는 선택 마이그레이션(아직 커밋되지 않은 WIP 등).
export const OPTIONAL_MIGRATIONS = new Set(['prisma/manual/0004_pending_karaoke_tj_artist.sql']);

export async function applyMigrations(url, log = () => {}) {
  assertLocalDatabaseUrl(url, 'DATABASE_URL');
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

    for (const rel of MIGRATION_ORDER) {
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
