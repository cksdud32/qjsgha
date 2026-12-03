// 노래방 곡 중복 판정 키.
//
// 같은 곡으로 보는 기준: 소문자로 바꾼 뒤 한글·일본어(히라가나, 가타카나, 한자)·영문 소문자·숫자만 남긴다.
// 공백과 기호는 무시한다. 일본어 범위를 빼면 일본어 곡명이 모두 빈 키가 되어 서로 다른 곡이 막히므로 반드시 포함한다.
//
// 이 정규식은 SQL(lib/karaokeInsert.js, 운영 유일 인덱스 0003)과 같아야 한다.
// 같은지는 tests/karaokeKey.test.js 가 DB 에서 직접 비교해서 확인한다.

export const KARAOKE_KEY_CHARS = 'a-z0-9\\u3041-\\u309F\\u30A0-\\u30FF\\u4E00-\\u9FFF\\uAC00-\\uD7A3';

// PostgreSQL 정규식 (단일 인용부호 안에서 사용). 리터럴 문자는 그대로 둔다.
export const KARAOKE_KEY_SQL_CLASS = '[^a-z0-9ぁ-ゟ゠-ヿ一-鿿가-힣]';

export function normalizeKaraokeTitle(title) {
  return String(title ?? '')
    .toLowerCase()
    .replace(new RegExp(`[^${KARAOKE_KEY_CHARS}]`, 'g'), '');
}
