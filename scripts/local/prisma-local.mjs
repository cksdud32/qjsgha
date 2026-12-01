// Prisma CLI 래퍼: DB 를 건드리는 명령은 로컬 DATABASE_URL 이어야만 실행한다.
//
//   node scripts/local/prisma-local.mjs db push
//   node scripts/local/prisma-local.mjs generate        (DB 불필요 → 검사 없이 실행)
//
// Prisma CLI 는 DATABASE_URL 을 직접 읽으므로, 셸에 운영 주소가 있으면 그대로 연결해 버린다.
// 이 래퍼가 spawn 전에 host 를 검사해 그 경우를 막는다.

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const dotenv = require('dotenv');
dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });

const { assertLocalDatabaseUrl } = await import(pathToFileURL(path.join(ROOT, 'lib/localGuard.js')).href);

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('사용법: node scripts/local/prisma-local.mjs <prisma 인자...>');
  process.exit(1);
}

// DB 에 닿지 않는 명령 목록. 이 외에는 전부 로컬 주소를 요구한다.
const NO_DB = new Set(['generate', '--version', '-v', '--help', '-h', 'format', 'validate']);
if (!NO_DB.has(args[0])) {
  try {
    assertLocalDatabaseUrl(process.env.DATABASE_URL, 'DATABASE_URL');
  } catch (error) {
    console.error(`[prisma-local] 중단: ${error.message}`);
    process.exit(1);
  }
}

const prismaBin = path.join(ROOT, 'node_modules', 'prisma', 'build', 'index.js');
const result = spawnSync(process.execPath, [prismaBin, ...args], { stdio: 'inherit', cwd: ROOT, env: process.env });
process.exit(result.status ?? 1);
