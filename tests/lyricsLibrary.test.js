// 단위 테스트(DB 불필요, npm test 포함): 가사 검색 페이지의 순수 로직.
//  - js/lyricsSearch.js : 브라우저 전역 스크립트라서 fake window 로 로드해 검증한다.
//  - lib/lyricsSource.js: 가사 원본(txt) → 라이브러리 변환.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { splitSourceText, classifySourceFile, buildLibrary } from '../lib/lyricsSource.js';

const src = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '../js/lyricsSearch.js'),
  'utf8',
);
const win = {};
new Function('window', src)(win);
const LS = win.LyricsSearch;

const SONG = {
  id: 'sample',
  title: '샘플 Song',
  label: null,
  lyrics: '첫째 줄\n둘째 줄\n\n셋째 줄 Hello World\n넷째 줄\n다섯째 줄\n\n여섯째 줄',
};
const prepared = LS.prepareSong(SONG);

test('검색어: 공백을 뺀 2글자부터 검색하고 최대 길이는 제한하지 않는다', () => {
  assert.equal(LS.MIN_QUERY, 2);
  assert.equal(LS.isSearchable(''), false);
  assert.equal(LS.isSearchable('가'), false);
  assert.equal(LS.isSearchable(' 가 '), false);
  assert.equal(LS.isSearchable('가나'), true);
  assert.equal(LS.isSearchable('가'.repeat(500)), true);
  assert.equal(LS.searchSong(prepared, '줄'), null);
});

test('가사 검색: 공백·대소문자를 무시하고 찾은 줄의 원문 범위를 돌려준다', () => {
  const r = LS.searchSong(prepared, 'helloworld');
  assert.equal(r.title, null);
  assert.equal(r.hits.length, 1);
  const line = prepared.lines[r.hits[0].index];
  assert.deepEqual(LS.splitByRange(line.raw, r.hits[0].range), ['셋째 줄 ', 'Hello World', '']);
});

test('미리보기: 찾은 줄과 위아래 2줄(빈 줄 제외)', () => {
  const lines = LS.snippet(LS.searchSong(prepared, '셋째 줄'));
  assert.deepEqual(lines.map((l) => l.text), ['첫째 줄', '둘째 줄', '셋째 줄 Hello World', '넷째 줄', '다섯째 줄']);
  assert.deepEqual(lines.map((l) => l.match), [false, false, true, false, false]);
});

test('미리보기: 곡의 처음·끝에서는 있는 줄만 준다', () => {
  const first = LS.snippet(LS.searchSong(prepared, '첫째'));
  assert.deepEqual(first.map((l) => l.text), ['첫째 줄', '둘째 줄', '셋째 줄 Hello World']);
  const last = LS.snippet(LS.searchSong(prepared, '여섯째'));
  assert.deepEqual(last.map((l) => l.text), ['넷째 줄', '다섯째 줄', '여섯째 줄']);
});

test('제목 검색: 글자 그대로와 초성 모두 찾고, 가사에 없으면 첫 줄들을 미리보기로 준다', () => {
  const byText = LS.searchSong(prepared, '샘플song');
  assert.deepEqual(LS.splitByRange(SONG.title, byText.title), ['', '샘플 Song', '']);
  const byInitials = LS.searchSong(prepared, 'ㅅㅍ');
  assert.deepEqual(LS.splitByRange(SONG.title, byInitials.title), ['', '샘플', ' Song']);
  assert.equal(byInitials.hits.length, 0);
  assert.deepEqual(LS.snippet(byInitials).map((l) => l.text), ['첫째 줄', '둘째 줄', '셋째 줄 Hello World']);
});

test('초성은 가사에는 적용하지 않는다', () => {
  assert.equal(LS.searchSong(prepared, 'ㅊㅉ'), null);
});

test('전체 검색: 제목이 맞은 곡이 가사만 맞은 곡보다 앞에 온다', () => {
  const other = LS.prepareSong({ id: 'b', title: '다른 곡', label: null, lyrics: '여기에 샘플 이라는 말이 나온다' });
  const results = LS.search([other, prepared], '샘플');
  assert.deepEqual(results.map((r) => r.prepared.song.id), ['sample', 'b']);
});

test('일치 횟수: 같은 구절이 여러 줄에 있으면 모두 센다', () => {
  const r = LS.searchSong(prepared, '째 줄');
  assert.equal(r.hits.length, 6);
});

const SOURCE = [
  '가사 하나',
  '가사 둘',
  '',
  '중간에 혼자 있는 한 줄',
  '',
  '가사 셋',
  '',
  '',
  '첫 곡',
  '',
  '',
  '',
  '',
  '두 번째 곡 가사',
  '',
  '',
  '둘째 곡 (2018)',
  '',
].join('\r\n');

test('원본 나누기: 가사 → 빈 줄 → 제목 → 빈 줄 3개 이상(또는 파일 끝)', () => {
  const { songs, leftover } = splitSourceText(SOURCE);
  assert.deepEqual(songs.map((s) => s.rawTitle), ['첫 곡', '둘째 곡 (2018)']);
  assert.equal(songs[0].lyrics, '가사 하나\n가사 둘\n\n중간에 혼자 있는 한 줄\n\n가사 셋');
  assert.equal(songs[1].lyrics, '두 번째 곡 가사');
  assert.equal(leftover, '');
});

test('원본 나누기: 제목 없이 끝난 가사는 leftover 로 알려준다', () => {
  const { songs, leftover } = splitSourceText('가사\n\n\n제목\n\n\n\n제목 없는 가사 한 줄\n둘째 줄\n');
  assert.equal(songs.length, 1);
  assert.equal(leftover, '제목 없는 가사 한 줄\n둘째 줄');
});

test('파일 이름으로 종류를 정한다', () => {
  assert.deepEqual(classifySourceFile('커버_01.txt'), { type: 'cover', group: 'unreleased', album: null });
  assert.deepEqual(classifySourceFile('오리지널_앨범_어떤 앨범.txt'), { type: 'original', group: 'album', album: '어떤 앨범' });
  assert.deepEqual(classifySourceFile('오리지널_싱글_01.txt'), { type: 'original', group: 'single', album: null });
  assert.deepEqual(classifySourceFile('오리지널_미발매_02.txt'), { type: 'original', group: 'unreleased', album: null });
  assert.equal(classifySourceFile('가사.txt').type, null);
});

test('라이브러리: 연도 괄호는 버전 표시로, 제목의 일부인 괄호는 그대로 둔다', () => {
  const text = [
    '가사 A', '', '', '행복 (2023)', '', '', '', '',
    '가사 B', '', '', '행복 (2018)', '', '', '', '',
    '가사 C', '', '', 'Love Yourself(죽고 싶을 때)', '',
  ].join('\n');
  const { songs, problems } = buildLibrary([{ name: '커버_01.txt', text }]);
  assert.deepEqual(problems, []);
  assert.deepEqual(
    songs.map((s) => [s.id, s.title, s.label, s.type]),
    [
      ['행복#2023', '행복', '2023', 'cover'],
      ['행복#2018', '행복', '2018', 'cover'],
      ['loveyourself죽고싶을때', 'Love Yourself(죽고 싶을 때)', null, 'cover'],
    ],
  );
});

test('라이브러리: 같은 곡이 두 번 나오거나 파일 이름을 알 수 없으면 문제로 알린다', () => {
  const one = '가사\n\n\n같은 곡\n';
  const { songs, problems } = buildLibrary([
    { name: '커버_01.txt', text: one },
    { name: '커버_02.txt', text: '다른 가사\n\n\n같은  곡!\n' },
    { name: '메모.txt', text: '가사\n\n\n다른 곡\n' },
  ]);
  assert.equal(songs.length, 2);
  assert.equal(problems.length, 2);
  assert.match(problems.join('\n'), /겹칩니다/);
  assert.match(problems.join('\n'), /종류를 알 수 없습니다/);
});
