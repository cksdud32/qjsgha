// /공지사항 본문에서 "제목(https://주소)" 표기를 Discord 마크다운 링크 [제목](주소) 로 바꾼다.
//
// 규칙:
//  - 제목은 (여는 괄호 바로 앞) 같은 줄의 텍스트다. 공백을 포함할 수 있고, 앞뒤 공백은 다듬는다.
//    예) 자세히 보기(https://example.com) -> [자세히 보기](https://example.com)
//    결과는 Discord 마스크 링크다. 임베드 본문에서 뒤의 (주소) 는 사라지고, 제목("자세히 보기")
//    글자를 누르면 해당 주소로 이동한다.
//  - http:// 또는 https:// 로 시작하는 주소에만 적용한다. 일반 괄호 (문장) 은 건드리지 않는다.
//    예) 회의는 3시(15시)에 시작 -> 그대로
//  - 이미 [제목](주소) 형태인 마크다운 링크는 그대로 두고 중복 변환하지 않는다.
//  - 여러 줄, 한 줄에 여러 링크를 지원한다.
//  - URL 파싱에 실패하거나 호스트가 이상하면(점 없음 등) 원문을 그대로 둔다.
//  - 괄호 없이 그냥 주소만 있는 경우(https://example.com)는 손대지 않는다.
//    Discord 가 임베드 본문에서 맨 URL 을 자동으로 클릭 가능한 링크로 만들어 준다.
//
// 제목 문자 클래스에서 ( ) [ ] 줄바꿈을 제외하기 때문에, 바로 앞이 `]` 인 기존
// 마크다운 링크는 매칭 자체가 되지 않아 중복 변환이 방지된다.
//
// 제목-괄호-주소는 한 줄 안에 있어야 한다([^\S\n] = 줄바꿈을 뺀 공백만 허용).
// 그래서 "안내\n(https://x)" 처럼 제목과 주소가 다른 줄이면 변환하지 않는다.

const LINK_PATTERN = /([^()\[\]\n\s][^()\[\]\n]*?)[^\S\n]*\([^\S\n]*(https?:\/\/[^\s()]+?)[^\S\n]*\)/g;

function isValidHttpUrl(candidate) {
  let url;
  try {
    url = new URL(candidate);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  // localhost 를 제외하면 호스트에 점이 하나라도 있어야 실제 링크로 본다.
  return url.hostname === 'localhost' || url.hostname.includes('.');
}

export function linkifyAnnouncement(text) {
  if (typeof text !== 'string' || text === '') return text;

  return text.replace(LINK_PATTERN, (whole, rawTitle, url) => {
    const title = rawTitle.trim();
    if (!title) return whole; // 제목이 비면 원문 유지
    if (!isValidHttpUrl(url)) return whole; // 잘못된 URL 은 원문 유지
    return `[${title}](${url})`;
  });
}

export default linkifyAnnouncement;
