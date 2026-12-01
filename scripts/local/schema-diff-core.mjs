// 스키마 스냅샷 비교 (순수 함수, DB 불필요).
//
// 스냅샷은 DB 에서 읽은 구조를 정규화한 JSON 이다. 두 스냅샷을 비교해 차이를 항목별로 보고한다.
//   - 누락 테이블, 누락 컬럼, 타입·NULL·기본값 차이
//   - 제약조건(PK/UNIQUE/FK/CHECK), 인덱스, 트리거, 함수, 시퀀스 차이
// 운영 스키마는 읽기 전용 덤프를 같은 형식으로 저장해 비교한다. 이 모듈은 운영에 접속하지 않는다.

import crypto from 'node:crypto';

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);

// 정규화된 항목 목록: [{ kind, key, value }]
export function flattenSnapshot(snap) {
  const items = [];
  for (const t of snap.tables ?? []) items.push({ kind: 'table', key: t.name, value: '' });
  for (const c of snap.columns ?? []) {
    items.push({
      kind: 'column',
      key: `${c.table}.${c.name}`,
      value: `type=${c.type}; nullable=${c.nullable}; default=${c.default ?? ''}`,
    });
  }
  for (const k of snap.constraints ?? []) items.push({ kind: 'constraint', key: `${k.table}.${k.name}`, value: k.definition });
  for (const i of snap.indexes ?? []) items.push({ kind: 'index', key: i.name, value: i.definition });
  for (const t of snap.triggers ?? []) items.push({ kind: 'trigger', key: `${t.table}.${t.name}`, value: t.definition });
  for (const f of snap.functions ?? []) items.push({ kind: 'function', key: f.signature, value: f.bodyHash });
  for (const s of snap.sequences ?? []) items.push({ kind: 'sequence', key: s.name, value: `start=${s.start}; increment=${s.increment}` });
  for (const m of snap.migrations ?? []) items.push({ kind: 'migration', key: m, value: '' });
  return items;
}

// 두 스냅샷을 비교한다. 결과는 항목별 목록과 요약이다.
export function compareSnapshots(expected, actual) {
  const a = new Map(flattenSnapshot(expected).map((i) => [`${i.kind}:${i.key}`, i]));
  const b = new Map(flattenSnapshot(actual).map((i) => [`${i.kind}:${i.key}`, i]));
  const findings = [];

  for (const [id, item] of a) {
    if (!b.has(id)) {
      findings.push({ severity: 'MISSING', kind: item.kind, key: item.key, expected: item.value, actual: null });
    } else if (b.get(id).value !== item.value) {
      findings.push({ severity: 'DIFFERENT', kind: item.kind, key: item.key, expected: item.value, actual: b.get(id).value });
    }
  }
  for (const [id, item] of b) {
    if (!a.has(id)) findings.push({ severity: 'EXTRA', kind: item.kind, key: item.key, expected: null, actual: item.value });
  }

  const summary = {};
  for (const f of findings) summary[`${f.severity}:${f.kind}`] = (summary[`${f.severity}:${f.kind}`] || 0) + 1;
  return { equal: findings.length === 0, count: findings.length, summary, findings };
}

// 함수 본문은 길므로 해시만 비교한다.
export function bodyHash(source) {
  return sha(String(source ?? ''));
}

// 정렬된 결과를 사람이 읽는 줄로 만든다.
export function formatReport(result, labels = { expected: 'A', actual: 'B' }) {
  const lines = [];
  lines.push(`기준 ${labels.expected} 대비 ${labels.actual}: ${result.equal ? '차이 없음' : `${result.count}개 차이`}`);
  for (const [k, n] of Object.entries(result.summary).sort()) lines.push(`  ${k}: ${n}`);
  for (const f of result.findings.slice(0, 200)) {
    lines.push(`- [${f.severity}] ${f.kind} ${f.key}`);
    if (f.expected !== null) lines.push(`    ${labels.expected}: ${f.expected}`);
    if (f.actual !== null) lines.push(`    ${labels.actual}: ${f.actual}`);
  }
  if (result.findings.length > 200) lines.push(`... 외 ${result.findings.length - 200}개`);
  return lines.join('\n');
}
