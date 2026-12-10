# 로컬 실행 가이드

팬사이트를 `localhost`에서 독립적으로 실행합니다. 운영 Vercel 사이트와 운영 DB에는 접속하지 않습니다.

## 구성

| 구성 요소 | 위치 / 주소 | 비고 |
|---|---|---|
| 영속 개발 DB | PostgreSQL 18, `127.0.0.1:54330`, DB `qjsgha_dev` | 데이터: `~/qjsgha-local-data/pgdata` (저장소 밖, 삭제하지 않음) |
| 웹 서버 | `http://127.0.0.1:3000` | 정적 파일과 `/api/*` 를 같은 origin 에서 제공 |
| 테스트 DB | 임시 인스턴스, `127.0.0.1:54329` | `npm run test:full` 시 매번 생성·삭제. 개발 DB와 분리 |

## 명령 요약

| 명령 | 설명 |
|---|---|
| `npm run local:db` | 영속 개발 DB 실행 (포그라운드). 마이그레이션·호환 스키마는 자동 적용 |
| `npm run local:db:init` | 마이그레이션만 적용하고 종료 (DB 가 떠 있으면 거부) |
| `npm run local:seed` | 샘플 데이터 입력 (빈 테이블만, 가상의 값) |
| `npm run local:web` | 로컬 웹 서버 (`http://127.0.0.1:3000`) |
| `npm run db:push` / `db:pull` | Prisma CLI, 로컬 DATABASE_URL 이 아니면 거부 (`scripts/local/prisma-local.mjs`) |
| `npm run test:unit` | 단위 테스트 (DB 불필요) |
| `npm run test:full` | 임시 PostgreSQL 에서 전체 테스트 (통합 테스트 포함) |
| `node scripts/local/e2e-smoke.mjs` | 헤드리스 Chrome 으로 화면·API·콘솔 검사 (웹 서버 실행 중이어야 함) |

## 실행 순서

```bash
# 터미널 1: 개발 DB (포그라운드, Ctrl+C 로 정지. 데이터는 보존됨)
npm run local:db

# 터미널 2: 웹 서버
npm run local:web
```

브라우저에서 `http://127.0.0.1:3000` 을 엽니다.

## 안전 장치

- `APP_ENV=local` 이 없으면 웹 서버는 시작하지 않습니다 (`scripts/local/server.js`).
- `APP_ENV=local` 이면 DB 연결은 `DATABASE_URL` 하나만 씁니다. `POSTGRES_URL`, `PRISMA_DATABASE_URL` 은 무시합니다 (`lib/db.js`).
- `DATABASE_URL` 의 host 가 `localhost`, `127.0.0.1`, `::1` 이 아니면 연결을 거부합니다 (`lib/localGuard.js`).
- 웹 서버는 `127.0.0.1` 에만 바인딩합니다. `HOST` 로 외부 주소를 주면 거부합니다.
- 외부 HTTP 호출(`fetch`)은 기본 차단하고 모의 503 을 돌려줍니다. Discord 메시지는 실제로 나가지 않습니다.
  실제 외부 호출은 `ALLOW_EXTERNAL_FETCH=1` 을 명시한 경우에만 가능하며, 사용자 승인 후에만 사용하세요.
- 크론은 자동으로 돌지 않습니다. `/api/discord-notify` 는 수동 요청에만 응답합니다.
- 정적 서빙은 숨김 파일(`.env` 등), `api/ server/ lib/ prisma/ scripts/ tests/ docs/`, `package*.json`, `vercel.json` 을 노출하지 않습니다.
- `scripts/db/apply-manual-sql.js` 는 기본적으로 로컬 DB 에만 적용합니다. 원격 적용은 `--allow-remote` 를 명시해야 하며, 승인 없이 쓰지 않습니다.

## 사이트 주소 설정

Discord 메시지 링크 등에 쓰는 사이트 주소는 `SITE_BASE_URL` 로 지정합니다.
미설정 시 기존 운영 도메인을 쓰므로 운영 동작은 바뀌지 않습니다 (`lib/siteConfig.js`).

## 테스트

```bash
npm run test:unit   # DB 불필요. 빠른 단위 테스트 (98개)
npm run test:full   # 임시 PostgreSQL 을 띄워 전체 테스트 실행 (168개)
```

## 2.5단계 추가 명령

| 명령 | 설명 |
|---|---|
| `npm run local:provision -- qjsgha_e2e` | 개발 인스턴스 안에 격리된 DB 생성 + 마이그레이션 (이름은 `qjsgha_e2e` 또는 `qjsgha_scratch*` 만) |
| `npm run local:e2e-web` | E2E 전용 웹 서버 (`127.0.0.1:3100`, DB `qjsgha_e2e`). 개발 DB 와 분리 |
| `npm run local:e2e` | 사용자 흐름 E2E: 퀴즈, 티켓 연습, 관리자 CRUD, 가사 모달 (데스크톱·모바일). E2E 서버가 떠 있어야 함 |
| `node scripts/local/schema-snapshot.mjs --db <로컬 URL> --out <파일>` | 읽기 전용 스키마 스냅샷 (로컬 DB 만) |
| `node scripts/local/schema-snapshot.mjs --compare <기준.json> <비교.json>` | 두 스냅샷 비교. 차이가 있으면 종료 코드 1. 운영 덤프 파일도 같은 형식으로 비교 가능 |

참고 문서: `docs/local-setup/discord-karaoke-policy.md` (알림 중복 분석), `docs/local-setup/git-dependency-analysis.md` (node_modules 추적 분석).

## 현재 검증 결과 (2단계 기준)

- `test:unit` 98/98, `test:full` 168/168 (최종 실행 기준)
- 브라우저 스모크 32건 (데스크톱·모바일 × 16 시나리오) 모두 통과
- 스키마 분석: `docs/local-setup/schema-analysis.md`
- 백업: 정지 상태 물리 백업 (`~/qjsgha-local-data/backups/`), 복사본 복원 시험 통과

## 현재 한계 (중요)

- 운영 스키마 DDL 이 저장소에 없습니다. 로컬 개발 DB 는 `scripts/test/test-legacy-tables.sql`(스켈레톤) + `scripts/local/schema/dev-compat-0001.sql`(코드가 쓰는 컬럼 보완)으로 만듭니다.
  호환 스키마의 타입은 추정입니다. 자세한 근거와 미확정 항목은 `docs/local-setup/schema-analysis.md` 참고.
  따라서 `BLOCKED_PRODUCTION_SCHEMA` 는 **해소되지 않았습니다.** 로컬에서 기능이 동작함을 확인했을 뿐, 운영과 같다고 보장하지 않습니다.
- 운영 DB 에서 스키마를 가져오는 작업(`pg_dump --schema-only`)은 승인 전까지 수행하지 않았습니다.
- 개발용 시크릿(`DATABASE_URL` 비밀번호, `AGENT_API_TOKEN`, `CRON_SECRET`, 테스트 관리자)은 모두 **로컬 더미 값**입니다. 운영 값이 아닙니다. 값은 `~/qjsgha-local-data/` 에 있습니다.
- 운영 `.env` 백업은 `~/qjsgha-private-backup/env.operational.bak` 에 있습니다. 이 파일에는 노출된 운영 자격증명이 들어 있으므로, 자격증명 회전 후 삭제하세요 (`SECURITY-prod-credential-exposure.md` 참고).

## 서비스로 실행할 때 (Supervisor 등 외부 실행기)

외부 실행기가 프로세스를 띄우고 정지시키는 경우의 규약입니다. 비밀값은 저장소 밖의 env 파일로만 전달하고, 이 문서나 로그에 값을 적지 않습니다.

### 환경변수 (필수)
| 이름 | 값 | 설명 |
|---|---|---|
| `APP_ENV` | `local` | 로컬 모드 |
| `HOST` | `127.0.0.1` | 루프백만. `0.0.0.0` 금지 |
| `PORT` | `3000` | 웹 서버 포트 |
| `DATABASE_URL` | 로컬 DB 주소 | 저장소 밖 env 파일로만 전달. 값은 기록하지 않음 |
| `DATABASE_SSL` | `disable` | 로컬 PostgreSQL 은 TLS 가 없음. 빠지면 API 가 500 (`The server does not support SSL connections`) |

선택: `ALLOW_EXTERNAL_FETCH` (기본은 외부 fetch 차단 켜짐).

### 준비 완료 문구
- 웹 서버(`scripts/local/server.js`): `[local-web] 실행:` 이 나오면 준비 완료.
- 개발 DB(`scripts/local/dev-db.mjs`): `[dev-db] 실행 중.` 이 나오면 준비 완료.

### 정지
- 실행기의 stdin 에 `shutdown` 한 줄을 보냅니다. 웹 서버는 진행 중인 요청을 마친 뒤 DB 풀을 닫고, 개발 DB 는 PostgreSQL 을 정상 정지합니다. 두 경우 모두 종료 코드 `0`.
- stdin 이 닫히는 것만으로는 정지하지 않습니다.
- `SIGINT` / `SIGTERM` 도 같은 경로로 정지합니다.
- 강제 종료하면 PostgreSQL 자식 프로세스가 남을 수 있으니, 가능하면 `shutdown` 을 씁니다.

### 종료 코드
| 코드 | 의미 |
|---|---|
| `0` | 정상 정지 |
| `5` | 포트가 이미 사용 중 (이미 실행 중인 인스턴스가 있음) |
| `1` | 그 밖의 시작 실패 |

### env 파일 형식
`KEY=VALUE` 한 줄씩. `#` 으로 시작하는 줄은 주석입니다. 예시 이름은 위 표를 따릅니다.
