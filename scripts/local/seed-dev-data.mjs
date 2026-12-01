// 로컬 개발 DB 샘플 데이터 (전부 가상의 내용).
//
// - 운영 데이터를 복사하지 않는다. 모든 제목·문구·곡명은 개발 확인용 가짜 값이다.
// - 테이블이 이미 비어 있지 않으면 그 테이블은 건드리지 않는다(재실행 안전).
// - 대상은 로컬 DATABASE_URL 뿐이며, 원격이면 연결 전에 중단한다.
//
// 사용법: npm run local:seed   (dev-db 가 실행 중이어야 함)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const pg = require('pg');
const dotenv = require('dotenv');
dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });

const { assertLocalDatabaseUrl } = await import(pathToFileURL(path.join(ROOT, 'lib/localGuard.js')).href);
const url = assertLocalDatabaseUrl(process.env.DATABASE_URL, 'DATABASE_URL');

// 샘플 정의: table, 비었는지 확인, 넣을 SQL 목록
const SAMPLES = [
  {
    table: 'site_config',
    rows: [
      ['live_title', '샘플 라이브 (개발용)'],
      ['live_date_label', '2099.01.01 (샘플)'],
      ['next_concert_date', '2099-01-01'],
      ['next_concert_time', '19:00'],
      ['goods_subtitle', '샘플 굿즈 안내'],
      ['goods_link_url', 'https://example.com/sample-goods'],
      ['goods_link_label', '샘플 링크'],
    ],
    insert: 'INSERT INTO site_config (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
  },
  {
    table: 'concert',
    rows: [
      ['샘플 콘서트 A', '2099-01-01', '샘플 날짜 A', '예매 예정'],
      ['샘플 콘서트 B', '2099-02-01', '샘플 날짜 B', '예매 예정'],
    ],
    insert: 'INSERT INTO concert (name, event_date, date_label, status) VALUES ($1, $2, $3, $4)',
  },
  {
    table: 'goods',
    rows: [
      ['샘플 굿즈 1', 1, '10000', '{"1":10000}'],
      ['샘플 굿즈 2', 2, '15000', '{"2":15000}'],
    ],
    insert: 'INSERT INTO goods (goods_name, concert_ref, price, price_data) VALUES ($1, $2, $3, $4::jsonb)',
  },
  {
    table: 'notice',
    // 공지 유형은 js/inf.js buildNotices 의 허용 목록(안내·주의·환불·추가정보·대기안내·대기참고)과 같아야 화면에 보인다.
    rows: [['안내', '샘플 공지입니다 (개발용).', '']],
    insert: 'INSERT INTO notice (type, content, source) VALUES ($1, $2, $3)',
  },
  {
    table: 'waiting_group',
    rows: [['샘플 A그룹', 1, '2099-01-01 10:00', '2099-01-01 12:00', 1]],
    insert: 'INSERT INTO waiting_group (group_name, concert_ref, wait_start, entry_start, sort_order) VALUES ($1, $2, $3, $4, $5)',
  },
  {
    table: 'karaoke_number',
    rows: [
      ['샘플 곡 A', '오리지널', '10001', null, 'sample_a', '샘플 가사 A', null],
      ['샘플 곡 B', '한국 커버곡', '10002', null, 'sample_b', '샘플 가사 B', null],
      ['샘플 곡 C', '일본 커버곡1', '10003', '10004', 'sample_c', '샘플 가사 C', '샘플 가사 C2'],
    ],
    insert: 'INSERT INTO karaoke_number (song_title, song_type, number1, number2, lyrics_key1, lyrics_label, lyrics_label2) VALUES ($1,$2,$3,$4,$5,$6,$7)',
  },
  {
    table: 'questions',
    rows: [
      ['샘플 문제 1 (쉬움)', '샘플 답 1', 1],
      ['샘플 문제 2 (보통)', '샘플 답 2', 2],
      ['샘플 문제 3 (어려움)', '샘플 답 3', 3],
    ],
    insert: 'INSERT INTO questions (question_text, answer, difficulty_id) VALUES ($1, $2, $3)',
  },
  {
    table: 'SuggestedQuestions',
    rows: [['샘플 제안자', '샘플 제안 문제', '샘플 제안 답', 1]],
    insert: 'INSERT INTO "SuggestedQuestions" (name, question_text, answer, difficulty_id) VALUES ($1, $2, $3, $4)',
  },
  {
    table: 'quiz_ranking',
    rows: [['샘플A', 80, 1], ['샘플B', 60, 2]],
    insert: 'INSERT INTO "quiz_ranking" (name, score, difficulty_id) VALUES ($1, $2, $3)',
  },
  {
    table: 'ticketing_practice',
    rows: [['샘플A', 12345], ['샘플B', 23456], ['샘플C', 34567]],
    insert: 'INSERT INTO ticketing_practice (name, stopwatch) VALUES ($1, $2)',
  },
  {
    table: 'pending_karaoke',
    rows: [['샘플 대기 곡', '샘플 대기 곡 (TJ)', '샘플 가수', '10005', 1, false]],
    insert: 'INSERT INTO pending_karaoke (track_title, tj_title, tj_artist, tj_number, nat_type, is_cover) VALUES ($1,$2,$3,$4,$5,$6)',
  },
];

const client = new pg.Client({ connectionString: url, ssl: false });
await client.connect();
try {
  // 난이도 제한 시간(샘플). difficulty 는 이미 기준 행이 있다.
  await client.query(`UPDATE "difficulty" SET time_limit = CASE db_value
      WHEN 'easy' THEN 30 WHEN 'medium' THEN 20 WHEN 'hard' THEN 15 WHEN 'Hardcore' THEN 10 ELSE time_limit END
    WHERE time_limit IS NULL`);

  for (const s of SAMPLES) {
    const { rows } = await client.query(`SELECT count(*)::int AS n FROM "${s.table}"`);
    if (rows[0].n > 0) {
      console.log(`[seed] 건너뜀(이미 데이터 있음): ${s.table} (${rows[0].n}행)`);
      continue;
    }
    await client.query('BEGIN');
    try {
      for (const r of s.rows) await client.query(s.insert, r);
      await client.query('COMMIT');
      console.log(`[seed] 입력: ${s.table} ${s.rows.length}행`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw new Error(`${s.table} 입력 실패(롤백함): ${error.message}`);
    }
  }
  console.log('[seed] 완료 (샘플 데이터는 전부 가상의 값입니다)');
} finally {
  await client.end();
}
