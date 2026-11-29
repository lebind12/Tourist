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

Compose 네트워크 내부에서 실행하는 앱은 `kafka:9092`를 사용한다. 이 프로필에서 회원 소비자 그룹 `tourist-member-reservation-view-v1`이 시작된다. 표에 반영한 뒤 Kafka 위치를 기록한다. 이미 처리한 UUID를 다시 읽으면 표시 행과 알림은 그대로 유지된다.

## v1 메시지

Kafka 값은 UTF-8 JSON이다. 봉투 필드는 `eventId`와 `accountId`(UUID), `type`, `aggregateId`(예약 번호), `occurredAt`(ISO 8601), `schemaVersion`(1), `payload`이다. 추적 정보가 있으면 `traceparent` 헤더에 둔다.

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

## 따라잡기 시험과 지표

```sh
cd backend && ./gradlew :booking-app:test --tests '*ReservationEventCatchUpTest'
```

시험은 회원 소비자만 멈추고, 전달기는 실행한 채 실제 예약 10건에 홀드와 만료를 발생시킨다. Kafka에 기록된 이벤트 20건을 확인하고 소비자를 켠 뒤 만료 표시 행과 알림이 각각 10건인지 검사한다.

- `tourist.member.reservation.events.pending`은 현재 배정된 파티션에서 마지막 Kafka 위치와 커밋한 위치의 차이를 합친 값이다. 약 5초마다 갱신하며 측정 전이나 연결이 끊긴 동안 값은 `-1`이다.
- `tourist.member.reservation.events.age`는 최근 이벤트의 발생 시각부터 회원 트랜잭션 적용까지 걸린 시간이다. `MANAGEMENT_ENDPOINTS_WEB_EXPOSURE_INCLUDE=health,metrics`를 지정한 로컬 관리 주소의 `/actuator/metrics`에서 두 지표를 읽을 수 있다.

## 기존 데이터와 예약 순서

숙소 V7은 기존 예약의 표시 정보를 아웃박스에 한 번 기록한다. 이 데이터에도 기존 상태와 장바구니 정리는 적용하며, 과거 알림은 다시 만들지 않는다. 새 이벤트는 `payload.revision`으로 같은 예약의 변경 순서를 구분한다. 결제 거절 후 대기로 돌아가는 등 시간이 같을 수 있는 상태 변경도 최신 원본에 맞춰 적용한다.

통합 브랜치에서 Flyway를 실행하면 V6, V20, V21 순서로 회원 마이그레이션이 적용된다. 1단계 브랜치에서 이미 회원 V20을 설치한 로컬 DB는 통합 브랜치의 첫 실행에 `TOURIST_MIGRATION_MEMBER_OUT_OF_ORDER=true`를 지정해 V6을 적용한다. 성공한 뒤 다음 실행부터 그 환경 변수를 해제한다.
