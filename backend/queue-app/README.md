# 명절 대기열 서버

대기열은 WebFlux와 Redis를 사용하는 별도 프로세스다. 개발 Redis와 `booking-app`을
먼저 실행한 뒤 저장소 루트에서 대기열 서버를 시작한다.

```sh
bash deploy/local/gen-jwt-key.sh queue-local-1
export TOURIST_QUEUE_TICKET_SECRET="$(openssl rand -base64 32)"
export TOURIST_QUEUE_JWT_KID=queue-local-1
export TOURIST_QUEUE_JWT_PRIVATE_KEY_PATH="$PWD/deploy/local/keys/queue-local-1.pem"
export TOURIST_QUEUE_JWT_PUBLIC_KEY_PATH="$PWD/deploy/local/keys/queue-local-1.pub.pem"
cd backend
./gradlew :queue-app:bootRun
```

기본 포트는 8081이다. 확인 주소는 `http://localhost:8081/actuator/health`다. 여러
인스턴스를 실행할 때는 같은 번호표 비밀 키를 환경 또는 Secret에서 지정한다.
번호표는 대기열 서버 내부에서만 확인하므로 HMAC-SHA256을 사용한다.
번호표 순번이 10 이하이면 1초, 100 이하이면 2초, 그보다 멀면 5초 후 다시 묻는다.
대기 시간은 현재 순번을 행사 초당 최대 입장으로 나눈 추정치다.

교통 서버는 대기열 서버의 `GET /holiday/.well-known/jwks.json`에서 입장권 공개 키를 읽는다.
이 경로는 인증 없이 읽을 수 있으며 교통 서버가 내부 주소로 직접 호출한다. 공개 경로의 라우팅은 Vite와 T12 Gateway에서 같게 유지한다. 키 교체 때는 새 서명 키의 공개 PEM과 `kid`를
`tourist.queue.signing.additional-public-keys`에 먼저 추가한다. 검증 서버가 새 키 목록을
받은 뒤 서명을 전환하고 기존 입장권이 만료될 때까지 이전 공개 키를 유지한다.

Vite 프록시는 `/api/holiday/events/{eventId}/queue-tickets`와 그 하위 경로,
`/api/holiday/.well-known/jwks.json`, `/api/admin/queue`를 8081로 전달한다. 행사 목록·상세는 교통 모듈이 실행되는
`booking-app` 8080으로 전달한다. 두 경로 모두 `/api`를 제거한다.

## 행사

`booking-app`의 `GET /holiday/events`와 `GET /holiday/events/{eventId}`가
행사명과 오픈 시각, 대상 날짜와 노선을 공개한다. 대기열 서버는
`TOURIST_QUEUE_TRANSPORT_BASE_URL`의 `GET /internal/holiday/queue-events`에서
정원과 초당 최대 입장 설정을 읽는다. 프록시는 내부 경로를 전달하지 않는다.
대기열 서버는 5초 간격으로 새 설정을 읽고, 마지막 성공 이후 30초가 지나면
신규 대기 신청에 503을 반환한다.

Redis는 새로 관측한 정원과 초당 최대 입장을 행사별로 저장한다. 이전 설정을
가진 처리기도 Redis에 저장된 상한을 적용한다. 정원을 내리면 기존 대기 슬롯과
입장권은 원래 시각까지 유효하고, 빈자리가 생길 때까지 새 슬롯을 배정하지 않는다.

Flyway가 `seollal` 행사를 시드한다. 서버 시작 때와 서울 시각 자정에
상시 행사의 운행 시작을 내일로 이동하고 기존 기간 길이를 유지한다.
일반 행사는 서울 날짜가 대상 운행 마지막 날을 넘으면 닫힌다.
노선의 TAGO 출처와 출발·도착 원천 ID는 `transport.station`과 연결할 때 사용한다.

관리자 역할 연결 전에는 운영자 DB 계정으로 행사와 노선을 관리한다.
행사를 등록할 때 같은 트랜잭션에서 `transport.holiday_event`와
`transport.holiday_event_route`에 데이터를 넣는다. 정원과 초당 최대 입장을
수정하려면 행사 행을 갱신한다. 행사를 삭제하면 해당 노선도 함께 삭제된다.
기존 번호표와 새 행사를 구분할 수 있도록 새 행사에는 새 ID를 쓴다.
삭제가 카탈로그에 반영되면 미입장 표와 집계는 제거된다. 발급한 입장권에 필요한
활성 상태·식별자와 `lifecycle`은 마지막 입장권 만료 뒤 제거된다. 교통 서버에서
읽은 행사는 Redis에 관측 이력이 있어야 신청과 배정을 할 수 있다.
빈 카탈로그 응답은 기존 행사가 있으면 적용하지 않는다.

## 장애 실험

실험 인스턴스에서 `TOURIST_QUEUE_FIXED_POLL_AFTER_MS`를 양수로 설정하면
번호표 발급과 순번 응답의 폴링 간격이 그 값으로 고정된다.
`TOURIST_QUEUE_BLOCKING_POLL_MS`를 양수로 설정하면 해당 시간만큼
순번 요청을 처리하는 이벤트 루프에서 대기한다. 두 기본값은 `0`이다.

`/actuator/metrics/{name}`에서 아래 값을 읽는다.

- `tourist.queue.poll.requests`는 순번 핸들러에 도착한 요청 수다.
- `tourist.queue.event.loop.delay`는 요청을 받은 HTTP 이벤트 루프에서
  100ms 주기의 작업이 계획보다 늦게 실행된 시간이다.
- `tourist.queue.processor.delay`는 처리기 실행 시작 사이 간격에서 1초를 뺀 시간이다.
  Redis 처리 시간과 스케줄링 지연이 포함되며 인스턴스별로 수집한다.

## 관제

`GET /admin/queue`는 `TOURIST_QUEUE_MONITOR_EVENT_ID`에 지정한 행사 하나를 읽는다.
기본값은 `seollal`이다. 운영 환경에서는 예약 앱의 `POST /admin/auth/login`에서
발급한 `DEMO` 또는 `OWNER` 토큰을 `Authorization: Bearer <token>`으로 보낸다.
대기열 서버의 `TOURIST_QUEUE_ADMIN_JWKS_URL`에 예약 앱의 공개 키 주소를 설정한다.
Kubernetes 매니페스트는 `http://booking-app:8080/member/.well-known/jwks.json`을 사용한다.
잘못된 토큰은 401을 반환한다. 필요한 공개 키를 JWKS 장애로 확인하지 못하면 503
`ADMIN_JWKS_UNAVAILABLE`을 반환한다. 캐시에 있는 키로 검증할 수 있는 요청은 계속 처리한다.

로컬 관제는 `SPRING_PROFILES_ACTIVE=local`과 `TOURIST_QUEUE_LOCAL_ADMIN_TOKEN`을 설정해
기존 고정 토큰으로도 사용할 수 있다.

| 수치 | 계산 |
|---|---|
| 대기 인원 | `last_seq - pointer`. 여기서 `waiting_bot` 인원을 빼면 실제 대기 인원이다. |
| 입장 속도 | 직전 완료된 1초 구간에 발급한 입장권 수다. |
| 누적 발급·가상 유입 | `pending → active` 성공 건수와 `X-Tourist-Actor: bot` 대기 신청 성공 건수다. |
| 누적 만료 | 처리기가 정리한 10초 발급 대기와 10분 입장권 만료의 합이다. |
| 남은 좌석 | 현재 행사 정원에서 유효한 발급 대기·입장권 수를 뺀다. Task 6에서 실제 좌석 재고를 연결한다. |
| 최근 추이 | 현재 분과 직전 9분에 기록된 분별 발급·만료 건수다. |

흐름은 표본이고, 숫자 띠는 전체 집계다. 대기 중인 실제 방문자는 앞뒤에서 각각
최대 32명을 표본으로 읽고, 가상 대기자는 점 하나당 최대 10명으로 표시한다.
현재 좌석 선택·홀드·결제 수치는 0이다. 입장권을 받은 사람은 `ADMITTED`에 표시한다.
`ACTUAL` 흐름의 `id`는 번호표의 SHA-256 소문자 16진수다. 관제 화면은
`id`를 브라우저가 공유한 해시와 직접 비교해 본인 점을 표시한다.
Task 9에서 외부 요청의 가상 사용자 헤더를 제거하고 내부 생성기 경로에만 허용한다.

Redis 키는 `holiday:{<base64url 행사 ID>}:`로 묶는다. `last_seq`는 마지막 도착 번호,
`pointer`는 발급 차례에 도달한 마지막 번호다. `pending`과 `active`에는 번호와
마감 시각을, `lease`에는 처리기 소유자를 저장한다. 2.5초 임대가 만료되면 다른
처리기가 이어받는다. `tick`은 처리 사이에 1초 간격을 보장한다. `waiting_bot`,
`waiting_actual`, `actors`는 관제용 번호와 해시를 담고, `stats`와
`recent_expired`는 누적·분별 집계와 최근 만료 표본을 담는다.

## 연결 모드 직접 사용

저장소 루트에서 아래 명령을 실행한다. JDK 21, Node 22와 Docker Compose가
필요하다. 초기화가 끝난 환경에서는 기존 환경 파일과 키를 사용한다.

```sh
cp -n deploy/local/.env.example deploy/local/.env
test -f deploy/local/keys/local-1.pem || bash deploy/local/gen-jwt-key.sh local-1
test -f deploy/local/keys/queue-local-1.pem || bash deploy/local/gen-jwt-key.sh queue-local-1
```

`deploy/local/.env`의 `TOURIST_QUEUE_TICKET_SECRET`에 `openssl rand -base64 32`로
생성한 값을, `TOURIST_QUEUE_LOCAL_ADMIN_TOKEN`에 `openssl rand -hex 24`로 생성한 값을
적는다. 로컬 브라우저의 쿠키 설정은 예시 파일의 `TOURIST_AUTH_COOKIE_SECURE=false`를
사용한다.

```sh
docker compose --env-file deploy/local/.env -f deploy/local/compose.yaml up -d --wait postgres redis
```

서버마다 별도 터미널을 열고 저장소 루트에서 공통 환경을 읽는다.

```sh
set -a
. deploy/local/.env
set +a
export TOURIST_JWT_PRIVATE_KEY_PATH="$PWD/$TOURIST_JWT_PRIVATE_KEY_PATH"
export TOURIST_QUEUE_JWT_PRIVATE_KEY_PATH="$PWD/$TOURIST_QUEUE_JWT_PRIVATE_KEY_PATH"
export TOURIST_QUEUE_JWT_PUBLIC_KEY_PATH="$PWD/$TOURIST_QUEUE_JWT_PUBLIC_KEY_PATH"
```

첫 터미널에서 `backend/gradlew -p backend :booking-app:bootRun`을 실행한다.
8080의 `/actuator/health`가 준비되면 두 번째 터미널에서
`SPRING_PROFILES_ACTIVE=local backend/gradlew -p backend :queue-app:bootRun`을 실행한다.
세 번째 터미널에서 프런트엔드를 띄운다.

```sh
cd frontend
npm ci
VITE_USE_MOCK=false VITE_QUEUE_LOCAL_ADMIN=true npm run dev -- --host 127.0.0.1 --port 5187
```

1. `http://127.0.0.1:5187/holiday/seollal`에서 행사 정보와 줄 서기 버튼을 확인한다.
   줄을 서서 순번을 확인한 뒤 입장하고, 체험 계정으로 시작해 “로그인했어요”가
   보이는지 확인한다.
2. 같은 브라우저 프로필의 다른 탭에서 `http://127.0.0.1:5187/admin/queue`를 열고
   앞서 생성한 관제 토큰으로 로그인한다. 개발 전용 토큰은 관리 탭에 보관되며
   탭을 닫으면 사라진다. 명절 탭에서 대기하거나 입장 중일 때 관제 표본에
   들어오면 본인 점에 테두리가 나타난다.
3. `http://127.0.0.1:5187/admin/events`에서 공개 행사 목록과 상세를 확인한다.
   개발 관제 토큰의 권한은 관제 조회까지다. 행사 변경은 위의 DB 운영 절차를 따르고,
   좌석 선택 이후 흐름은 Task 6 교통 연동 뒤에 확인한다.

### 새로고침과 이전 좌석 확인

실제 좌석 홀드와 로컬 결제 뒤 입장 정원 반환은 [로컬 명절 좌석과 결제 확인](../../deploy/local/holiday-booking.md)을 따른다.

연결 모드에서는 입장 후 로그인하고 현재 주소를 새로고침한다. 행사 안내에서 다시 줄을
서면 새 번호표가 발급된다. 차례가 되면 기존 로그인으로 “로그인했어요”까지 진행한다.
같은 브라우저에서 좌석 화면과 홀드를 확인하려면 별도로 목업 모드를 실행한다.

```sh
cd frontend
VITE_USE_MOCK=true node --input-type=module -e '
  import { createServer } from "vite";
  const server = await createServer({
    cacheDir: "node_modules/.vite-holiday-mock",
    server: { host: "127.0.0.1", port: 5219, strictPort: true },
  });
  await server.listen();
  server.printUrls();
'
```

1. [명절 행사](http://127.0.0.1:5219/holiday/seollal)에서 줄을 서고, 입장 후 로그인한다.
2. KTX 101의 1호차 1A를 선택해 홀드 시간을 확인하고 현재 페이지를 새로고침한다.
3. 행사 안내에서 “줄 서기”를 눌러 새 번호표를 받는다. 입장 후 기존 로그인으로 운행편을
   선택한다. 새 시도에서 다른 빈 좌석을 홀드할 수 있다. 이전 1A의 홀드는 원래 시간이
   끝나면 풀린다.
4. 서비스 앱으로 이동한 뒤 브라우저에서 뒤로 가거나, 이전 좌석 주소를 다시 열어도
   행사 안내에서 시작하는지 확인한다.

### 연결 모드 자동 확인

프런트엔드 설치에 더해 저장소 루트에서 `npm ci`와 `npx playwright install chromium`을 실행한다.
[프런트엔드 Playwright 안내](../../frontend/README.md)

새로 시작한 개발 DB·Redis에서만 시험 데이터를 준비한다. Playwright가 사용한 대기 상태는
Redis에 남으므로 같은 시험을 다시 실행할 때도 깨끗한 전용 Redis를 사용한다.
booking-app이 스키마를 만든 뒤 다음 SQL을 실행한다.

```sh
docker compose --env-file deploy/local/.env -f deploy/local/compose.yaml exec -T postgres psql -U postgres -d tourist -v ON_ERROR_STOP=1 <<'SQL'
UPDATE transport.holiday_event SET max_per_second = 1 WHERE id = 'seollal';
INSERT INTO transport.holiday_event
  (id, name, opens_at, travel_from, travel_to, capacity, max_per_second)
VALUES
  ('t08-preview', '연결 시험 행사', now() + interval '15 minutes',
   CURRENT_DATE + 1, CURRENT_DATE + 3, 20, 1)
ON CONFLICT (id) DO UPDATE SET opens_at = EXCLUDED.opens_at;
SQL
```

직접 사용에서 카운트다운을 줄이려면 위 SQL의 `interval '15 minutes'`를
`interval '30 seconds'`로 바꿔 실행하고 `/holiday/t08-preview`를 새로고침한다.
자동 확인에서는 오픈 전 거절을 확인할 수 있도록 15분 설정을 사용한다.

위 환경 파일을 읽은 터미널에서 저장소 루트로 돌아와 실행한다.

```sh
TOURIST_E2E_CAPTURES=/tmp/t08-connected-captures node --test frontend/e2e/t08-connected.pw.mjs
```

기본 포트를 바꿨다면 프런트엔드와 자동 확인에 `VITE_API_PROXY_TARGET`(booking-app),
`VITE_QUEUE_PROXY_TARGET`(queue-app)를 지정한다.
[목업·연결 모드 캡처 비교](../../docs/changes/2026-11-29-T003-t08-connected.md)
