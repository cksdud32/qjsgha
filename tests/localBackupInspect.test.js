// 백업 검사 도구 테스트 (합성 파일만 사용, 실제 백업 없음).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { detectFormat, inspectBackup, isInsideRepo } from '../scripts/local/backup-inspect.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('형식 판별: PGDMP 시그니처는 custom, 덤프 주석은 plain-sql', () => {
  assert.equal(detectFormat(Buffer.from('PGDMP\x01\x0e\x00', 'latin1')), 'custom');
  assert.equal(detectFormat(Buffer.from('--\n-- PostgreSQL database dump\n--\n', 'utf8')), 'plain-sql');
  assert.equal(detectFormat(Buffer.from('hello world', 'utf8')), 'unknown');
  assert.equal(detectFormat(Buffer.alloc(0), true), 'directory');
});

test('저장소 안 경로는 거부 대상으로 판별된다', () => {
  assert.equal(isInsideRepo(path.join(ROOT, 'some', 'backup.dump')), true);
  assert.equal(isInsideRepo(path.join(os.tmpdir(), 'backup.dump')), false);
});

test('저장소 안에 있는 백업 파일은 검사를 거부한다', async () => {
  await assert.rejects(() => inspectBackup(path.join(ROOT, 'package.json')), /저장소 안/);
});

test('저장소 밖 custom 백업: 형식, 버전, 크기, SHA-256 을 계산한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qj-backup-'));
  try {
    const file = path.join(dir, 'synthetic.dump');
    const body = Buffer.concat([Buffer.from('PGDMP', 'latin1'), Buffer.from([1, 14, 0]), Buffer.alloc(64, 7)]);
    fs.writeFileSync(file, body);
    const info = await inspectBackup(file);
    assert.equal(info.format, 'custom');
    assert.deepEqual(info.archiveVersion, { major: 1, minor: 14, rev: 0 });
    assert.equal(info.sizeBytes, body.length);
    assert.equal(info.sha256, crypto.createHash('sha256').update(body).digest('hex'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
