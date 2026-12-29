// 가사 원본(txt) → 가사 라이브러리(JSON) 변환의 순수 로직.
// scripts/lyrics/build-library.mjs 가 사용한다. 파일·DB 는 다루지 않는다.
//
// 원본 파일 형식 (한 파일에 여러 곡):
//     가사 여러 줄
//     (빈 줄)
//     곡 제목 한 줄
//     (빈 줄 3개 이상 또는 파일 끝)
//     다음 곡 가사 ...
// 제목은 "앞 줄이 비어 있고, 뒤로 빈 줄이 3개 이상(또는 파일 끝)인 한 줄"로 판정한다.
// 가사 안에서는 빈 줄을 2개까지만 쓴다.
//
// 파일 이름으로 종류를 정한다:
//     커버_01.txt              → 커버곡
//     오리지널_앨범_이름.txt    → 오리지널, 앨범 "이름"
//     오리지널_싱글_01.txt      → 오리지널, 싱글로만 나온 곡
//     오리지널_미발매_01.txt    → 오리지널, 미발매 곡

import { normalizeKaraokeTitle } from './karaokeKey.js';

const TITLE_GAP = 3; // 제목 뒤에 와야 하는 빈 줄 수

function cleanLines(text) {
  return String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[\u200B-\u200D\uFEFF]/g, '').trim());
}

function trimBlankEdges(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start]) start++;
  while (end > start && !lines[end - 1]) end--;
  return lines.slice(start, end);
}

// 원본 한 파일을 곡 단위로 나눈다.
//   songs    : [{ rawTitle, lyrics, titleLine(1부터) }]
//   leftover : 마지막 제목 뒤에 남은 가사(제목이 없어 곡으로 만들지 못한 부분). 없으면 ''.
export function splitSourceText(text) {
  const lines = cleanLines(text);
  const songs = [];
  let buffer = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const blankBefore = i > 0 && !lines[i - 1];
    const rest = lines.slice(i + 1);
    const restAllBlank = rest.every((l) => !l);
    const gapAfter = rest.length >= TITLE_GAP && rest.slice(0, TITLE_GAP).every((l) => !l);
    const body = trimBlankEdges(buffer);

    if (line && blankBefore && body.length > 0 && (restAllBlank || gapAfter)) {
      songs.push({ rawTitle: line, lyrics: body.join('\n'), titleLine: i + 1 });
      buffer = [];
    } else {
      buffer.push(line);
    }
  }

  return { songs, leftover: trimBlankEdges(buffer).join('\n') };
}

// 파일 이름 → 종류.  type: 'cover' | 'original' | null(알 수 없음)
export function classifySourceFile(fileName) {
  const base = String(fileName).replace(/\.txt$/i, '');
  const parts = base.split('_');
  if (parts[0] === '커버') return { type: 'cover', group: 'unreleased', album: null };
  if (parts[0] === '오리지널') {
    if (parts[1] === '앨범') return { type: 'original', group: 'album', album: parts.slice(2).join('_').trim() || null };
    if (parts[1] === '싱글') return { type: 'original', group: 'single', album: null };
    if (parts[1] === '미발매') return { type: 'original', group: 'unreleased', album: null };
  }
  return { type: null, group: null, album: null };
}

// "행복 (2018)" → { title: '행복', label: '2018' }
// 뒤 괄호를 버전 표시로 보는 경우: 4자리 연도이거나, 같은 제목의 곡이 둘 이상일 때.
// "Love Yourself(죽고 싶을 때)" 처럼 제목의 일부인 괄호는 건드리지 않는다.
function splitLabel(rawTitle, baseCounts) {
  const m = /^(.*\S)\s+\(([^()]+)\)$/.exec(rawTitle);
  if (!m) return { title: rawTitle, label: null };
  const [, base, label] = m;
  const isYear = /^\d{4}$/.test(label);
  const shared = (baseCounts.get(normalizeKaraokeTitle(base)) || 0) >= 2;
  return (isYear || shared) ? { title: base, label } : { title: rawTitle, label: null };
}

// 여러 파일을 합쳐 라이브러리를 만든다.
//   files : [{ name, text }]
//   결과  : { songs: [{ id, title, label, type, group, album, lyrics }], problems: [문자열], report: [{ file, title, label, lines, firstLine }] }
// id 는 곡명 정규화 키(lib/karaokeKey.js) + 버전 표시. 노래방 곡과 연결할 때 기준으로 쓴다.
export function buildLibrary(files) {
  const problems = [];
  const parsed = [];

  for (const file of files) {
    const kind = classifySourceFile(file.name);
    if (!kind.type) problems.push(`${file.name}: 파일 이름으로 종류를 알 수 없습니다 (커버_ / 오리지널_앨범_ / 오리지널_싱글_ / 오리지널_미발매_).`);
    const { songs, leftover } = splitSourceText(file.text);
    if (songs.length === 0) problems.push(`${file.name}: 곡을 하나도 찾지 못했습니다.`);
    if (leftover) problems.push(`${file.name}: 마지막 부분에 제목 없는 가사가 남았습니다 ("${leftover.split('\n')[0]}" …).`);
    songs.forEach((song, order) => parsed.push({ ...song, file: file.name, order, kind }));
  }

  const baseCounts = new Map();
  for (const song of parsed) {
    const m = /^(.*\S)\s+\(([^()]+)\)$/.exec(song.rawTitle);
    const key = normalizeKaraokeTitle(m ? m[1] : song.rawTitle);
    baseCounts.set(key, (baseCounts.get(key) || 0) + 1);
  }

  const songs = [];
  const report = [];
  const seen = new Map();
  for (const song of parsed) {
    const { title, label } = splitLabel(song.rawTitle, baseCounts);
    const key = normalizeKaraokeTitle(title);
    if (!key) {
      problems.push(`${song.file}:${song.titleLine} 제목 "${song.rawTitle}" 에 한글·일본어·영문·숫자가 없습니다.`);
      continue;
    }
    const id = label ? `${key}#${normalizeKaraokeTitle(label) || label}` : key;
    if (seen.has(id)) {
      problems.push(`${song.file}:${song.titleLine} "${song.rawTitle}" 는 ${seen.get(id)} 의 곡과 겹칩니다. 버전이 다르면 제목 옆에 (구분) 을 붙여 주세요.`);
      continue;
    }
    seen.set(id, `${song.file}:${song.titleLine}`);

    const lyricLines = song.lyrics.split('\n');
    songs.push({
      id,
      title,
      label,
      type: song.kind.type,
      group: song.kind.group,
      album: song.kind.album,
      lyrics: song.lyrics,
    });
    report.push({ file: song.file, title, label, lines: lyricLines.length, firstLine: lyricLines[0] });
  }

  return { songs, problems, report };
}
