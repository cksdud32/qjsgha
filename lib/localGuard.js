// 로컬 실행 모드 안전장치.
//
// APP_ENV=local 로 실행하면 다음을 강제한다.
//   - DB 연결은 DATABASE_URL 하나만 사용한다 (POSTGRES_URL / PRISMA_DATABASE_URL 은 무시).
//   - DATABASE_URL 의 host 는 반드시 로컬(localhost / 127.0.0.1 / ::1) 이어야 한다.
//
// APP_ENV 가 없으면(운영 Vercel 포함) 이 모듈은 아무것도 바꾸지 않는다.

export const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

// 운영 연결 문자열이 들어 있을 수 있는 레거시 별칭.
export const REMOTE_ALIAS_ENV_NAMES = ['POSTGRES_URL', 'PRISMA_DATABASE_URL'];

export function isLocalAppEnv(env = process.env) {
  return String(env.APP_ENV || '').trim().toLowerCase() === 'local';
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^\[|\]$/g, '');
  } catch {
    return null;
  }
}

export function isLocalHost(host) {
  return typeof host === 'string' && LOCAL_HOSTS.has(host);
}

// 로컬 DB 연결 문자열이 로컬 host 를 가리키는지 검사한다. 아니면 Error 를 던진다.
// 메시지에는 host 와 db 이름만 담고, 자격증명은 절대 넣지 않는다.
export function assertLocalDatabaseUrl(url, label = 'DATABASE_URL') {
  if (!url) {
    throw new Error(`[local-guard] ${label} 이 없습니다. 로컬 DB 주소를 설정하세요.`);
  }
  const host = hostOf(url);
  if (host === null) {
    throw new Error(`[local-guard] ${label} 을 URL 로 파싱할 수 없습니다.`);
  }
  if (!isLocalHost(host)) {
    throw new Error(`[local-guard] ${label} 의 host(${host})가 로컬이 아닙니다. 연결을 거부합니다.`);
  }
  return url;
}

// 로컬 모드에서 레거시 운영 별칭이 설정돼 있으면 경고용 목록을 돌려준다(값은 노출하지 않음).
export function remoteAliasNamesPresent(env = process.env) {
  return REMOTE_ALIAS_ENV_NAMES.filter((name) => Boolean(env[name]));
}
