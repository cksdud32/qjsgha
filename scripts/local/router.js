// 로컬 서버 라우팅 규칙(순수 함수 모음, 테스트 가능).
//
// Vercel 파일 기반 라우팅을 흉내 낸다.
//   /api/admin                    -> api/admin.js
//   /api/agents                   -> api/agents/index.js
//   /api/agent/heartbeat          -> api/agent/[...path].js  (query.path = ['heartbeat'])
//   /api/commands/abc/cancel      -> api/commands/[...path].js (query.path = ['abc','cancel'])
// 경로 조각에 '..', 빈 조각, 역슬래시, NUL 이 있으면 거부한다.

import fs from 'node:fs';
import path from 'node:path';

const SAFE_SEGMENT = /^[^\\\0/]+$/;

export function decodeSegments(rawSegments) {
  const out = [];
  for (const raw of rawSegments) {
    let seg;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (seg === '' || seg === '.' || seg === '..' || !SAFE_SEGMENT.test(seg)) return null;
    out.push(seg);
  }
  return out;
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

// /api/... 경로를 실제 핸들러 파일과 추가 query 로 바꾼다. 없으면 null.
export function resolveApiRoute(pathname, apiDir) {
  if (pathname !== '/api' && !pathname.startsWith('/api/')) return null;

  const rawSegs = pathname.slice('/api'.length).split('/').filter((s) => s !== '');
  const segs = decodeSegments(rawSegs);
  if (segs === null) return null;

  // 1) 정확히 일치하는 파일: api/<segs>.js 또는 api/<segs>/index.js
  if (segs.length > 0) {
    const direct = path.join(apiDir, ...segs) + '.js';
    if (isFile(direct)) return { file: direct, query: {} };
    const index = path.join(apiDir, ...segs, 'index.js');
    if (isFile(index)) return { file: index, query: {} };
  }

  // 2) 동적 catch-all: api/<부모>/[...path].js, 나머지 조각은 query.path 로 넘긴다.
  //    Vercel 과 같이 최소 한 조각은 있어야 한다.
  for (let k = segs.length - 1; k >= 0; k -= 1) {
    const parent = path.join(apiDir, ...segs.slice(0, k));
    const dyn = path.join(parent, '[...path].js');
    if (isFile(dyn)) {
      return { file: dyn, query: { path: segs.slice(k) } };
    }
  }
  return null;
}

// 정적 파일에서 노출하지 않을 경로인지 판단한다.
const BLOCKED_ROOT_FILES = new Set([
  'package.json', 'package-lock.json', 'vercel.json',
]);
const BLOCKED_TOP_LEVEL = new Set([
  'api', 'server', 'lib', 'prisma', 'scripts', 'tests', 'docs', 'node_modules', '.git', '.claude', '.vscode',
]);

export function isBlockedStaticPath(urlPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return true;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return true;
  const segs = decoded.split('/').filter((s) => s !== '');
  for (const seg of segs) {
    if (seg === '..' || seg === '.') return true;
    if (seg.startsWith('.')) return true; // .env 등 숨김 파일 전부
  }
  if (segs.length > 0 && BLOCKED_TOP_LEVEL.has(segs[0])) return true;
  if (segs.length === 1 && BLOCKED_ROOT_FILES.has(segs[0])) return true;
  return false;
}

// 정적 파일 경로를 rootDir 안의 실제 파일로 해석한다. 없으면 null.
export function resolveStaticFile(urlPathname, rootDir) {
  if (isBlockedStaticPath(urlPathname)) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  let target = path.join(rootDir, decoded);
  const rel = path.relative(rootDir, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;

  if (decoded.endsWith('/')) target = path.join(target, 'index.html');
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    target = path.join(target, 'index.html');
  }
  if (!isFile(target)) return null;
  // 심볼릭 링크·정션을 따라 루트 밖으로 나가는 경로를 막는다(실제 경로 기준 검사).
  try {
    const realRoot = fs.realpathSync(rootDir);
    const realTarget = fs.realpathSync(target);
    const inside = realTarget === realRoot || realTarget.startsWith(realRoot + path.sep);
    return inside ? target : null;
  } catch {
    return null;
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf',
  '.webmanifest': 'application/manifest+json',
};

export function contentTypeFor(file) {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

// URLSearchParams -> Vercel 과 같은 query 객체(같은 키가 여러 번이면 배열).
export function buildQuery(searchParams) {
  const query = {};
  for (const [key, value] of searchParams) {
    if (key in query) {
      query[key] = Array.isArray(query[key]) ? [...query[key], value] : [query[key], value];
    } else {
      query[key] = value;
    }
  }
  return query;
}
