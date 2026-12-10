// 로컬 개발 서버: 정적 파일 + Vercel 스타일 /api 핸들러를 같은 origin 에서 제공한다.
//
// 실행 조건 (모두 강제):
//   - APP_ENV=local  (아니면 시작을 거부. 운영 DB 우회 방지)
//   - HOST 는 127.0.0.1 / localhost / ::1 만 허용 (외부 노출 금지)
//   - 외부 HTTP 호출(fetch)은 기본 차단. Discord 등은 모의 응답을 돌려준다.
//     실제 외부 호출을 허용하려면 ALLOW_EXTERNAL_FETCH=1 을 명시해야 한다(승인 후에만).
//   - 크론은 자동으로 돌지 않는다. /api/discord-notify 는 수동 요청에만 응답한다.
//
// 사용법: npm run local:web   (먼저 npm run local:db 로 DB를 켠다)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { buildQuery, contentTypeFor, resolveApiRoute, resolveStaticFile } from './router.js';
import { assertLocalDatabaseUrl, remoteAliasNamesPresent } from '../../lib/localGuard.js';
import { installNetworkGuard } from './network-guard.js';
import { pool } from '../../lib/db.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const API_DIR = path.join(ROOT, 'api');

// 원시 본문을 직접 읽는 핸들러(서명 검증). 어댑터가 본문을 먼저 소비하면 안 된다.
const RAW_BODY_ROUTES = new Set(['/api/discord-interactions']);

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

// 요청 본문 상한. 운영 Vercel 함수의 본문 한도(4.5MB)와 같게 맞춘다.
export const MAX_BODY_BYTES = 4.5 * 1024 * 1024;

function log(line) {
  console.log(`[local-web] ${line}`);
}

// ── 외부 fetch 차단 ──────────────────────────────────────────
export function createFetchGuard(originalFetch, env = process.env) {
  const allowExternal = env.ALLOW_EXTERNAL_FETCH === '1';
  return async function guardedFetch(input, init) {
    const raw = typeof input === 'string' ? input : input?.url ?? String(input);
    let url;
    try {
      url = new URL(raw);
    } catch {
      return originalFetch(input, init);
    }
    const isLoopback = LOOPBACK_HOSTS.has(url.hostname.replace(/^\[|\]$/g, ''));
    if (isLoopback || allowExternal) return originalFetch(input, init);

    log(`외부 호출 차단(모의 응답): ${url.hostname}`);
    return new Response(
      JSON.stringify({ blocked: true, reason: 'local-dev-external-fetch-disabled', host: url.hostname }),
      { status: 503, headers: { 'content-type': 'application/json; charset=utf-8' } }
    );
  };
}

// ── 응답 객체 (Vercel 의 response 와 같은 메서드 제공) ───────────
function decorateResponse(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body) => {
    if (!res.getHeader('content-type')) res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
    return res;
  };
  res.send = (body) => {
    if (body !== null && typeof body === 'object' && !Buffer.isBuffer(body)) return res.json(body);
    if (!res.getHeader('content-type')) res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.end(body);
    return res;
  };
  return res;
}

// ── 요청 본문 읽기 ──────────────────────────────────────────
function readRawBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (c) => {
      if (tooLarge) return;
      size += c.length;
      if (size > limit) {
        tooLarge = true;
        const err = new Error('payload too large');
        err.code = 'PAYLOAD_TOO_LARGE';
        reject(err);
        req.resume(); // 나머지는 버리고 연결을 정리한다
        return;
      }
      chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    });
    req.on('end', () => { if (!tooLarge) resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}

async function parseRequestBody(req) {
  const raw = await readRawBody(req);
  if (raw.length === 0) return undefined;
  const type = String(req.headers['content-type'] || '').toLowerCase();
  const text = raw.toString('utf8');
  if (type.includes('application/json')) {
    return JSON.parse(text); // 잘못된 JSON 이면 호출부에서 400 처리
  }
  if (type.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  return text;
}

// ── 핸들러 로딩 (모듈 캐시) ─────────────────────────────────
const handlerCache = new Map();
async function loadHandler(file) {
  if (!handlerCache.has(file)) {
    const mod = await import(pathToFileURL(file).href);
    if (typeof mod.default !== 'function') {
      throw new Error(`핸들러가 default export 함수가 아닙니다: ${path.relative(ROOT, file)}`);
    }
    handlerCache.set(file, mod.default);
  }
  return handlerCache.get(file);
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

async function handleApi(req, res, url) {
  const route = resolveApiRoute(url.pathname, API_DIR);
  if (!route) return sendJson(res, 404, { error: 'Not Found' });

  const query = { ...buildQuery(url.searchParams), ...route.query };
  req.query = query;

  if (!RAW_BODY_ROUTES.has(url.pathname)) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      try {
        req.body = await parseRequestBody(req);
      } catch (error) {
        if (error?.code === 'PAYLOAD_TOO_LARGE') return sendJson(res, 413, { error: 'Payload Too Large' });
        return sendJson(res, 400, { error: 'Invalid request body' });
      }
    }
  }

  const handler = await loadHandler(route.file);
  decorateResponse(res);
  try {
    await handler(req, res);
  } catch (error) {
    console.error('[local-web] 핸들러 오류:', url.pathname, error?.stack || error);
    if (!res.headersSent) sendJson(res, 500, { error: 'local handler error' });
  }
  return undefined;
}

function serveStatic(req, res, url) {
  const file = resolveStaticFile(url.pathname, ROOT);
  if (!file) return sendJson(res, 404, { error: 'Not Found' });
  res.statusCode = 200;
  res.setHeader('content-type', contentTypeFor(file));
  res.setHeader('cache-control', 'no-store');
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
  return undefined;
}

export function createApp() {
  // 운영(Vercel 함수)은 UTC 에서 돈다. DATE 컬럼을 pg 가 읽을 때 타임존 차이로 날짜가 하루 밀리지 않도록
  // 앱 어디서 띄우든(테스트 포함) 같은 규칙을 적용한다.
  if (!process.env.TZ) process.env.TZ = 'UTC';
  // 루프백 외 TCP 연결 차단 (fetch·http·라이브러리 포함). ALLOW_EXTERNAL_FETCH=1 일 때만 해제.
  installNetworkGuard();

  return async function app(req, res) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      return sendJson(res, 400, { error: 'Bad Request' });
    }
    try {
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        return await handleApi(req, res, url);
      }
      return serveStatic(req, res, url);
    } catch (error) {
      console.error('[local-web] 서버 오류:', error?.stack || error);
      if (!res.headersSent) sendJson(res, 500, { error: 'local server error' });
      return undefined;
    }
  };
}

// ── 시작 ────────────────────────────────────────────────────
function assertLocalStartup(env = process.env) {
  if (String(env.APP_ENV || '').trim().toLowerCase() !== 'local') {
    throw new Error('APP_ENV=local 이 설정되어야 로컬 서버를 시작합니다. (운영 설정으로 실행 거부)');
  }
  const host = env.HOST || '127.0.0.1';
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(`HOST=${host} 는 허용되지 않습니다. 127.0.0.1 / localhost / ::1 만 가능합니다.`);
  }
  return host;
}

export async function main() {
  dotenv.config({ path: path.join(ROOT, '.env') });
  const host = assertLocalStartup();
  // 부팅 시점에 로컬 DB 주소를 확정한다. 원격이면 첫 요청을 기다리지 않고 바로 실패한다.
  assertLocalDatabaseUrl(process.env.DATABASE_URL, 'DATABASE_URL');
  const ignoredAliases = remoteAliasNamesPresent();
  if (ignoredAliases.length) {
    log(`운영 별칭 무시됨(로컬 모드): ${ignoredAliases.join(', ')}`);
  }
  const port = Number(process.env.PORT) || 3000;

  globalThis.fetch = createFetchGuard(globalThis.fetch.bind(globalThis));

  const server = http.createServer(createApp());
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  log(`실행: http://${host === '::1' ? '[::1]' : host}:${port}  (APP_ENV=local, 외부 fetch 차단=${process.env.ALLOW_EXTERNAL_FETCH === '1' ? '꺼짐' : '켜짐'})`);
  log('DB 는 DATABASE_URL(로컬)만 사용합니다. 운영 DB 연결 없음.');
  installShutdown(server);
  return server;
}

// 정지 요청 처리. stdin 에 'shutdown' 한 줄을 받거나 SIGINT/SIGTERM 을 받으면
// 새 요청 수락을 멈추고, 진행 중인 요청을 마친 뒤 DB 풀을 닫고 종료 코드 0 으로 끝낸다.
// stdin 이 닫히는 것(end)만으로는 종료하지 않는다. 서비스로 띄울 때 바로 꺼지지 않게 하려는 것이다.
export const PORT_IN_USE_EXIT_CODE = 5;

export function installShutdown(server) {
  let stopping = false;
  const stop = (reason) => {
    if (stopping) return;
    stopping = true;
    log(`정지 요청: ${reason}`);
    server.close(async () => {
      try {
        await pool.end();
      } catch (error) {
        console.error(`[local-web] DB 풀 종료 중 오류: ${error.message}`);
      }
      log('정지 완료');
      process.exit(0);
    });
    server.closeIdleConnections?.();
    // 진행 중인 긴 요청 때문에 영원히 기다리지 않도록 상한을 둔다.
    setTimeout(() => {
      log('정지 시간 초과: 남은 연결을 끊고 종료합니다.');
      server.closeAllConnections?.();
    }, 10000).unref();
  };

  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));

  if (process.stdin && !process.stdin.destroyed) {
    process.stdin.setEncoding('utf8');
    let buffer = '';
    process.stdin.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line === 'shutdown') stop('stdin shutdown');
      }
    });
  }
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (invokedDirectly) {
  main().catch((error) => {
    if (error?.code === 'EADDRINUSE') {
      console.error(`[local-web] 시작 실패: 포트가 이미 사용 중입니다 (${error.message})`);
      process.exit(PORT_IN_USE_EXIT_CODE);
    }
    console.error(`[local-web] 시작 실패: ${error.message}`);
    process.exit(1);
  });
}
