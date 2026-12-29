// 가사 원본(가사원본/*.txt) → html/lyrics-all.json 변환.
//
// 사용법:
//   node scripts/lyrics/build-library.mjs            변환해서 html/lyrics-all.json 을 쓴다
//   node scripts/lyrics/build-library.mjs --check    파일은 쓰지 않고 확인 목록만 출력한다
//
// 파일·DB·네트워크 중 읽고 쓰는 것은 로컬 파일뿐이다. 원본 형식과 파일 이름 규칙은 lib/lyricsSource.js 참고.
// 문제가 하나라도 있으면(제목 없는 가사, 겹치는 곡 등) 파일을 쓰지 않고 종료 코드 1 로 끝난다.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLibrary } from '../../lib/lyricsSource.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SOURCE_DIR = path.join(ROOT, '가사원본');
const OUTPUT = path.join(ROOT, 'html', 'lyrics-all.json');
const checkOnly = process.argv.includes('--check');

if (!fs.existsSync(SOURCE_DIR)) {
  console.error(`가사 원본 폴더가 없습니다: ${SOURCE_DIR}`);
  process.exit(1);
}

const files = fs.readdirSync(SOURCE_DIR)
  .filter((name) => name.toLowerCase().endsWith('.txt'))
  .sort((a, b) => a.localeCompare(b, 'ko'))
  .map((name) => ({ name, text: fs.readFileSync(path.join(SOURCE_DIR, name), 'utf8') }));

const { songs, problems, report } = buildLibrary(files);

console.log('파일 | 제목 | 줄 수 | 가사 첫 줄');
for (const row of report) {
  const title = row.label ? `${row.title} (${row.label})` : row.title;
  console.log(`${row.file} | ${title} | ${row.lines} | ${row.firstLine}`);
}
console.log(`\n파일 ${files.length}개, 곡 ${songs.length}건`);

if (problems.length > 0) {
  console.error(`\n확인이 필요한 곳 ${problems.length}건:`);
  problems.forEach((p) => console.error(` - ${p}`));
  console.error('\n문제가 있어 html/lyrics-all.json 은 쓰지 않았습니다.');
  process.exit(1);
}

if (checkOnly) {
  console.log('--check: 파일은 쓰지 않았습니다.');
} else {
  fs.writeFileSync(OUTPUT, JSON.stringify(songs, null, 1) + '\n', 'utf8');
  console.log(`저장: ${path.relative(ROOT, OUTPUT)}`);
}
