// 사이트 공개 주소 설정.
//
// Discord 알림 메시지 링크 등에 쓰는 사이트 기준 주소다.
// SITE_BASE_URL 을 설정하지 않으면 기존 운영 도메인을 그대로 쓴다(운영 동작 변경 없음).
// 로컬 실행 시에는 SITE_BASE_URL=http://127.0.0.1:3000 처럼 지정한다.

const DEFAULT_SITE_BASE_URL = 'https://dear-hyeonjun.vercel.app';

export function getSiteBaseUrl(env = process.env) {
  const raw = String(env.SITE_BASE_URL || '').trim();
  const base = raw || DEFAULT_SITE_BASE_URL;
  return base.replace(/\/+$/, '');
}

export const SITE_BASE_URL = getSiteBaseUrl();
