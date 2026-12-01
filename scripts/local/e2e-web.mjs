// E2E 전용 웹 서버 실행기: 127.0.0.1:3100 에서 qjsgha_e2e DB 를 바라보며 실행한다.
// 개발 DB(qjsgha_dev)와 .env 의 DATABASE_URL 을 쓰지 않는다. 실행 전 provision-db 로 DB 를 준비한다.
//
//   node scripts/local/provision-db.mjs qjsgha_e2e
//   node scripts/local/e2e-web.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DB = 'qjsgha_e2e';
const PORT = Number(process.env.E2E_WEB_PORT) || 3100;
const pw = fs.readFileSync(path.join(os.homedir(), 'qjsgha-local-data', 'dev-db.password'), 'utf8').trim();
const url = `postgres://postgres:${encodeURIComponent(pw)}@127.0.0.1:54330/${DB}`;

if (!url.endsWith(`/${DB}`)) {
  console.error('[e2e-web] 중단: E2E 전용 DB 주소가 아닙니다.');
  process.exit(1);
}

const child = spawn(process.execPath, [path.join(ROOT, 'scripts/local/server.js')], {
  cwd: ROOT,
  stdio: 'inherit',
  env: { ...process.env, APP_ENV: 'local', DATABASE_URL: url, PORT: String(PORT), HOST: '127.0.0.1' },
});
child.on('exit', (code) => process.exit(code ?? 0));
process.on('SIGINT', () => child.kill('SIGINT'));
console.log(`[e2e-web] 실행: http://127.0.0.1:${PORT} (DB=${DB}, 개발 DB 와 분리)`);
