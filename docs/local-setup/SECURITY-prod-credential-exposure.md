# 보안 사건 기록: 운영 DB 자격증명 노출 및 회전 절차

> 이 문서에는 자격증명 값을 적지 않습니다. 모든 값은 확인 시 마스킹합니다.

## 1. 사건 요약

- **발생**: 2026-12-01, 로컬 `.env` 를 점검하는 명령의 마스킹이 실패하여 운영 Prisma Postgres 의 사용자명과 비밀번호가 작업 도구 출력(대화 기록)에 노출되었습니다.
- **노출 대상**: `.env` 의 `PRISMA_DATABASE_URL`, `POSTGRES_URL` (같은 값, 운영 Prisma Postgres 호스트).
- **영향 범위**: 작업 대화 기록(채팅 로그)에 남았을 수 있음. 저장소(Git)에는 커밋되지 않았음(`.env` 는 `.gitignore` 대상).
- **조치 상태**:
  - [x] 로컬 `.env` 에서 운영 DB 주소 제거 (로컬 전용 `APP_ENV=local` 설정으로 교체)
  - [x] 운영 `.env` 백업을 저장소 밖(`~/qjsgha-private-backup/`)에 보관 (권한 600)
  - [ ] **자격증명 회전 (사용자 수행 필요)**
  - [ ] Vercel 환경변수 갱신 및 재배포 (사용자 수행 필요)
  - [ ] 이전 자격증명 폐기 확인 (사용자 수행 필요)
  - [ ] 백업 파일 삭제 (회전 완료 후)

## 2. 회전 절차 (사용자 수행)

1. Prisma Postgres 콘솔에서 해당 DB 의 **새 비밀번호 또는 새 키**를 발급합니다.
2. Vercel 대시보드 → 프로젝트 → Settings → Environment Variables (Production) 에서 다음 값을 **새 접속 문자열로 교체**합니다.
   - `DATABASE_URL` (있다면), `POSTGRES_URL`, `PRISMA_DATABASE_URL`
   - 값 자체는 대시보드에서 직접 입력하고 채팅이나 파일에 붙여 넣지 마세요.
3. 재배포(Redeploy)하여 환경변수를 반영합니다.
4. 운영 사이트 동작을 확인합니다. (예: `/api/get-inf?section=karaoke` 가 정상 JSON 을 반환하는지)
5. 이전 자격증명을 콘솔에서 **폐기(revoke)** 합니다.
6. Prisma 접속 로그에서 이전 자격증명으로 들어온 요청이 남아 있는지 확인합니다.
7. 백업 파일 `~/qjsgha-private-backup/env.operational.bak` 을 삭제합니다. (이 파일은 이전 자격증명을 담고 있습니다.)
8. 로컬 `.env` 에 운영 값이 다시 들어가지 않았는지 확인합니다. (운영 호스트 문자열을 .env 에서 검색했을 때 0건이어야 함)

## 3. 재발 방지

- 자격증명 값을 출력하는 명령(`cat .env`, `grep` 결과 등)은 사용하지 않습니다. 키 이름만 확인합니다.
- 로컬 개발은 `APP_ENV=local` 과 로컬 `DATABASE_URL` 만 사용합니다 (`docs/local-setup/README.md`).
- 운영 DB 에 SQL 을 적용할 때는 `scripts/db/apply-manual-sql.js --allow-remote` 를 사용자 승인 후에만 실행합니다.
