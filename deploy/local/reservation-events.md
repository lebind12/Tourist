---
title: 예약 이벤트 로컬 실행
date: 2026-11-29
type: guide
area: [events, local]
status: active
related: [docs/plans/2026-11-29-t07-events-cart.md, docs/adr/0007-outbox-events.md]
---

# 예약 이벤트 로컬 실행

저장소 루트에서 [로컬 실행 안내](../../README.md#로컬-실행)에 따라 `deploy/local/.env`와 예약 앱 서명 키를 준비한다. Kafka와 PostgreSQL이 준비되면 토픽을 만든다.

```sh
docker compose -f deploy/local/compose.yaml --env-file deploy/local/.env up -d --wait postgres kafka
./deploy/local/init-reservation-topic.sh
```

`tourist.lodging.reservation.v1`의 로컬 파티션은 3개이고 복제 계수는 1이다. 스크립트는 같은 토픽으로 다시 실행할 수 있다. 예약 번호를 Kafka 키로 쓰므로 운영 중인 토픽의 파티션 수를 바꾸면 기존 예약의 후속 이벤트가 다른 파티션으로 갈 수 있다.

예약 앱을 시작하는 터미널에서 `.env`를 읽은 뒤 다음 환경 변수를 설정하고, 기존 예약 앱 실행 명령을 사용한다.

```sh
export SPRING_PROFILES_ACTIVE=reservation-events
export TOURIST_KAFKA_BOOTSTRAP_SERVERS="localhost:${TOURIST_KAFKA_PORT:-9092}"
```

Compose 네트워크 내부에서 실행하는 앱은 `kafka:9092`를 사용한다. 예약 앱 배포에도 `reservation-events` 프로필을 켜야 아웃박스 전달기와 회원 소비자 그룹 `tourist-member-reservation-view-v1`이 시작된다. 표에 반영한 뒤 Kafka 위치를 기록한다. 이미 처리한 UUID를 다시 읽으면 표시 행과 알림은 그대로 유지된다.

## v1 메시지

Kafka 값은 UTF-8 JSON이다. 봉투 필드는 `eventId`와 `accountId`(UUID), `type`, `aggregateId`(예약 번호), `occurredAt`(ISO 8601), `schemaVersion`(1), `payload`이다. T11의 OpenTelemetry Java 에이전트가 HTTP 요청 스팬을 생성하고 들어오는 W3C 컨텍스트를 이어받는다. 예약 상태를 저장할 때 그 활성 스팬에서 `traceparent`와 선택적인 `tracestate`를 캡처한다. 전달기는 저장한 컨텍스트를 활성화해 Kafka로 보내고, 회원 소비자는 레코드 헤더를 표시 행 처리 스팬의 부모로 사용한다. 활성 스팬 없이 실행된 일괄 작업이나 계측을 끈 로컬 실행에서는 아웃박스의 추적 열이 비어 있을 수 있다. [T11 관측 계획](../../docs/plans/2026-11-29-t11-observability.md)

| 이벤트 종류 | `payload.status` | 알림 |
| --- | --- | --- |
| `lodging.reservation.held` | `PAYMENT_PENDING` | 없음 |
| `lodging.reservation.confirming` | `CONFIRMING` | 없음 |
| `lodging.reservation.confirmed` | `CONFIRMED` | 결제 확정 |
| `lodging.reservation.expired` | `EXPIRED` | 홀드 만료 또는 결제 실패 |
| `lodging.reservation.cancelled` | `CANCELLED` | 취소 완료 |

`payload`에 `title`, `startsAt`, `endsAt`, 원 단위 정수 `amount`, `status`를 넣는다. 결제 실패로 만료된 예약은 `paymentFailed: true`를 추가한다. 상세 조회에 필요한 값은 `display`에 `detail`, `party`, `paidAt`, `point`, `selection`을 넣어 보낸다. 봉투의 데이터는 위 표시 필드와 식별자로 제한한다.

## 연결 화면에서 확인

1. 위에서 만든 Kafka 토픽과 PostgreSQL을 실행한 채 [부산 표본](../../docs/guides/data-collection.md)을 적재한다. 예약 앱을 시작하는 터미널에서 `SPRING_PROFILES_ACTIVE=reservation-events`를 설정한다. 만료를 빠르게 확인하려면 시작 전에 `TOURIST_LODGING_HOLD_SECONDS=20`을 지정한다.
2. 예약 앱을 시작하고 프론트 터미널에서 `cd frontend && VITE_USE_MOCK=false VITE_API_PROXY_TARGET=http://localhost:8080 npm run dev`를 실행한다. 기본 주소는 `http://localhost:5173/`이다.
3. 체험 계정으로 들어가 지도에서 숙소를 장바구니에 담고 예약을 시작한다. 홀드가 끝난 뒤 내 예약과 알림 종을 열어 만료 행과 읽지 않은 알림을 확인한다. 목록과 알림은 페이지를 연 채 약 30초마다 갱신된다. 알림을 열면 읽음으로 저장되고 예약 상세의 **다시 찾기**가 해당 숙소 이름과 ID를 담은 지도 검색으로 이동한다.
4. 확정·취소를 시연할 때는 T05의 테스트 결제 환경에서 예약하고 알림을 확인한다. 취소된 예약은 지난 예약에 표시된다.

[연결 모드 만료 전후 캡처](../../docs/changes/2026-11-29-T004-t07-reservation-events.md)

### 승인 시연과 회원 소비자 제어

`SPRING_PROFILES_ACTIVE=reservation-events,reservation-events-demo`로 예약 앱을 띄우면 HTTP와 관리 포트는 각각 루프백의 `18107`, `18117`이다. 장바구니 홀드는 120초이고, 결제 확인 중 상태를 볼 수 있도록 테스트 승인 요청을 45초 지연한다. 프런트는 `VITE_USE_MOCK=false VITE_API_PROXY_TARGET=http://127.0.0.1:18107 npm run dev -- --host 127.0.0.1 --port 5207`로 띄운다. 시연에서 사용하는 토스 테스트 변수는 `/Users/woolee/Tourist/.env`의 `TOSS_CLIENT_KEY`와 `TOSS_SECRET_KEY`다. 프런트 실행 시 클라이언트 키는 `VITE_TOSS_CLIENT_KEY`로 전달한다.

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

봉투 파싱, 예약 번호 키, 지원 버전·종류, 필수 표시 값 검증에 실패한 레코드는 `member.dead_reservation_event`에 즉시 격리한다. NUL 같은 DB 저장 불가 값과 필드 검사 제약 위반도 회원 트랜잭션을 롤백한 뒤 격리한다. 원본 키와 값은 바이트로 보존한다. 격리가 저장되면 Kafka 위치를 기록하고 같은 파티션의 뒤 이벤트를 처리한다. DB 연결이나 격리 저장·커밋이 실패하면 위치를 유지해 다시 시도한다.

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

새 DB에서 Flyway를 실행하면 V6 다음에 V20 이상의 회원 마이그레이션이 적용된다. 1단계 브랜치에서 이미 회원 V20을 설치한 로컬 DB는 통합 브랜치의 첫 실행에 `TOURIST_MIGRATION_MEMBER_OUT_OF_ORDER=true`를 지정해 V6을 적용한다. 성공한 뒤 다음 실행부터 그 환경 변수를 해제한다. 두 업그레이드 경로는 `./gradlew :booking-app:test --tests '*ReservationMigrationTest'`로 확인할 수 있다.
