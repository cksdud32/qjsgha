// 노래방 곡 등록의 단일 진입점. 모든 등록·수정 경로가 이 파일을 거치게 해서 중복 정책을 하나로 맞춘다.
//
// 처리 순서 (한 트랜잭션):
//   1) 같은 중복 키에 대해 트랜잭션 잠금 (동시 등록 직렬화)
//   2) 같은 키의 곡이 있는지 확인
//   3) 없으면 INSERT, 있으면 KaraokeDuplicateError
// 마지막 방어선은 DB 유일 인덱스(마이그레이션 0003)이며, 충돌은 23505 로 받아 같은 오류로 바꾼다.

import { pool } from './db.js';
import { normalizeKaraokeTitle, KARAOKE_KEY_SQL_CLASS } from './karaokeKey.js';

export class KaraokeDuplicateError extends Error {
  constructor(songTitle, existingId) {
    super(`이미 등록된 곡입니다: ${songTitle}`);
    this.name = 'KaraokeDuplicateError';
    this.code = 'KARAOKE_DUPLICATE';
    this.status = 409;
    this.existingId = existingId;
  }
}

// 추가로 넣을 수 있는 열 (화이트리스트). 임의 열 이름은 받지 않는다.
const EXTRA_COLUMNS = ['lyrics_key1', 'lyrics_label', 'lyrics_label2'];

async function findByKey(client, key, excludeId = null) {
  const params = [KARAOKE_KEY_SQL_CLASS, key];
  let sql = `SELECT id, song_title FROM karaoke_number
             WHERE regexp_replace(lower(song_title), $1, '', 'g') = $2`;
  if (excludeId !== null) {
    params.push(excludeId);
    sql += ' AND id <> $3';
  }
  sql += ' LIMIT 1';
  const { rows } = await client.query(sql, params);
  return rows[0] ?? null;
}

// 수정 경로용: 제목을 바꿀 때 자기 자신을 제외하고 같은 키가 있는지 확인한다.
export async function findKaraokeDuplicate(client, songTitle, excludeId = null) {
  const key = normalizeKaraokeTitle(songTitle);
  if (!key) return null;
  return findByKey(client, key, excludeId);
}

// 새 곡 등록. 성공하면 새 id 를 돌려준다. 중복이면 KaraokeDuplicateError.
export async function insertKaraokeIfAbsent({ songTitle, songType, number1, number2 = null, extra = {} }) {
  const key = normalizeKaraokeTitle(songTitle);
  if (!key) {
    const error = new Error('곡 제목에 한글·일본어·영문·숫자가 없습니다.');
    error.status = 400;
    throw error;
  }

  const columns = ['song_title', 'song_type', 'number1', 'number2'];
  const values = [songTitle, songType, number1, number2];
  for (const col of EXTRA_COLUMNS) {
    if (extra[col] !== undefined) {
      columns.push(col);
      values.push(extra[col] || null);
    }
  }
  const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`karaoke:${key}`]);
    const existing = await findByKey(client, key);
    if (existing) {
      await client.query('ROLLBACK');
      throw new KaraokeDuplicateError(songTitle, existing.id);
    }
    const { rows } = await client.query(
      `INSERT INTO karaoke_number (${columns.join(', ')}) VALUES (${placeholders}) RETURNING id`,
      values
    );
    await client.query('COMMIT');
    return rows[0].id;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error instanceof KaraokeDuplicateError) throw error;
    if (error?.code === '23505') {
      // 유일 인덱스(0003)가 최종 방어. 동시에 들어온 같은 곡도 같은 오류로 받는다.
      throw new KaraokeDuplicateError(songTitle, null);
    }
    throw error;
  } finally {
    client.release();
  }
}
