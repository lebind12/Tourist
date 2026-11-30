# 로컬 명절 좌석과 결제 확인

> 이 절차는 격리 쓰기 시연용이다. 일반 개발과 공개 데이터 조회는 [운영 DB 연결](../../docs/guides/database-runtime.md)을 따른다.

전용 PostgreSQL과 Redis를 사용한다. 시연 데이터의 행사 ID는 `t08-paid-local`이고 내일 서울에서 부산으로 가는 KTX에 좌석 4개를 만든다. 한 명이 새로고침한 뒤 이전 홀드와 새 홀드를 비교할 수 있도록 행사 입장 정원은 2명이다.

쓰기 시연 앱에는 [격리 시험용 예약 앱 환경](../../docs/guides/database-runtime.md#격리-시험용-예약-앱-환경)을 설정한다.

1. [대기열 키와 환경 변수](../../backend/queue-app/README.md#연결-모드-직접-사용)를 준비한다. `docker compose --env-file deploy/local/.env.test-db -f deploy/local/compose.yaml -f deploy/local/compose.test-db.yaml up -d --wait postgres redis kafka`로 의존 서비스를 띄우고 `sh deploy/local/init-reservation-topic.sh`로 Kafka 토픽 세 개를 만든다.
2. 예약 서버에 `SPRING_PROFILES_ACTIVE=reservation-events`, `TOSS_SECRET_KEY=local-task6-provider`를 설정한다. 예약 서버의 `TOURIST_HOLIDAY_ADMISSION_JWKS_URL`은 대기열 서버의 `/holiday/.well-known/jwks.json` 주소다. 예약 서버는 `backend/gradlew -p backend :booking-app:bootRun --args='--tourist.lodging.toss.base-url=http://127.0.0.1:19086'`으로 시작한다.
   V20 이상이 적용됐고 V4가 없는 교통 DB는 첫 기동에만
   `TOURIST_MIGRATION_TRANSPORT_OUT_OF_ORDER=true`를 설정한다. Flyway가 V4와 이후 미적용 버전을
   모두 적용하면 플래그를 제거하고 다시 기동한다. 빈 DB에는 플래그가 필요하지 않다.
3. 마이그레이션이 끝난 뒤 `docker compose --env-file deploy/local/.env.test-db -f deploy/local/compose.yaml -f deploy/local/compose.test-db.yaml exec -T postgres psql -U postgres -d tourist -v ON_ERROR_STOP=1 < deploy/local/holiday-booking-fixture.sql`을 실행한다. 대기열 서버에 `SPRING_PROFILES_ACTIVE=local,reservation-events`와 `TOURIST_QUEUE_MONITOR_EVENT_ID=t08-paid-local`을 설정해 시작한다. 두 서버의 `TOURIST_KAFKA_BOOTSTRAP_SERVERS`는 같아야 한다.
4. Node 22에서 루트와 `frontend`의 의존성을 설치하고 `npx playwright install chromium`을 실행한다. 아래 시험은 자체 Vite 서버와 루프백 결제 대역을 띄운다. 서버 포트를 바꿨다면 `VITE_API_PROXY_TARGET`과 `VITE_QUEUE_PROXY_TARGET`에 각각의 주소를 지정한다.

```sh
set -a
. deploy/local/.env
set +a
TOURIST_E2E_HOLIDAY_EVENT=t08-paid-local \
  TOURIST_E2E_CAPTURES=/tmp/t08-booking-captures \
  node --test frontend/e2e/t08-booking-connected.pw.mjs
```

브라우저는 첫 입장권으로 좌석을 홀드한 뒤 새로고침하고, 새 번호표와 같은 회원으로 입장해 이전 좌석이 그대로 잡혀 있는지 확인한다. 새 좌석을 홀드하고 로컬 결제 API를 두 번 호출한다. 정원 2 기준으로 두 입장권이 발급되면 빈자리는 0이다. 넘겨받기 직후 1, 결제 뒤 2로 돌아오고 대역은 승인 요청 한 건을 받는다. 동일한 DB와 Redis로 다시 실행할 때는 좌석과 입장 상태가 남으므로 새로운 시연용 환경을 사용한다.

수동 좌석 확인은 `VITE_USE_MOCK=false VITE_HOLIDAY_BOOKING=true npm --prefix frontend run dev -- --host 127.0.0.1 --port 5187`로 시작한다. `http://127.0.0.1:5187/holiday/t08-paid-local`에서 줄 서기, 입장, 로그인, 운행편·좌석 선택을 할 수 있다. 연결 모드의 **결제하기**는 예약 앱에서 결제를 준비한 뒤 토스 테스트 결제창을 연다. 토스 테스트 클라이언트 키(`VITE_TOSS_CLIENT_KEY`)와 시크릿 키(`TOSS_SECRET_KEY`)를 [명절 직접 사용 가이드](../../docs/guides/2026-11-29-t08-holiday-local.md#로컬에서-다시-실행)에 따라 설정한다. 목업 모드에서는 결제 안내를 표시한다. 위 Playwright 시험은 브라우저의 SDK와 승인 응답을 대역으로 바꿔 실제 예약 앱과의 결제 흐름을 검증한다.

예약 앱은 입장 종료 이벤트를 교통 아웃박스에 기록하고 별도 Kafka 토픽 `tourist.holiday.admission.v1`으로 보낸다. 큐 앱은 행사와 순번에서 교환 영수증을 찾고 현재 영수증의 입장권 ID를 확인한다. Redis는 영수증이 일치할 때만 active에서 제거한다. 결제 완료 입장 반환은 만료 통계에 포함되지 않는다.
