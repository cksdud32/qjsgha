// 격리된 로컬 DB 프로비저닝 (이미 떠 있는 개발 PostgreSQL 인스턴스 안에서 DB 만 만든다).
//
//   node scripts/local/provision-db.mjs qjsgha_e2e            # 없으면 생성 + 마이그레이션 적용
//   node scripts/local/provision-db.mjs qjsgha_e2e --reset     # 삭제 후 다시 생성 (테스트 전용 이름만)
//
// 안전 장치:
//   - 대상 이름은 qjsgha_e2e / qjsgha_scratch* 로 시작해야 한다. 개발 DB(qjsgha_dev)는 지정할 수 없다.
//   - 접속은 127.0.0.1:54330 만 한다. 운영 주소나 운영 자격증명은 읽지 않는다.
//   - 새 PostgreSQL 프로세스를 띄우지 않는다. 실행 중인 개발 인스턴스에 DB 만 추가한다.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const pg = require('pg');

const PORT = Number(process.env.LOCAL_PG_PORT) || 54330;
const SECRET_FILE = path.join(os.homedir(), 'qjsgha-local-data', 'dev-db.password');
// 허용 이름: E2E·scratch·복원(restore) 전용. 개발 DB(qjsgha_dev) 와 운영 이름은 허용하지 않는다.
const ALLOWED = /^qjsgha_(e2e|scratch|restore)[a-z0-9_]*$/;

const dbName = process.argv[2];
const reset = process.argv.includes('--reset');

function fail(msg) {
  console.error(`[provision] 중단: ${msg}`);
  process.exit(1);
}

if (!dbName || !ALLOWED.test(dbName)) {
  fail(`DB 이름은 qjsgha_e2e, qjsgha_scratch*, qjsgha_restore_* 여야 합니다 (받은 값: ${dbName ?? '(없음)'}). 개발 DB 는 지정할 수 없습니다.`);
}
if (!fs.existsSync(SECRET_FILE)) fail('개발 DB 비밀번호 파일이 없습니다. 개발 DB 를 먼저 준비하세요.');

const password = fs.readFileSync(SECRET_FILE, 'utf8').trim();
const base = `postgres://postgres:${encodeURIComponent(password)}@127.0.0.1:${PORT}`;

const { applyMigrations } = await import(pathToFileURL(path.join(ROOT, 'scripts/local/migrations.mjs')).href);

const admin = new pg.Client({ connectionString: `${base}/postgres`, ssl: false, connectionTimeoutMillis: 5000 });
try {
  await admin.connect();
} catch (error) {
  fail(`개발 DB 에 연결할 수 없습니다(${PORT}). 먼저 npm run local:db 로 실행하세요. (${error.code || error.message})`);
}

try {
  const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (rowCount > 0 && reset) {
    await admin.query(`DROP DATABASE "${dbName}" WITH (FORCE)`);
    console.log(`[provision] 기존 DB 삭제: ${dbName}`);
  }
  if (rowCount === 0 || reset) {
    await admin.query(`CREATE DATABASE "${dbName}"`);
    console.log(`[provision] DB 생성: ${dbName}`);
  } else {
    console.log(`[provision] 기존 DB 사용: ${dbName} (데이터 보존)`);
  }
} finally {
  await admin.end();
}

await applyMigrations(`${base}/${dbName}`, (m) => console.log(`[provision] ${m}`));
console.log(`[provision] 완료: ${dbName}`);
