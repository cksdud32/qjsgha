// E2E 픽스처: qjsgha_e2e 전용. 실행 전 항상 리셋하여 시나리오끼리 데이터가 섞이지 않게 한다.
// 모든 값은 가상이다. 관리자 계정은 이 E2E DB 에만 존재하는 테스트 계정이다(운영과 무관).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const E2E_ADMIN = { username: 'e2e-admin', password: 'e2e-admin-pw' };
export const QUIZ = {
  easy: [
    { text: 'E2E 쉬움 문제 A', answer: 'apple' },
    { text: 'E2E 쉬움 문제 B', answer: 'banana' },
    { text: 'E2E 쉬움 문제 C', answer: 'cherry' },
  ],
  medium: [{ text: 'E2E 보통 문제 M', answer: 'kiwi' }],
};

const sha256 = (t) => crypto.createHash('sha256').update(t).digest('hex');

// 노래방 가사 키: 실제 lyrics.json 에 있는 첫 키를 써서 가사 모달이 열리게 한다.
function firstLyricsKey() {
  const lyrics = JSON.parse(fs.readFileSync(path.join(ROOT, 'html', 'lyrics.json'), 'utf8'));
  const keys = Array.isArray(lyrics) ? lyrics.map((x) => x.key ?? x.id).filter(Boolean) : Object.keys(lyrics);
  return keys[0];
}

export async function resetFixtures(client) {
  const { rows } = await client.query('SELECT current_database() AS db');
  if (rows[0].db !== 'qjsgha_e2e') throw new Error(`리셋 중단: E2E DB 가 아닙니다(${rows[0].db})`);

  await client.query(`TRUNCATE questions, quiz_ranking, ticketing_practice, concert, goods, notice,
      waiting_group, karaoke_number, pending_karaoke, discord_channels, site_config, "SuggestedQuestions",
      "AdminUsers", admin_logs RESTART IDENTITY`);

  await client.query(`UPDATE "difficulty" SET time_limit = CASE db_value
      WHEN 'easy' THEN 30 WHEN 'medium' THEN 2 WHEN 'hard' THEN 30 WHEN 'Hardcore' THEN 30 END`);

  const diffId = { easy: 1, medium: 2 };
  for (const [level, items] of Object.entries(QUIZ)) {
    for (const q of items) {
      await client.query('INSERT INTO questions (question_text, answer, difficulty_id) VALUES ($1, $2, $3)', [q.text, q.answer, diffId[level]]);
    }
  }

  await client.query('INSERT INTO "AdminUsers" (username, password) VALUES ($1, $2)', [E2E_ADMIN.username, sha256(E2E_ADMIN.password)]);

  await client.query(`INSERT INTO site_config (key, value) VALUES
      ('live_title', 'E2E 라이브'), ('live_date_label', 'E2E 날짜'), ('next_concert_date', '2099-01-01'),
      ('next_concert_time', '19:00'), ('goods_subtitle', 'E2E 굿즈'), ('goods_link_url', 'https://example.com/e2e'),
      ('goods_link_label', 'E2E 링크')`);

  const lyricsKey = firstLyricsKey();
  // number1 은 '버전1' 가사 키로도 쓰인다(js/ins.js). 가사 모달 시험을 위해 실제 lyrics.json 키를 넣는다.
  await client.query(`INSERT INTO karaoke_number (song_title, song_type, number1, lyrics_label)
      VALUES ('E2E 기존곡', '오리지널', $1, 'E2E 연도')`, [lyricsKey]);
  await client.query(`INSERT INTO pending_karaoke (track_title, tj_title, tj_artist, tj_number, nat_type, is_cover)
      VALUES ('E2E 대기곡', 'E2E TJ 제목', 'E2E 가수', 'E2E-900', 1, false)`);
  return { lyricsKey };
}
