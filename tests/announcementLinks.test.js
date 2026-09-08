// 단위 테스트(DB 불필요, npm test 포함): lib/announcementLinks.js linkifyAnnouncement.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkifyAnnouncement } from '../lib/announcementLinks.js';

test('한글·공백 제목: 제목(https://주소) -> [제목](주소) (뒤의 주소는 사라지고 제목이 클릭 링크)', () => {
  assert.equal(
    linkifyAnnouncement('자세히 보기(https://example.com)'),
    '[자세히 보기](https://example.com)'
  );
  assert.equal(
    linkifyAnnouncement('공지 자세히 보기(https://example.com)'),
    '[공지 자세히 보기](https://example.com)'
  );
  // 변환 후에는 "제목(https://..." 라는 날것 형태가 남지 않는다(모두 [제목](주소) 로 감쌈).
  assert.ok(!/보기\(https:\/\//.test(linkifyAnnouncement('자세히 보기(https://example.com)')));
});

test('제목 앞뒤 공백은 다듬고, 앞의 들여쓰기는 보존한다', () => {
  assert.equal(
    linkifyAnnouncement('  자세히   (https://example.com)  '),
    '  [자세히](https://example.com)  '
  );
});

test('http 도 지원', () => {
  assert.equal(
    linkifyAnnouncement('여기(http://example.org/path?a=1)'),
    '[여기](http://example.org/path?a=1)'
  );
});

test('여러 링크 + 줄바꿈', () => {
  const input = '첫 링크(https://a.com)\n둘째 링크(https://b.org/x)\n끝';
  assert.equal(
    linkifyAnnouncement(input),
    '[첫 링크](https://a.com)\n[둘째 링크](https://b.org/x)\n끝'
  );
});

test('한 줄에 링크 두 개 (연결어 없이 붙여 쓰면 제목만 깔끔히)', () => {
  assert.equal(
    linkifyAnnouncement('공식(https://a.com) 블로그(https://b.com)'),
    '[공식](https://a.com) [블로그](https://b.com)'
  );
});

test('괄호 앞 텍스트 전체가 제목이므로 링크 사이 연결어는 뒤 링크 제목에 포함된다(의도된 동작)', () => {
  assert.equal(
    linkifyAnnouncement('앞 링크(https://a.com) 및 뒤 링크(https://b.com)'),
    '[앞 링크](https://a.com) [및 뒤 링크](https://b.com)'
  );
});

test('기존 Markdown 링크 [제목](주소)는 그대로 두고 중복 변환하지 않는다', () => {
  const input = '[이미 링크](https://example.com)';
  assert.equal(linkifyAnnouncement(input), input);
});

test('기존 Markdown + 새 링크 혼합 (공백 포함 제목 유지)', () => {
  assert.equal(
    linkifyAnnouncement('공지 [원문](https://a.com) 참고 자료(https://b.com)'),
    '공지 [원문](https://a.com) [참고 자료](https://b.com)'
  );
});

test('일반 괄호 문장은 건드리지 않는다 (URL 아님)', () => {
  for (const s of [
    '회의는 3시(15시)에 시작합니다',
    '참고(주의사항 있음)',
    '가격은 만원(부가세 별도)',
    '사이트(www.example.com) 참고',        // http(s):// 아님
    '메모(see below)',
  ]) {
    assert.equal(linkifyAnnouncement(s), s);
  }
});

test('잘못된 URL 은 원문을 유지한다', () => {
  for (const s of [
    '링크(https://)',
    '링크(http://)',
    '링크(https:// example.com)',
    '링크(https://[bad)',
    '링크(http://조금)',          // 호스트에 점 없음
    '링크(ftp://example.com)',    // http(s) 아님
  ]) {
    assert.equal(linkifyAnnouncement(s), s);
  }
});

test('괄호 없이 그냥 주소만 있으면 손대지 않는다 (Discord 가 자동 링크)', () => {
  for (const s of [
    'https://example.com',
    '여기 확인 https://example.com/path 하세요',
    '자세한 내용:\nhttps://example.com\n감사합니다',
  ]) {
    assert.equal(linkifyAnnouncement(s), s);
  }
});

test('괄호 안에 주소만(제목 없음) 있으면 변환하지 않는다', () => {
  // 앞에 제목이 없으므로 그대로 둔다. 괄호 안 URL 은 Discord 가 자동 링크한다.
  assert.equal(linkifyAnnouncement('(https://example.com)'), '(https://example.com)');
  assert.equal(linkifyAnnouncement('안내\n(https://example.com)'), '안내\n(https://example.com)');
});

test('빈 값·비문자열은 그대로 반환', () => {
  assert.equal(linkifyAnnouncement(''), '');
  assert.equal(linkifyAnnouncement(null), null);
  assert.equal(linkifyAnnouncement(undefined), undefined);
});

test('localhost 는 점이 없어도 허용', () => {
  assert.equal(
    linkifyAnnouncement('테스트(http://localhost:3000/x)'),
    '[테스트](http://localhost:3000/x)'
  );
});

test('괄호 안 URL 앞뒤 공백은 허용하고 다듬는다', () => {
  assert.equal(
    linkifyAnnouncement('제목(  https://example.com  )'),
    '[제목](https://example.com)'
  );
});
