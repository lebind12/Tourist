---
title: 예약 이벤트 로컬 실행
date: 2026-11-29
type: guide
area: [events, local]
status: active
related: [docs/plans/2026-11-29-t07-events-cart.md, docs/adr/0007-outbox-events.md]
---

# 예약 이벤트 로컬 실행

> 이 절차는 격리 쓰기 시연용이다. 일반 개발과 공개 데이터 조회는 [운영 DB 연결](../../docs/guides/database-runtime.md)을 따른다.

저장소 루트에서 [로컬 실행 안내](../../README.md#로컬-실행)에 따라 `deploy/local/.env`와 예약 앱 서명 키를 준비한다. Kafka와 PostgreSQL이 준비되면 토픽을 만든다.

```sh
docker compose --env-file deploy/local/.env.test-db -f deploy/local/compose.yaml -f deploy/local/compose.test-db.yaml up -d --wait postgres kafka
./deploy/local/init-reservation-topic.sh
```

`tourist.lodging.reservation.v1`, `tourist.transport.reservation.v1`, `tourist.holiday.admission.v1`의 로컬 파티션은 각각 3개이고 복제 계수는 1이다. 스크립트는 세 토픽을 확인하며 다시 실행할 수 있다. 예약 토픽은 예약 번호, 명절 입장 종료 토픽은 입장권 ID를 Kafka 키로 사용한다. 운영 중에 파티션 수를 바꾸면 같은 키의 후속 이벤트가 다른 파티션으로 갈 수 있다.

예약 앱을 시작하는 터미널에서 `.env`를 읽은 뒤 다음 환경 변수를 설정하고, 기존 예약 앱 실행 명령을 사용한다.

```sh
export SPRING_PROFILES_ACTIVE=reservation-events
export TOURIST_KAFKA_BOOTSTRAP_SERVERS="localhost:${TOURIST_KAFKA_PORT:-9092}"
```

Compose 네트워크 내부에서 실행하는 앱은 `kafka:9092`를 사용한다. 예약 앱 배포에도 `reservation-events` 프로필을 켜야 아웃박스 전달기와 회원 소비자 그룹 `tourist-member-reservation-view-v1`이 시작된다. 회원 소비자는 한 그룹에서 두 토픽을 읽고 표시 행·장바구니·알림을 커밋한 뒤 Kafka 위치를 기록한다. 이미 처리한 UUID를 다시 읽으면 표시 행과 알림은 그대로 유지된다.

쓰기 시연 앱에는 [격리 시험용 예약 앱 환경](../../docs/guides/database-runtime.md#격리-시험용-예약-앱-환경)을 설정한다.

## v1 메시지

Kafka 값은 UTF-8 JSON이다. 봉투 필드는 `eventId`와 `accountId`(UUID), `type`, `aggregateId`(예약 번호), `occurredAt`(ISO 8601), `schemaVersion`(1), `payload`이다. T11의 OpenTelemetry Java 에이전트가 HTTP 요청 스팬을 생성하고 들어오는 W3C 컨텍스트를 이어받는다. 예약 상태를 저장할 때 그 활성 스팬에서 `traceparent`와 선택적인 `tracestate`를 캡처한다. 전달기는 저장한 컨텍스트를 활성화해 Kafka로 보내고, 회원 소비자는 레코드 헤더를 표시 행 처리 스팬의 부모로 사용한다. 활성 스팬 없이 실행된 일괄 작업이나 계측을 끈 로컬 실행에서는 아웃박스의 추적 열이 비어 있을 수 있다. [T11 관측 계획](../../docs/plans/2026-11-29-t11-observability.md)

이벤트 종류는 숙소 `lodging.reservation.<이름>`과 일반 교통 `transport.reservation.<이름>`이다.

| 이벤트 이름 | `payload.status` | 알림 |
| --- | --- | --- |
| `held` | `PAYMENT_PENDING` | 없음 |
| `confirming` | `CONFIRMING` | 없음 |
| `confirmed` | `CONFIRMED` | 결제 확정 |
| `expired` | `EXPIRED` | 홀드 만료 또는 결제 실패 |
| `cancelled` | `CANCELLED` | 취소 완료 |

`payload`에 `title`, `startsAt`, `endsAt`, 원 단위 정수 `amount`, `status`를 넣는다. 결제 실패로 만료된 예약은 `paymentFailed: true`를 추가한다. 상세 조회의 `display`는 `detail`, `party`, `paidAt`, `selection`을 공유한다. 숙소는 좌표 `point`, 일반 교통은 `routeId`와 호차·좌석을 포함한 `detail`을 보낸다. 교통은 좌석을 홀드한 시점부터 이벤트를 쓴다. 결제사가 승인을 거절하고 아직 홀드가 유효하면 `held`로 돌아가며 재결제를 할 수 있다.

## 연결 화면에서 확인

1. 위에서 만든 Kafka 토픽과 PostgreSQL을 실행한 채 [부산 표본](../../docs/guides/data-collection.md)을 적재한다. 예약 앱을 시작하는 터미널에서 `SPRING_PROFILES_ACTIVE=reservation-events`를 설정한다. 만료를 빠르게 확인하려면 시작 전에 `TOURIST_LODGING_HOLD_SECONDS=20`을 지정한다.
2. 예약 앱을 시작하고 프론트 터미널에서 `cd frontend && VITE_USE_MOCK=false VITE_API_PROXY_TARGET=http://localhost:8080 npm run dev`를 실행한다. 기본 주소는 `http://localhost:5173/`이다.
3. 체험 계정으로 들어가 지도에서 숙소를 장바구니에 담고 예약을 시작한다. 홀드가 끝난 뒤 내 예약과 알림 종을 열어 만료 행과 읽지 않은 알림을 확인한다. 목록과 알림은 페이지를 연 채 약 30초마다 갱신된다. 알림을 열면 읽음으로 저장되고 예약 상세의 **다시 찾기**가 해당 숙소 이름과 ID를 담은 지도 검색으로 이동한다.
4. 확정·취소를 시연할 때는 T05의 테스트 결제 환경에서 예약하고 알림을 확인한다. 취소된 예약은 지난 예약에 표시된다.

[연결 모드 만료 전후 캡처](../../docs/changes/2026-11-29-T004-t07-reservation-events.md)

### 승인 시연과 회원 소비자 제어

`SPRING_PROFILES_ACTIVE=reservation-events,reservation-events-demo`로 예약 앱을 띄우면 HTTP와 관리 포트는 각각 루프백의 `18107`, `18117`이다. 장바구니 홀드는 120초이고, 결제 확인 중 상태를 볼 수 있도록 테스트 승인 요청을 45초 지연한다. 프런트는 `VITE_USE_MOCK=false VITE_API_PROXY_TARGET=http://127.0.0.1:18107 npm run dev -- --host 127.0.0.1 --port 5207`로 띄운다. 시연에서 사용하는 토스 테스트 변수는 `"${TOURIST_ENV_FILE:-.env}"`의 `TOSS_CLIENT_KEY`와 `TOSS_SECRET_KEY`다. 프런트 실행 시 클라이언트 키는 `VITE_TOSS_CLIENT_KEY`로 전달한다.

1. 숙소를 예약하고 토스 테스트 결제를 진행한다. 같은 브라우저의 다른 탭에 내 예약을 열고 결제 확인 중에서 예약 완료로 바뀌는지 확인한다. 자동 갱신은 약 30초마다 이뤄진다. 이미 페이지를 연 상태에서는 탭을 새로고침해 즉시 확인할 수도 있다.
2. 다른 숙소 홀드를 열고 결제 없이 120초를 기다린다. 알림 종의 읽지 않은 숫자가 늘고, 만료 알림을 연 뒤 **다시 찾기**가 해당 숙소의 지도를 여는지 확인한다.
3. 확정 예약의 상세를 열어 둔 뒤 아래 첫 명령으로 회원 소비자만 끈다. 열린 상세에서 해당 예약을 취소하고 다른 예약의 결제를 마친다. 내 예약과 알림에는 변경 전 상태가 남는다. 둘째 명령으로 다시 켜면 다음 화면 갱신이 확정·취소와 알림을 따라잡는다. 전달기와 Kafka는 전 과정에서 실행된다.

```sh
curl -fsS -H 'Content-Type: application/json' -d '{"running":false}' http://127.0.0.1:18117/actuator/reservationconsumer
curl -fsS -H 'Content-Type: application/json' -d '{"running":true}' http://127.0.0.1:18117/actuator/reservationconsumer
```

Orca의 **T07 연결 시연** 터미널에서 `Ctrl+C`를 누르면 시연 프로세스와 전용 Compose 볼륨을 정리한다.

## 따라잡기 시험과 지표

```sh
cd backend && ./gradlew :booking-app:test --tests '*ReservationEventCatchUpTest'
```

시험은 회원 소비자만 멈추고, 전달기는 실행한 채 실제 예약 10건에 홀드와 만료를 발생시킨다. Kafka에 기록된 이벤트 20건을 확인하고 소비자를 켠 뒤 만료 표시 행과 알림이 각각 10건인지 검사한다.

- `tourist.member.reservation.events.pending`은 현재 배정된 파티션에서 마지막 Kafka 위치와 커밋한 위치의 차이를 합친 값이다. 약 5초마다 갱신하며 측정 전이나 연결이 끊긴 동안 값은 `-1`이다.
- `tourist.member.reservation.events.age`는 중복을 제외한 최근 이벤트의 발생 시각부터 회원 트랜잭션 커밋까지 걸린 시간이다.
- `tourist.member.reservation.events.quarantined`는 새로 격리한 레코드를 센다. `MANAGEMENT_ENDPOINTS_WEB_EXPOSURE_INCLUDE=health,metrics`를 지정한 로컬 관리 주소의 `/actuator/metrics`에서 지표를 읽을 수 있다.

## 격리 알림과 재처리

봉투 파싱, 예약 번호 키, 토픽과 본문 종류의 일치, 지원 버전·종류, 필수 표시 값 검증에 실패한 레코드는 `member.dead_reservation_event`에 즉시 격리한다. NUL 같은 DB 저장 불가 값과 필드 검사 제약 위반도 회원 트랜잭션을 롤백한 뒤 격리한다. 원본 키와 값은 바이트로 보존한다. 격리가 저장되면 Kafka 위치를 기록하고 같은 파티션의 뒤 이벤트를 처리한다. DB 연결이나 격리 저장·커밋이 실패하면 위치를 유지해 다시 시도한다.

새 격리마다 경고 로그에 토픽·파티션·오프셋과 사유 코드를 남긴다. 지표를 수집하는 환경에서 다음 조건을 운영 경보에 사용한다. 경보가 울리면 로그의 위치로 원본 행을 찾는다.

```promql
sum(increase(tourist_member_reservation_events_quarantined_total[5m])) > 0
```

1. DB 운영 계정으로 토픽·파티션·오프셋이 일치하는 행을 조사한다. 정상 UTF-8인 경우 `convert_from(event_key, 'UTF8')`와 `convert_from(event_value, 'UTF8')`를 사용할 수 있다. 잘못된 인코딩은 `encode(event_value, 'hex')`로 읽는다.
2. 스키마나 종류를 지원하는 소비자를 배포하거나, 숙소의 원본 상태와 아웃박스에서 올바른 봉투를 복원한다. 같은 사건이라면 원래의 `eventId`와 변경 번호를 유지한다. 재생할 키는 검증된 봉투의 `aggregateId`다.
3. 쓰기 권한이 있는 Kafka 운영 환경에서 v1 토픽에 새 레코드로 발행한다. 예를 들어 `kafka-console-producer.sh --bootstrap-server "$broker" --topic tourist.lodging.reservation.v1 --property parse.key=true --property key.separator=:`에 `예약번호:{정상 JSON}` 한 줄을 입력한다. 원본 파티션의 오프셋을 되돌릴 필요는 없다.
4. `member.processed_event`의 UUID와 해당 회원의 표시 행을 확인한다. 표시 행에 더 높은 변경 번호가 반영됐다면 과거 이벤트는 화면과 알림을 바꾸지 않는다. 격리 행은 조사 기록으로 보관한다.

## 보존과 브로커 장애

발행에 실패하면 해당 이벤트의 다음 시도 시각을 저장하고 현재 배치를 끝낸다. 다음 주기에서 준비된 예약부터 처리하므로 브로커 중단 중 한 배치가 발행 타임아웃을 최대 25번 기다리는 일을 피한다. 복구 후 같은 예약의 미전송 이벤트는 원래 순서로 발행된다.

미전송 아웃박스 행은 보존한다. 전송 완료 행은 장애 복구와 격리 조사에 쓰므로 Kafka 재생 기간과 조사 기간이 모두 지난 뒤에만 정리 대상으로 삼는다. `member.processed_event`는 Kafka·아웃박스·격리 행에서 같은 UUID를 다시 보낼 수 있는 동안 보존한다. 알림이 참조하는 처리 기록은 해당 알림의 보존 기간에도 삭제하지 않는다. 알림 조회는 최근 50건을 반환하며, 숫자와 **모두 읽음**은 계정의 전체 알림에 적용한다. 자동 삭제는 T13 후속 항목으로 두고, 실제 재생 기간과 조사 기간을 확인한 뒤 정리 작업을 추가한다.

## 기존 데이터와 예약 순서

숙소 V7은 기존 예약의 표시 정보를 아웃박스에 한 번 기록한다. 이 데이터에도 기존 상태와 장바구니 정리는 적용하며, 과거 알림은 다시 만들지 않는다. 새 이벤트는 `payload.revision`으로 같은 예약의 변경 순서를 구분한다. 결제 거절 후 대기로 돌아가는 등 시간이 같을 수 있는 상태 변경도 최신 원본에 맞춰 적용한다. 결제가 끝난 항목은 이벤트가 도착할 때까지 장바구니에 잠시 남을 수 있다. 해당 항목의 재예약과 교체는 원본 예약 상태에 따라 거절된다.

교통 V21은 이미 좌석을 홀드했거나 결제한 일반 교통 예약의 표시 정보를 아웃박스에 기록한다. 회원 키는 `(kind, reservation_id)`이고 쓰기·읽기에 계정 ID를 사용한다. 교통 백필은 기존 상태와 장바구니를 복구하며 과거 알림을 만들지 않는다. V22는 기존 동일 시각의 도착을 다음 날로 복원한다. 이후 수집은 소요 시간이 0인 원본을 제외하므로 시각이 같은 두 정류장의 운행은 정확히 24시간인 경우에만 저장된다. 좌석 선택만 하고 나간 예약은 백필 대상에서 제외한다.

이전 수집기로 적재한 로컬 DB에서는 같은 시각의 출발과 도착을 먼저 확인한다.

```sql
SELECT count(*) FROM transport.timetable WHERE depart_time = arrive_time;
```

기존 행은 원래 소요 시간을 구분할 수 없으므로 24시간 운행으로 해석한다. 새 표본만 사용해 확인하려면 별도 Compose 프로젝트와 새 PostgreSQL 볼륨에서 Flyway를 실행한 뒤 저장소 루트에서 `(cd collector && uv run tourist-collector sample load)`를 실행한다. 기존 볼륨에 같은 명령을 실행하면 현재 표본을 추가하거나 갱신하며 이전 수집 행도 남는다.

새 DB의 회원 마이그레이션은 V6·V7 → V20~V22 → V30 순서다. 회원 V20 이상 또는 main의 V30을 이미 적용한 로컬 DB는 최초 통합 기동에 `TOURIST_MIGRATION_MEMBER_OUT_OF_ORDER=true`를 지정해 빠진 하위 버전을 적용한다. 적용 뒤에는 환경 변수를 해제한다. 이미 적용한 버전의 SQL과 체크섬을 유지한다. `./gradlew :booking-app:test --tests '*ReservationMigrationTest'`에서 이전 회원·숙소·교통 데이터의 업그레이드를 확인한다.

## 일반 교통 연결 시연

T06 지도 경로 표시(`5788bb6`)와 T08 명절 홀드 새로고침·재대기(`e69bfb5`)는 사용자 직접 확인을 마쳤다. 아래는 일반 교통 결제·취소·만료와 회원 화면 확인 순서다.

1. PostgreSQL과 Kafka를 기동하고 초기화 스크립트로 토픽을 만든다. `reservation-events,reservation-events-demo` 프로필을 켠 예약 앱에서 Flyway를 실행하고 [부산 표본](../../docs/guides/data-collection.md)을 적재한다.
2. 연결 프런트에 체험 계정으로 로그인한다. **교통편 검색 → 서울역 → 부산역 → 다음 월요일 → KTX 일반실 → 일정에 담기**를 선택한다. 장바구니의 **예약하기**에서 좌석을 고르고 결제한다. 결제 완료 뒤 **내 예약 보기**에서 노선, 좌석 및 결제 알림을 확인한다. 본인 예약의 표시가 지연되면 상세 API가 `409 RESERVATION_SYNCING`을 돌려주고 화면은 자동 갱신과 다시 시도를 안내한다. 30초 뒤에도 표시가 지연되면 안내를 바꾸고 이후 자동 조회는 60초 간격으로 실행한다.
3. 위의 관리 명령으로 회원 소비자를 멈춘다. 상세의 **예약 취소**에서 환불 금액을 확인하고 취소한다. 취소 응답은 즉시 돌아오고 회원 API는 기존 상태를 유지한다. 소비자를 재개하고 상세를 새로고침하면 취소 상태와 취소 알림이 반영된다. 목록과 알림은 약 30초마다 갱신된다.
4. 실제 테스트 결제창을 확인할 때 [T06 토스 테스트 설정](../../docs/changes/2026-11-29-T004-t06-checkout.md#연결-모드-실행과-직접-확인)을 사용한다. 로컬 WireMock 시험에서는 브라우저에 테스트 결제 복귀 URL을 입력하고, 승인과 환불을 WireMock에 보낸다.

아래는 WireMock의 관리 API와 소비자 제어가 켜진 별도 시연용 DB에서 실행한다. 제어 API는 루프백에 띄운다. 루트와 `frontend`에서 각각 `npm ci`를 실행하고 루트에서 `npx playwright install chromium`으로 브라우저를 준비한다.

```sh
TOURIST_CONNECTED_URL=http://127.0.0.1:5268 \
TOURIST_CONNECTED_MANAGEMENT_URL=http://127.0.0.1:18170 \
TOURIST_CONNECTED_PROVIDER_URL=http://127.0.0.1:18368 \
TOURIST_CONNECTED_POSTGRES_CONTAINER=tourist-t06-t07-approval-postgres-1 \
TOURIST_E2E_CAPTURES="$(mktemp -d)" \
node --test frontend/e2e/transport-connected.pw.mjs
```

`TOURIST_CONNECTED_POSTGRES_CONTAINER`를 지정하면 시험 데이터의 홀드 시각을 앞당겨 만료 알림과 다시 찾기를 검사한다. 별도 시연용 DB에만 지정한다. 직접 확인할 때는 결제하지 않고 홀드가 끝날 때까지 기다린다.

이 주소를 사용할 때는 WireMock 3.13.2를 `--port 18368 --bind-address 127.0.0.1`로 시작한다. 예약 앱에는 위 프로필과 `--server.port=18169 --management.server.port=18170 --tourist.lodging.toss.base-url=http://127.0.0.1:18368 --tourist.lodging.toss.secret-key=wiremock-transport`를 전달한다. 프런트는 `cd frontend && VITE_USE_MOCK=false VITE_API_PROXY_TARGET=http://127.0.0.1:18169 npm run dev -- --host 127.0.0.1 --port 5268`로 시작한다.

## 통합본 직접 확인

[5268 통합 화면](http://127.0.0.1:5268/)에서 **체험 계정으로 시작**을 선택한다. 비밀번호 입력 없이 별도 회원을 만들 수 있다. 확인 서버는 토스 테스트 키로 기동하며 자동 시험은 로컬 WireMock을 사용한다.

1. 해운대 지도에서 일반 교통을 장바구니에 담고 좌석을 홀드한다. 결제 확정 직전에 관리 포트의 소비자를 멈춘 뒤 토스 테스트 결제를 끝낸다. **내 예약 보기**에 반영 대기가 표시된다. 소비자를 다시 켜면 상세와 결제 알림이 갱신된다.
2. 확정 상세에서 **예약 취소 → 예약 취소 확정**을 누른다. 영수증의 금액과 **교통편 다시 검색하기**로 열린 검색 폼을 확인한다. 지난 예약과 알림 종에서 취소 상태를 확인한다.
3. 다른 운행편의 좌석을 먼저 홀드한 뒤 결제 없이 5분 기다린다. 알림 종의 만료 알림에서 예약 상세를 열고 **다시 찾기**로 이동한다.
4. 해운대 주변 숙소의 미래 날짜를 예약하고 테스트 결제한다. 내 예약에서 취소하면 결과 창의 **날짜 바꿔 다시 찾기**, **주변 숙소 보기**, **홈으로**, **장바구니** 중에서 선택할 수 있다. 각 링크는 취소 결과 창에서 선택하므로 여러 링크는 별도 예약으로 확인한다.

수동 확인에서 소비자를 멈추고 재개하는 명령은 다음과 같다.

```sh
curl -fsS -H 'Content-Type: application/json' -d '{"running":false}' http://127.0.0.1:18170/actuator/reservationconsumer
curl -fsS -H 'Content-Type: application/json' -d '{"running":true}' http://127.0.0.1:18170/actuator/reservationconsumer
```

## T08 접점

일반 예매는 `TransportQueries` 운행편·좌석 조회와 `TransportBookings` 시작·조회·취소 인터페이스를 사용한다. `HolidayTripGate`는 `transport.holiday_event`와 `transport.holiday_event_route`의 행사와 출발일을 확인한다. 행사 대상 일반 예약은 장바구니 시작, 좌석 홀드, 결제 준비·승인에서 거절한다. T08은 교통 V4 행사 정의와 같은 `transport.seat_inventory`를 사용할 수 있다. 이미 V20 이상이 적용된 개발 DB에 V4를 처음 넣을 때는 Flyway 역순 적용을 허용하는 통합 절차가 필요하다.

일반 확정 메시지는 `tourist.transport.reservation.v1`의 `transport.reservation.confirmed`이다. 키 `aggregateId`는 `T-` 예약 번호, 재전달 중복 키는 `eventId` UUID, 예약별 순서는 `payload.revision`이다. 샘플 복원 메시지는 `payload.snapshot=true`로 표시한다. 명절 입장 종료는 T08 명절 예약 흐름에서 별도 이벤트로 정의한다.
