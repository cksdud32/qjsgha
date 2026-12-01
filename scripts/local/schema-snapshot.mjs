// 스키마 스냅샷 생성·비교 CLI.
//
//   node scripts/local/schema-snapshot.mjs --db <로컬 DB URL> --out <파일.json>
//       로컬 DB 의 구조를 읽기 전용 트랜잭션으로 읽어 JSON 으로 저장한다.
//       DB 주소는 로컬이어야 하며(lib/localGuard.js), 운영 주소는 거부한다.
//
//   node scripts/local/schema-snapshot.mjs --compare <기준.json> <비교.json>
//       두 스냅샷을 비교한다. 차이가 있으면 종료 코드 1.
//       운영 스키마는 사용자가 읽기 전용으로 덤프한 파일을 이 형식으로 바꿔 넣으면 된다.
//       이 도구는 운영 DB 에 접속하지 않는다.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compareSnapshots, formatReport, bodyHash } from './schema-diff-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const pg = require('pg');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

// 읽기 전용 스냅샷. 모든 쿼리는 BEGIN READ ONLY 트랜잭션 안에서 실행된다.
export async function takeSnapshot(client, schema = 'public') {
  await client.query('BEGIN READ ONLY');
  try {
    const tables = (await client.query(
      `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relkind = 'r' ORDER BY 1`, [schema])).rows;
    const columns = (await client.query(
      `SELECT c.relname AS table, a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
              NOT a.attnotnull AS nullable, pg_get_expr(d.adbin, d.adrelid) AS "default"
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE n.nspname = $1 AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
       ORDER BY 1, 2`, [schema])).rows;
    const constraints = (await client.query(
      `SELECT c.relname AS table, con.conname AS name, pg_get_constraintdef(con.oid) AS definition
       FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 ORDER BY 1, 2`, [schema])).rows;
    const indexes = (await client.query(
      `SELECT indexname AS name, indexdef AS definition FROM pg_indexes WHERE schemaname = $1 ORDER BY 1`, [schema])).rows;
    const triggers = (await client.query(
      `SELECT c.relname AS table, t.tgname AS name, pg_get_triggerdef(t.oid) AS definition
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND NOT t.tgisinternal ORDER BY 1, 2`, [schema])).rows;
    const fnRows = (await client.query(
      `SELECT p.oid::regprocedure::text AS signature, p.prosrc AS src
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = $1 ORDER BY 1`, [schema])).rows;
    const functions = fnRows.map((r) => ({ signature: r.signature, bodyHash: bodyHash(r.src) }));
    const sequences = (await client.query(
      `SELECT sequence_name AS name, start_value AS start, increment FROM information_schema.sequences
       WHERE sequence_schema = $1 ORDER BY 1`, [schema])).rows;
    const mig = await client.query(`SELECT to_regclass('local_schema_migrations') IS NOT NULL AS present`);
    let migrations = [];
    if (mig.rows[0].present) {
      migrations = (await client.query('SELECT name FROM local_schema_migrations ORDER BY name')).rows.map((r) => r.name);
    }
    return { schema, tables: tables.map((t) => ({ name: t.name })), columns, constraints, indexes, triggers, functions, sequences, migrations };
  } finally {
    await client.query('ROLLBACK');
  }
}

async function snapshotCommand(url, out) {
  const { assertLocalDatabaseUrl } = await import(pathToFileURL(path.join(ROOT, 'lib/localGuard.js')).href);
  assertLocalDatabaseUrl(url, '--db');
  const client = new pg.Client({ connectionString: url, ssl: false });
  await client.connect();
  try {
    const snap = await takeSnapshot(client);
    fs.writeFileSync(out, JSON.stringify(snap, null, 2));
    console.log(`[schema] 스냅샷 저장: ${out} (테이블 ${snap.tables.length}, 컬럼 ${snap.columns.length}, 제약 ${snap.constraints.length}, 인덱스 ${snap.indexes.length}, 트리거 ${snap.triggers.length}, 함수 ${snap.functions.length})`);
  } finally {
    await client.end();
  }
}

function compareCommand(baseFile, otherFile) {
  const base = JSON.parse(fs.readFileSync(baseFile, 'utf8'));
  const other = JSON.parse(fs.readFileSync(otherFile, 'utf8'));
  const result = compareSnapshots(base, other);
  console.log(formatReport(result, { expected: path.basename(baseFile), actual: path.basename(otherFile) }));
  process.exit(result.equal ? 0 : 1);
}

const invoked = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (invoked) {
  if (process.argv.includes('--compare')) {
    const i = process.argv.indexOf('--compare');
    compareCommand(process.argv[i + 1], process.argv[i + 2]);
  } else {
    const url = arg('--db') || process.env.DATABASE_URL;
    const out = arg('--out');
    if (!url || !out) {
      console.error('사용법: schema-snapshot.mjs --db <로컬 DB URL> --out <파일.json>  |  --compare <기준.json> <비교.json>');
      process.exit(1);
    }
    snapshotCommand(url, out).catch((e) => {
      console.error('[schema] 실패:', e.message);
      process.exit(2);
    });
  }
}
