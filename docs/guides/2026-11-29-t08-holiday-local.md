---
title: 명절 특별 예매 직접 사용
date: 2026-11-29
type: guide
area: [holiday, admin]
status: draft
related: [docs/plans/2026-11-29-t08-holiday-queue.md]
---

# 명절 특별 예매 직접 사용

사용자 확인용 서버는 [명절 예매](http://127.0.0.1:5328/holiday/t08-task7-approval)와 [관리자 관제](http://127.0.0.1:5328/admin/queue)에서 열린다. 같은 브라우저의 탭 두 개에서 열면 관제에 표시되는 내 점을 확인할 수 있다. 관리자 공개 계정은 `admin-demo` / `tourist-demo`다. 좌석 확인에는 명절 예매 화면의 체험 계정을 쓸 수 있다.

관리자 혼잡 실행과 같은 줄에서 대기하려면 [통합 시연](../../deploy/local/holiday-traffic-demo.md)을 사용한다. 기존 명절 예매 북마크도 같은 대기열에 연결된다.

## 확인 순서

1. [오픈 예정 행사](http://127.0.0.1:5328/holiday/t08-task7-user-countdown)에서는 오픈까지 남은 시간 동안 **줄 서기**가 비활성화된다. 오픈 시각이 지나면 버튼을 누를 수 있다. 이미 열린 행사의 오픈 전 화면을 다시 확인하려면 로컬 DB에서 새 행사와 미래 오픈 시간을 준비한다.
2. 명절 예매 탭에서 줄을 서면 대기 순번이 줄어든다. 대기 중 새로고침하고 다시 줄을 서면 새 번호표를 받는다. 앞에 다른 대기자가 있는 경우 새 번호표는 그 뒤에 발급된다.
3. 입장 후 로그인하고 운행편과 좌석을 고른다. **결제하기**를 눌러 토스 테스트 결제를 마치고 **내 예약 보기**에서 확정된 예약을 확인한다.
4. 첫 창에서 운행편 목록이나 좌석 선택 화면을 유지한 상태로 같은 브라우저의 두 번째 창에서 다시 줄을 선다. 두 번째 창으로 입장해도 같은 계정이면 다른 창을 사용 중이라는 안내가 나온다. 새로고침으로 넘겨받는 경우에는 이전 창의 홀드가 원래 시각까지 유지된다.
5. 입장 뒤 10분간 사용하지 않으면 만료 화면과 **다시 줄 서기** 버튼이 나타난다. 대기열 관제에서는 대기·입장 표식, 입장 정원 수치와 별도로 좌석 선택·홀드·결제 집계를 확인한다.
6. 일반 교통에서 **서울 명절 시험역 → 부산 명절 시험역**, 내일 날짜로 찾으면 해당 운행편 카드에 **명절 특별 예매** 링크가 표시된다. 일반 예매를 요청하면 거절된다. 명절에서는 가족 좌석을 포함해 한 회원이 홀드하거나 결제한 표를 합쳐 4매까지 보유할 수 있다. **내 예약**에서 확정한 표를 취소하면 그 수만큼 다시 확보할 수 있다.

결제 결과를 확인하다 로그아웃됐다면 예매에 사용한 계정으로 다시 로그인한다. 조회가 잠시 끊기면 **다시 확인**으로 상태를 확인할 수 있다. 결제가 거절됐거나 이전 결제 결과를 찾을 수 없을 때, 서버가 유효한 결제 대기 홀드를 확인하면 **다른 결제수단으로 다시 시도**가 표시된다. 이전 만료 화면에 입장권 정보가 남아 있지 않으면 로그인한 뒤 **내 예약 보기**에서 결과를 확인한다.

체험용 토스 창에는 테스트 결제라는 표시가 나온다. 테스트 승인에는 토스가 제공하는 결제수단 인증 화면이 이어진다. [토스 테스트 환경](https://docs.tosspayments.com/guides/v2/get-started/environment)

대기열은 Redis, 좌석과 예약은 PostgreSQL을 쓴다. 결제가 확정되면 교통 예약 이벤트로 내 예약이 갱신되고, 입장 종료 이벤트를 받은 대기열 서버가 해당 입장권의 자리를 반환한다. 관제의 좌석 예매 집계는 대기열 서버가 행사 설정을 다시 읽을 때 갱신된다. 공개 관리자 계정은 행사 목록과 상세를 볼 수 있으며, 운영자 계정은 행사 삭제를 할 수 있다. 행사 등록과 수정은 시드 관리로 수행한다.

## 로컬에서 다시 실행

[README 로컬 실행](../../README.md#로컬-실행)을 따라 예약 앱의 PostgreSQL과 대기열 앱의 Redis, 두 앱이 공유하는 Kafka를 시작한다. 예약 앱과 대기열 앱은 `reservation-events` 프로필을 사용한다. 예약 앱의 `TOURIST_HOLIDAY_ADMISSION_JWKS_URL`은 대기열 앱의 `/holiday/.well-known/jwks.json`, 대기열 앱의 `TOURIST_QUEUE_ADMIN_JWKS_URL`은 예약 앱의 `/member/.well-known/jwks.json`을 가리킨다. `TOURIST_QUEUE_TRANSPORT_BASE_URL`에는 예약 앱 주소를 지정한다.

표본 편성이 필요하면 개발용 데이터베이스에 [명절 예매 시드](../../deploy/local/holiday-booking-fixture.sql)를 적용한다. 이 시드는 용량 2, 좌석 4개가 있는 `t08-paid-local` 행사를 만든다. 관제용 `TOURIST_QUEUE_MONITOR_EVENT_ID`도 같은 행사 ID로 지정한다. 토스 테스트 클라이언트 키는 Vite의 `VITE_TOSS_CLIENT_KEY`에, 테스트 시크릿 키는 예약 앱의 `TOSS_SECRET_KEY`에 넣는다. 로컬 HTTP로 확인할 경우 예약 앱의 `TOURIST_AUTH_COOKIE_SECURE=false`가 필요하다.

```sh
cd frontend
npm ci
VITE_USE_MOCK=false \
VITE_API_PROXY_TARGET=http://127.0.0.1:8080 \
VITE_QUEUE_PROXY_TARGET=http://127.0.0.1:8081 \
npm run dev -- --host 127.0.0.1 --port 5328 --strictPort
```

## 개발 및 배포 경로

개발 환경은 아래 Vite 대상에서 `/api`를 뺀 경로를 호출한다. 배포 시 Vercel은 `/api/:path*`를 게이트웨이로 보낸다. 게이트웨이 규칙이 예약 앱과 대기열 앱을 구분한다.

| 브라우저 경로 | Vite 및 게이트웨이 대상 | 배포 진입점 |
| --- | --- | --- |
| `/holiday/{eventId}`, `/holiday/{eventId}/payment-return` | 명절 앱 HTML | `/holiday.html` |
| `/admin/queue`, `/admin/events` | 관리자 앱 HTML | `/admin.html` |
| `/api/holiday/events/{eventId}/queue-tickets/**`, `/api/admin/queue` | 대기열 앱 | `/api/:path*` |
| `/api/holiday/events/**`의 행사·운행편·좌석·결제, `/api/admin/events/**`, `/api/admin/auth/login` | 예약 앱 | `/api/:path*` |
| `/api/member/**`, `/api/cart/reservations/**`, `/api/transport/reservations/**` | 예약 앱 | `/api/:path*` |

[개발 프록시](../../frontend/vite.config.ts), [Vercel rewrites](../../frontend/vercel.mjs), [게이트웨이](../../deploy/k8s/gateway.yaml)에 해당 규칙이 있어 이번 연결에서 배포 경로 파일을 수정할 필요가 없다.

예약 앱의 모든 인스턴스에 `X-Transport-Hold-Elapsed` 지원을 먼저 배포한 뒤 명절 화면을 배포한다. 구버전 예약 앱은 만료된 홀드도 이 헤더 없이 `PAYMENT_PENDING`으로 응답할 수 있다. 이때 다시 시도 버튼이 표시될 수 있다. 버튼을 누른 뒤 결제 준비에서 서버가 HTTP 410으로 만료를 확인하면 화면은 예매 시간이 지났다고 안내하며 승인 요청을 보내지 않는다.

## 자동 검증

`frontend/e2e/t08-booking-connected.pw.mjs`는 브라우저에서 토스 JavaScript SDK를 대역으로 바꾸고, 서버의 승인 요청에는 루프백 대역으로 응답한다. 실제 토스 테스트창이 표시되는지는 별도 브라우저에서 확인했다. Vite는 실제 예약·대기열 서버에 연결한다. 전용 실행에서 예약 앱의 `tourist.lodging.toss.base-url`을 대역 포트로 지정하고 `TOURIST_E2E_HOLIDAY_EVENT`, `TOURIST_QUEUE_LOCAL_ADMIN_TOKEN`, `VITE_API_PROXY_TARGET`, `VITE_QUEUE_PROXY_TARGET`을 설정한다. 좌석이 4개씩 있는 운행편 2개와 출발·도착역의 ID를 준비한다. 역 ID는 `TOURIST_E2E_HOLIDAY_FROM`과 `TOURIST_E2E_HOLIDAY_TO`에 넣는다. 그런 뒤 `TOURIST_E2E_HOLIDAY_EXTENDED=true`를 켜면 두 번째 창, 4매 한도, 취소 및 재구매 시나리오도 실행한다. 같은 Kafka를 여러 독립 로컬 구성에서 공유할 때는 대기열 앱의 `tourist.queue.admission-consumer-group`에 구성별 그룹을 지정한다. 같은 Redis를 사용하는 배포 복제본은 그룹을 공유한다. 결제 복귀 회귀 시험은 회원·예약 API 응답을 대역으로 바꾸고 Chromium에서 결과 문구와 승인 호출 횟수를 확인한다. 실제 예약 서버와 연결한 시험은 별도 표본 행사마다 `TOURIST_E2E_HOLIDAY_APPROVAL_FAILURE=before-request` 또는 `after-response`로 요청·응답 유실을 재현한다. `decline-pending`과 `decline-confirming`은 거절 응답이 유실됐을 때 조회가 시작되는 두 시점을 검증한다. `upgrade-recorded`, `upgrade-missing`, `upgrade-keyless`는 이전 브라우저에 남은 확인 중 주문의 거절 기록 또는 결제 키가 있는지에 따라 결과 복구와 새 결제를 검증한다. `upgrade-submitted-recorded`와 `upgrade-submitted-missing`은 이전 형식의 제출 기록도 같은 방식으로 확인한다. 첫 경우에는 결제 결과 화면의 시계를 5분 앞당긴다.

```sh
node --test frontend/e2e/t08-booking-connected.pw.mjs
node --test frontend/e2e/t08-payment-return.pw.mjs
```
