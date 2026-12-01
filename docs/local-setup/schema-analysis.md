# 스키마 분석 (코드 기반, 운영 DB 미접속)

운영 DB 에 접속하지 않고 저장소 코드의 SQL 로 추출한 결과다. **운영 스키마로 단정하지 않는다.**

확인 수준:
- `CONFIRMED_REPOSITORY`: 저장소의 SQL 파일(`prisma/manual/*.sql`)에 DDL 이 있음. 운영 적용 여부는 별도 확인 필요.
- `INFERRED_FROM_SQL`: 코드의 SELECT/INSERT/UPDATE 에서 컬럼 이름만 확인. 타입과 제약은 추론.
- `UNKNOWN_PRODUCTION`: 운영 DDL 이 없어 확정 불가.

## 1. 테이블 목록 (19개 중 로컬 생성 대상 기준)

| 테이블 | 수준 | 사용처 (API) | 로컬 DDL 위치 |
|---|---|---|---|
| agents, projects, commands, command_logs | CONFIRMED_REPOSITORY | api/agent, agents, commands, projects (Prisma) | prisma/manual/0001, 0002 |
| admin_logs | CONFIRMED_REPOSITORY | lib/admin-log.js | prisma/manual/0003 |
| pending_karaoke (+ tj_artist) | CONFIRMED_REPOSITORY (0004 는 미커밋 파일) | admin.js, discord-notify.js, discord-interactions.js | 기존 스켈레톤 + 0004 |
| AdminUsers | INFERRED_FROM_SQL | 모든 관리자 인증 | scripts/test/test-legacy-tables.sql |
| difficulty | INFERRED_FROM_SQL | quiz, ranking, admin | 스켈레톤 + compat(time_limit) |
| questions, SuggestedQuestions | INFERRED_FROM_SQL | quiz, admin | 스켈레톤 |
| quiz_ranking | INFERRED_FROM_SQL | ranking, admin | 스켈레톤 |
| karaoke_number | INFERRED_FROM_SQL | get-inf, admin, discord | 스켈레톤 + compat(link_*) |
| concert | INFERRED_FROM_SQL | get-inf, inf-admin, discord-notify | compat-0001 |
| goods | INFERRED_FROM_SQL | get-inf, inf-admin | compat-0001 |
| notice | INFERRED_FROM_SQL | get-inf, inf-admin | compat-0001 |
| site_config | INFERRED_FROM_SQL | get-inf, inf-admin (key 유일) | compat-0001 |
| waiting_group | INFERRED_FROM_SQL | get-inf, inf-admin | compat-0001 |
| discord_channels | INFERRED_FROM_SQL | discord-* (guild_id 유일) | compat-0001 |
| ticketing_practice | INFERRED_FROM_SQL | ticketing (updated_at 사용) | compat-0001 |

## 2. 로컬에서 추가한 것과 근거

- `concert`, `goods`, `notice`, `site_config`, `waiting_group`: 컬럼은 inf-admin 의 INSERT/UPDATE 목록과 get-inf 의 `SELECT *` 소비처에서 확인. **타입은 추론**(날짜는 DATE, 가격은 TEXT, `price_data` 는 JSONB — js/inf.js 가 객체로 읽음).
- `karaoke_number.link_*`: get-inf.js 의 SELECT 에서 직접 확인.
- `difficulty.time_limit`: quiz.js 의 `d.time_limit` 에서 확인. 값(30/20/15/10)은 **샘플 값**이다.
- `discord_channels`: `ON CONFLICT (guild_id)` 때문에 guild_id 를 PK 로 둠. **운영에서 유일 제약이 있는지 미확인.**
- `ticketing_practice.updated_at`: 정리 조건에 쓰이지만 코드가 UPDATE 시 갱신하지 않음. 로컬에서는 BEFORE UPDATE 트리거로 갱신한다. **운영에서 같은 동작인지 미확인**(UNKNOWN_PRODUCTION).

## 3. 확정할 수 없는 항목 (운영 DDL 필요)

1. 모든 레거시 테이블의 실제 타입, NULL 허용, 기본값
2. 실제 PRIMARY KEY, UNIQUE, FOREIGN KEY (예: `discord_channels.guild_id`, `site_config.key`)
3. `ticketing_practice.updated_at` 갱신 방식(트리거 여부)
4. 운영에 0004(`tj_artist`)가 적용되어 있는지 여부
5. 제안·문제·랭킹 테이블의 추가 컬럼과 인덱스
6. `api/admin-logs.js` 는 0003 주석에 언급되지만 저장소에 파일이 없음 (주석이 오래됨)

## 4. 검증 방법

- `scripts/local/schema/dev-compat-0001.sql` 은 같은 DB 에서 두 번 연속 실행해도 실패하지 않음(검증 완료).
- 0001 은 `CREATE TYPE` 이라 재실행이 불가하므로 `local_schema_migrations` 기록으로 1회만 적용한다.
- 운영 DDL 을 확보하면 `pg_dump --schema-only` 결과(읽기 전용)와 이 문서의 로컬 DDL 을 비교한다. 차이는 여기에 기록한다.
