import crypto from 'node:crypto';

// Vercel Cron 전용 인증. Authorization: Bearer <CRON_SECRET> 을 확인한다.
//
// CRON_SECRET 이 설정돼 있지 않으면 무조건 거부한다.
// (설정 안 됐을 때 `Bearer ${process.env.CRON_SECRET}` 이 문자열 "Bearer undefined" 가 되어
//  Authorization: Bearer undefined 로 우회되던 문제를 막는다.)
//
// 비교는 crypto.timingSafeEqual 로 상수 시간에 한다.
export function isAuthorizedCron(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const provided = request?.headers?.authorization ?? '';
  const expected = `Bearer ${secret}`;

  const a = Buffer.from(String(provided));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default isAuthorizedCron;
