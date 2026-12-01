// 스키마 스냅샷 비교 로직 테스트 (합성 데이터, DB 불필요).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareSnapshots, bodyHash, formatReport } from '../scripts/local/schema-diff-core.mjs';

const base = () => ({
  tables: [{ name: 'concert' }, { name: 'notice' }],
  columns: [
    { table: 'concert', name: 'name', type: 'text', nullable: true, default: null },
    { table: 'concert', name: 'event_date', type: 'date', nullable: true, default: null },
    { table: 'notice', name: 'id', type: 'integer', nullable: false, default: "nextval('notice_id_seq')" },
  ],
  constraints: [{ table: 'notice', name: 'notice_pkey', definition: 'PRIMARY KEY (id)' }],
  indexes: [{ name: 'notice_pkey', definition: 'CREATE UNIQUE INDEX notice_pkey ON public.notice USING btree (id)' }],
  triggers: [],
  functions: [{ signature: 'touch()', bodyHash: 'abc' }],
  sequences: [{ name: 'notice_id_seq', start: '1', increment: '1' }],
  migrations: ['prisma/manual/0001.sql'],
});

test('같은 스냅샷끼리는 차이가 없다', () => {
  const r = compareSnapshots(base(), base());
  assert.equal(r.equal, true);
  assert.equal(r.count, 0);
});

test('누락 테이블과 누락 컬럼을 MISSING 으로 찾는다', () => {
  const actual = base();
  actual.tables = actual.tables.filter((t) => t.name !== 'notice');
  actual.columns = actual.columns.filter((c) => !(c.table === 'concert' && c.name === 'event_date'));
  const r = compareSnapshots(base(), actual);
  assert.equal(r.equal, false);
  assert.ok(r.findings.some((f) => f.severity === 'MISSING' && f.kind === 'table' && f.key === 'notice'));
  assert.ok(r.findings.some((f) => f.severity === 'MISSING' && f.kind === 'column' && f.key === 'concert.event_date'));
});

test('컬럼 타입·NULL 허용·기본값 차이를 DIFFERENT 로 찾는다', () => {
  const actual = base();
  actual.columns[0] = { ...actual.columns[0], type: 'character varying(100)' };
  actual.columns[2] = { ...actual.columns[2], default: null };
  const r = compareSnapshots(base(), actual);
  const diffs = r.findings.filter((f) => f.severity === 'DIFFERENT' && f.kind === 'column');
  assert.equal(diffs.length, 2);
  assert.ok(diffs.some((d) => d.key === 'concert.name' && d.actual.includes('character varying')));
});

test('제약조건·인덱스·함수 본문 차이를 찾는다', () => {
  const actual = base();
  actual.constraints = [];
  actual.functions = [{ signature: 'touch()', bodyHash: 'changed' }];
  const r = compareSnapshots(base(), actual);
  assert.ok(r.findings.some((f) => f.kind === 'constraint' && f.severity === 'MISSING'));
  assert.ok(r.findings.some((f) => f.kind === 'function' && f.severity === 'DIFFERENT'));
});

test('기준에 없고 비교 대상에만 있는 항목은 EXTRA 로 찾는다', () => {
  const actual = base();
  actual.tables.push({ name: 'local_only' });
  const r = compareSnapshots(base(), actual);
  assert.ok(r.findings.some((f) => f.severity === 'EXTRA' && f.key === 'local_only'));
});

test('마이그레이션 기록 차이를 찾는다', () => {
  const actual = base();
  actual.migrations = [];
  const r = compareSnapshots(base(), actual);
  assert.ok(r.findings.some((f) => f.kind === 'migration' && f.severity === 'MISSING'));
});

test('함수 본문 해시는 같은 입력에 같고 다른 입력에 다르다', () => {
  assert.equal(bodyHash('BEGIN RETURN 1; END'), bodyHash('BEGIN RETURN 1; END'));
  assert.notEqual(bodyHash('BEGIN RETURN 1; END'), bodyHash('BEGIN RETURN 2; END'));
});

test('보고서는 요약과 항목을 포함한다', () => {
  const actual = base();
  actual.tables = [];
  const text = formatReport(compareSnapshots(base(), actual), { expected: 'ref.json', actual: 'other.json' });
  assert.match(text, /ref\.json 대비 other\.json/);
  assert.match(text, /MISSING:table/);
  assert.match(text, /\[MISSING\] table concert/);
});
