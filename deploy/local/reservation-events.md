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

## 2단계 연결

숙소 마이그레이션에서 [공통 아웃박스 SQL](../../backend/shared/src/main/resources/dev/tourist/shared/events/outbox.sql)의 `${schema}`를 `lodging`으로 지정한다. 예약 행을 변경한 JDBC 연결에서 `JdbcOutbox.append`를 호출하고, 같은 예약의 변경 트랜잭션은 원본 예약 행 잠금으로 직렬화한다. 앱 수명 주기에 `OutboxRelay.schedule`과 `KafkaEventPublisher` 종료를 연결한다.

회원 API는 `member.reservation_view`와 `member.notification`을 조회한다. 계약 상태로 변환할 때 `CONFIRMING`은 `PAYMENT_CHECKING`으로, `PAYMENT_PENDING`은 장바구니의 홀드 상태로 처리한다. 취소 표시 행은 지난 예약에 남긴다. 기존 DB에서 V20을 올리기 전에 함께 출시할 낮은 번호 마이그레이션을 포함한 통합 브랜치를 사용한다. V20이 먼저 설치된 DB의 낮은 번호 적용 방식은 통합 시 정한다.
