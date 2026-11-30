---
title: 해운대 숙소 예약 데모
date: 2026-11-30
type: guide
area: [lodging, booking, deploy]
status: draft
related: [docs/guides/deploy.md, deploy/local/lodging-demo-check.sql]
---

# 해운대 숙소 예약 데모

## 직접 예약하기

배포 후 [숙소 예약 데모](https://tourist-ochre.vercel.app/?view=stay-dates&lodgingId=900000001)를 연다. 서비스 첫 화면과 지도 **숙소 목록**에도 같은 링크가 있다. 상세와 객실 조회는 비로그인 상태에서 열리고, 일정을 담으려면 로그인한다. **체험 계정으로 시작**을 선택하면 비밀번호 없이 계속할 수 있다.

1. **해운대 예약 데모 숙소**에서 **데모 스탠더드 더블**과 인원 **1명**을 확인한다. 2026-11-30 기준 체크인 12월 15일, 체크아웃 12월 16일로 맞추면 총 **₩12,300**이다. 이후에는 서울 기준 내일과 모레를 선택한다. 빈 링크는 내일부터 2박, 1명으로 열려 총 **₩24,600**이다.
2. **일정에 담기** → **장바구니** → **예약하기**를 누른다. 체험용 투숙자 이름을 입력하고 **결제로 계속**을 누른다.
3. **테스트 결제창 열기**에서 토스 테스트 카드 인증을 진행한다. 결제가 승인되면 **예약 완료**에서 예약 번호를 확인한다. **내 예약 보기** 또는 [/reservations](https://tourist-ochre.vercel.app/reservations)에서 같은 계정의 확정 예약을 확인한다.
4. 상세 화면에서 **예약 취소**로 환불 예상액을 확인한다. 체크인까지 남은 시간에 따라 기존 환불 정책을 적용하고, 환불액은 천 원 단위로 내림한다. 취소 완료 후 해당 객실을 다시 예약할 수 있다.

이 숙소는 가상이다. 1박당 ₩12,300은 예시 요금이고, 토스 테스트 모드의 카드 승인·환불은 결제수단에 청구하거나 입금하지 않는다. 날짜마다 총 4실이 있다. 같은 날짜가 만실이면 다른 날짜를 고른다. 기존 예약의 홀드가 만료되거나 확정 예약을 취소하면 재고가 복구된다. [토스 API 키 안내](https://docs.tosspayments.com/reference/using-api/api-keys)

날짜나 인원을 바꾸면 주소에 반영된다. 편집한 주소를 복사해 열거나 새로고침하고, 체험 계정 로그인 후 장바구니에서 뒤로 돌아왔을 때 같은 날짜와 인원, 금액을 확인한다. 날짜가 누락됐거나, 오늘보다 과거이거나, 날짜 범위가 유효하지 않으면 내일부터 2박으로 열린다. 인원은 1~8 사이의 숫자 한 자리만 받으며 기본값은 1명이다.

## 운영 반영

1. 지도 릴리스와 독립 검토 및 사용자 로컬 확인이 끝난 뒤 통합 소스 SHA를 고정한다. 기존 [배포 가이드](deploy.md#4-ghcr와-argo-cd)의 이미지 태그 PR 및 Vercel 절차를 따른다.
2. `booking-payment`의 시크릿 키와 Vercel 운영 `VITE_TOSS_CLIENT_KEY`가 같은 토스 테스트 상점의 키 쌍인지 확인한다. 허용 접두사는 서버 `test_sk_` 또는 `test_gsk_`, 브라우저 `test_ck_` 또는 `test_gck_`다. 키 값은 로그나 결과물에 기록하지 않는다.
3. 운영 DB의 `lodging.flyway_schema_history`에 V9가 아직 기록되지 않았는지 확인한다. `lodging.lodging`에서 ID `900000001` 또는 `(source, source_id) = ('tourist_demo', 'haeundae-booking')`가 이미 있으면 출처를 확인하고 진행을 멈춘다. 기존 행과 충돌하면 Flyway가 트랜잭션을 중단한다.
4. 기존 수집기 이미지의 숙소 생성 작업이 끝난 상태에서 새 collector 이미지를 적용한다. `collector-roll`이 정지 상태라면 유지한다. 승인된 이미지로 아래 V9 작업을 먼저 끝낸 뒤 booking-app을 적용한다. 새 프런트는 booking-app 준비 상태와 아래 API 확인 뒤 배포한다.
5. 운영 Vercel에서 `/api/lodging/properties/900000001?checkIn=내일&checkOut=모레&guests=1`를 ISO 날짜로 조회한다. HTTP 200, **해운대 예약 데모 숙소**, 객실 1종, 총액 12300을 확인한다. 해운대 일반 목록에 같은 이름이 섞이지 않는지 점검한다. 운영 고객 숙소에는 예약, 취소, 재고 초기화 시험을 실행하지 않는다.
6. 앞의 데모 시나리오로 확인한다. 기록할 때는 사용한 날짜, 확정 상태, 취소 후 재조회 결과만 남긴다. 이상이 있으면 프런트를 이전 배포로 되돌려 진입을 숨기고, DB를 보존한 채 V9를 포함하는 booking-app에서 수정한다. V9 이전 앱에는 데모의 결제 키 제한과 일반 검색 제외가 없다.

### V9를 별도 작업으로 적용하기

운영 SQL을 적용할 때 대상 클러스터와 운영 Supabase 연결을 확인한다. `lodging.flyway_schema_history`의 현재 버전은 V8이어야 한다. 이미 V9라면 이력 성공 여부와 데모 행을 확인한 뒤 다음 단계로 간다. `RELEASE_SHA`에는 검토와 승인이 끝난 전체 이미지 태그를 지정한다.

```bash
set -euo pipefail
[[ "${RELEASE_SHA:?}" =~ ^[0-9a-f]{40}$ ]]
kubectl set image --local -f deploy/k8s/jobs/lodging-demo-migrate.yaml \
  "migration=ghcr.io/lebind12/tourist-booking-app:$RELEASE_SHA" -o yaml |
  kubectl create -f -
kubectl -n tourist wait --timeout=330s --for=condition=complete job/booking-lodging-v9
kubectl -n tourist logs job/booking-lodging-v9
```

Job은 migrator 연결과 CA로 숙소 V9까지만 적용하고 종료한다. 완료 뒤 숙소 V9의 성공 이력, 데모 숙소와 객실 행, 다음 60일 재고를 읽어서 확인한다. Job이 실패하면 로그를 보존하고 원인을 해결한 뒤 작업을 다시 실행한다. 완료된 Job은 결과를 기록한 뒤 정리한다.

`reservation-events` 예약 앱은 일반 기동에서 Flyway를 실행하지 않는다. 시작할 때와 매일 00:05에 데모 객실의 누락된 숙박일만 채운다. 기존 가격·재고·홀드·판매 수량은 보존한다. `local-readonly` 프로필은 재고 갱신과 마이그레이션을 모두 끈다. 수집기는 데모 전용 숙소에 일반 생성 객실이나 예시 리뷰를 추가하지 않는다.

## 격리 환경에서 검증하기

검토 환경은 PostgreSQL `tourist_lodging_demo` (`127.0.0.1:55449`), Kafka `127.0.0.1:19049`, WireMock `127.0.0.1:18487`로 구성한다. 이 DB에는 데모와 검증용 체험 계정만 있다. 운영 DB에 아래 시험을 연결하지 않는다.

- [로컬 Toss 테스트 데모](http://127.0.0.1:5351/?view=stay-dates&lodgingId=900000001)는 booking-app `18493`을 사용한다. Chromium에서 실제 토스 PC 샌드박스 응답 HTTP 200을 확인했다. 카드 인증과 실제 토스 테스트 승인 왕복은 직접 확인 항목이다. 테스트 키는 기존 로컬 키 보관 위치에서 주입한다.
- [로컬 WireMock 데모](http://127.0.0.1:5349/?view=stay-dates&lodgingId=900000001)는 booking-app `18485`을 사용한다. 자동 시험은 결제 SDK 응답과 토스 승인·환불을 모사한다. 격리 PostgreSQL과 예약 앱, Kafka, 브라우저는 실제로 연결한다.

검토 환경을 다시 실행할 때에는 기존 [연결 시험](../changes/2026-11-29-T082-t05-connected.md)의 Java 21과 WireMock 기동 절차를 따른다. 예약 앱에 격리 JDBC URL, 로컬 역할 비밀번호, P-256 서명 키를 전달하고, 다음 설정으로 실행한다.

| 과정 | 설정 |
|---|---|
| 예약·취소 브라우저 시험 | 프로필 `lodging-wiremock,reservation-events`, 외부 포트 18485, 관리 포트 18486, 토스 base URL `http://127.0.0.1:18487`, 테스트 접두사의 WireMock 전용 비밀값, `TOURIST_KAFKA_BOOTSTRAP_SERVERS=127.0.0.1:19049`, `TOURIST_AUTH_COOKIE_SECURE=false` |
| WireMock 프런트 | `VITE_USE_MOCK=false VITE_API_PROXY_TARGET=http://127.0.0.1:18485 VITE_TOSS_CLIENT_KEY=test_ck_lodging_local npm --prefix frontend run dev -- --host 127.0.0.1 --port 5349 --strictPort` |
| 동시 홀드 시험 | 같은 격리 DB를 쓰는 루프백 서버 18490. `TOURIST_LODGING_HOLD_SECONDS=12`, `TOURIST_LODGING_HOLD_SWEEP_MS=1000`, 동시 요청 상한 32 |
| 실제 테스트 창 확인 | 프로필 `reservation-events`, 예약 앱 18493, Toss 테스트 키 쌍, 프런트 5351 및 18493으로의 프록시 |
| 조회 전용 확인 | 프로필 `local-readonly,reservation-events`, 예약 앱 18495, 관리 포트 18496, 같은 격리 JDBC URL |

`deploy/local/init-reservation-topic.sh`와 같은 세 토픽을 파티션 3개, 복제 계수 1로 만든다. 아래 명령에서 `LODGING_DEMO_DSN`은 격리 DB의 `booking_app` 세션을 가리킨다.

```sh
psql "$LODGING_DEMO_DSN" -v ON_ERROR_STOP=1 -f deploy/local/lodging-demo-check.sql

TOURIST_CONNECTED_URL=http://127.0.0.1:5349 \
TOURIST_CONNECTED_PROVIDER_URL=http://127.0.0.1:18487 \
TOURIST_LODGING_DEMO_TEST=1 \
node --test --test-name-pattern='public lodging demo' frontend/e2e/lodging-connected.pw.mjs

TOURIST_CONNECTED_URL=http://127.0.0.1:5349 \
TOURIST_LODGING_DEMO_TEST=1 \
node --test --test-name-pattern='demo detail' frontend/e2e/lodging-connected.pw.mjs

TOURIST_LODGING_DEMO_RACE_API=http://127.0.0.1:18490 \
node --test --test-name-pattern='demo stock' frontend/e2e/lodging-connected.pw.mjs
```

SQL 시험은 전체 변경을 롤백한다. 브라우저 시험은 데모 예약을 취소한다. 동시 홀드 시험의 네 홀드는 12초 설정으로 만료된다. 검토가 끝나면 위 포트의 전용 예약 앱과 Vite, WireMock을 중지한다. 격리 Kafka를 내리고 55449 연결 종료를 조율자에게 알린다. DB 컨테이너와 볼륨은 정리 담당자가 제거한다.
