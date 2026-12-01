// 백업 파일 검사 (읽기 전용, DB 접속 없음).
//
//   node scripts/local/backup-inspect.mjs <백업 파일 경로>
//
// - 파일 형식(custom / directory / plain SQL)을 시그니처로 판별한다.
// - SHA-256 과 크기를 계산한다.
// - 내용(테이블 데이터, 사용자 정보)은 출력하지 않는다.
// - 저장소 안에 있는 파일은 거부한다(백업이 Git 에 들어가지 않도록).

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function isInsideRepo(file, root = ROOT) {
  const abs = path.resolve(file);
  const rel = path.relative(root, abs);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// 파일 앞부분(최대 256바이트)으로 형식을 판별한다.
export function detectFormat(headBuffer, isDirectory = false) {
  if (isDirectory) return 'directory';
  if (headBuffer.length >= 5 && headBuffer.subarray(0, 5).toString('latin1') === 'PGDMP') {
    return 'custom';
  }
  const text = headBuffer.toString('utf8');
  if (/PostgreSQL database dump/.test(text) || /^--\s/.test(text)) return 'plain-sql';
  return 'unknown';
}

export function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('data', (c) => h.update(c));
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
}

export async function inspectBackup(file) {
  if (isInsideRepo(file)) {
    throw new Error('백업 파일이 저장소 안에 있습니다. 저장소 밖 비공개 폴더로 옮기세요.');
  }
  const st = fs.statSync(file);
  const isDirectory = st.isDirectory();
  let head = Buffer.alloc(0);
  if (!isDirectory) {
    const fd = fs.openSync(file, 'r');
    head = Buffer.alloc(256);
    const n = fs.readSync(fd, head, 0, 256, 0);
    fs.closeSync(fd);
    head = head.subarray(0, n);
  }
  const format = detectFormat(head, isDirectory);
  const info = { format, sizeBytes: isDirectory ? null : st.size, sha256: isDirectory ? null : await sha256File(file) };
  if (format === 'custom') info.archiveVersion = { major: head[5], minor: head[6], rev: head[7] };
  return info;
}

const invoked = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (invoked) {
  const file = process.argv[2];
  if (!file) {
    console.error('사용법: node scripts/local/backup-inspect.mjs <백업 파일 경로>');
    process.exit(1);
  }
  inspectBackup(file)
    .then((info) => console.log(JSON.stringify(info, null, 2)))
    .catch((e) => {
      console.error('[backup-inspect] 중단:', e.message);
      process.exit(1);
    });
}
