# Tourist 공개 API

이 문서는 상담 없는 릴리스의 서비스·명절 예매·관리 API를 다룬다. 표와 예시의 경로는 Gateway 기준이다. 브라우저에서는 사이트와 같은 출처에서 앞에 `/api`를 붙인다. 예를 들어 `GET /tour/attractions`는 프런트엔드에서 `GET /api/tour/attractions`로 호출한다. Vercel이 `/api`를 제거하고 Gateway로 전달한다. 공급자 웹훅은 Gateway의 HTTPS 경로에 등록한다.

| Gateway 경로 | 처리 서비스 |
|---|---|
| `/system/ping`, `/member`, `/tour`, `/lodging`, `/transport`, `/cart` | 예약 앱 |
| `/holiday/events`, 행사 상세 및 `/trips` 하위 | 예약 앱 |
| 행사별 `/queue-tickets`와 하위 경로, `/holiday/.well-known/jwks.json`, `GET /admin/queue` | 명절 대기열 앱 |
| `/admin/auth`, `/admin/payments`, `/admin/events` | 예약 앱 |
| `/admin/traffic` | 트래픽 생성기 |

상담·Project RAG와 내부 대기열 제어 API는 이 릴리스의 공개 경로에 포함되지 않는다. 관리자 화면의 `/admin`은 API 경로와 별개다. 배포 URL은 [저장소 안내](../README.md#배포-url)에서 확인한다. 아래 ID, 날짜, 토큰 및 금액은 요청 구조를 설명하기 위한 예시다.

## 인증과 역할

- 관광·교통 조회, 행사 조회와 번호표 발급에는 회원 로그인이 필요 없다. 보호된 회원 요청은 `Authorization: Bearer <member-token>`을 사용한다.
- 회원 가입·체험 시작·로그인은 900초짜리 액세스 토큰을 발급한다. 브라우저는 동일 출처의 `/api/member/auth/refresh`에 재발급 쿠키 `tourist_rt`를 보낸다. 쿠키 설정은 `HttpOnly`, `SameSite=Strict`, 기본 `Secure`, `Path=/api/member/auth`다. 재발급 때 쿠키가 회전하면 응답의 `Set-Cookie`가 갱신된다.
- 명절의 특별 운행편·좌석·결제에는 회원 토큰과 대기열에서 받은 입장권이 필요하다. 입장권은 `X-Holiday-Admission`으로, 같은 예매 창의 식별자는 `X-Holiday-Window`로 보낸다.
- 관리자 로그인으로 얻는 900초짜리 토큰은 회원 토큰과 별개다. 관리 요청은 `Authorization: Bearer <admin-token>`을 사용한다. 관리자 토큰의 JWT 대상은 `support-admin`이다.
- `DEMO`와 `OWNER`는 대기열, 숙소 결제·대사, 행사, 트래픽 상태를 조회할 수 있다. 두 역할 모두 트래픽 프리셋을 실행하고 실행 중인 트래픽을 중지할 수 있다. 사용자 지정 트래픽과 행사 삭제는 `OWNER`만 할 수 있다. `DEMO`에는 트래픽 재실행 대기 시간이 적용된다.

## 상태와 회원

| 요청 | 입력과 응답 |
|---|---|
| `GET /system/ping` | 예약 앱 확인. `200` 응답은 `{"status":"ok","service":"booking"}`이다. |
| `POST /member/auth/signup` | JSON `email`, `password`, `displayName`으로 가입한다. 성공 시 `201`과 회원 세션. |
| `POST /member/auth/trial` | 요청 본문 없이 체험 계정을 시작한다. 성공 시 `201`과 회원 세션. |
| `POST /member/auth/login` | JSON `email`, `password`로 로그인한다. 성공 시 `200`과 회원 세션. |
| `POST /member/auth/refresh` | 재발급 쿠키를 보내 새 액세스 토큰을 받는다. |
| `POST /member/auth/logout` | 재발급 세션을 해제한다. 성공 시 본문 없는 `204`. |
| `GET /member/me` | 회원 토큰으로 `id`, `displayName`, `kind`, `email`을 조회한다. |
| `GET /member/.well-known/jwks.json` | 회원·관리 토큰 서명을 확인하는 공개 키 집합을 조회한다. |

회원 세션 응답 예시.

```json
{
  "accessToken": "example-trial-access-token",
  "tokenType": "Bearer",
  "expiresIn": 900,
  "member": {
    "id": "9066f7e0-806d-4f8d-9a7b-bbd8dda00288",
    "displayName": "체험 사용자 4812",
    "kind": "trial",
    "email": null
  }
}
```

[시스템 OpenAPI](../contracts/system.yaml) · [회원 인증 OpenAPI](../contracts/member-auth.yaml)

## 관광지·숙소·일반 교통

| 요청 | 주요 입력 |
|---|---|
| `GET /tour/attractions` | 이름 `q`, 지역 `area`, 시군구 `sigungu`, 테마 `theme`. `page`는 0부터 시작하며 `size` 기본값은 20이다. |
| `GET /tour/attractions/{id}` | 관광지 ID. |
| `GET /tour/attractions/in-bounds` | `minLat`, `minLng`, `maxLat`, `maxLng`는 필수다. `limit`으로 응답 건수를 제한한다. 기본값 `selection=nearest`는 중심 거리순이다. `selection=distributed`는 전국에 고정한 격자를 쓴다. `selection=viewport`는 요청 경계를 16×16으로 나누고 데이터가 있는 각 칸에서 실제 좌표의 관광지를 먼저 한 곳씩 고른다. |
| `GET /tour/recommendations` | 필수 `kind=rising` 또는 `kind=quiet`, 선택 `limit`. |
| `GET /lodging/properties` | `attractionId` 또는 `bounds=서,남,동,북`. 숙박일은 `checkIn`, `checkOut`을 함께 넣는다. 인원 `guests`, 가격 범위, 정렬, 페이지 조건은 숙소 계약을 참조한다. |
| `GET /lodging/properties/{lodgingId}` | 숙소 ID. 관광지와 날짜·인원을 선택적으로 지정할 수 있다. |
| `GET /lodging/properties/{lodgingId}/reviews` · `POST /lodging/properties/{lodgingId}/reviews` | 리뷰 조회와 작성. 작성에는 회원 토큰과 숙소 계약의 리뷰 본문이 필요하다. |
| `POST /lodging/alternatives` | 원래 예약의 숙소·객실 ID, 숙박일, 인원으로 대체 객실을 찾는다. |
| `GET /transport/stops` | 정류장 이름 `q`, 교통 수단 `mode`. |
| `GET /transport/trips` | 출발·도착 정류장 ID `from`, `to`, 운행일 `date`, 인원 `passengers`가 필수다. |
| `GET /transport/routes/{routeId}` · `GET /transport/trips/{tripId}/seats` | 노선 또는 운행편의 ID를 사용한다. 좌석 조회는 `date`를 선택적으로 받는다. |
| `POST /transport/alternatives` | JSON `tripId`, `date`, `grade`, `passengers`로 대체 운행편을 조회한다. |

예를 들어 브라우저에서 `GET /api/tour/attractions?q=해운대&page=0&size=20`을 보낸다. HTTP 클라이언트에서 직접 요청할 때는 한국어 쿼리를 URL 인코딩한다.

```json
{
  "items": [{"id": 1, "name": "해운대해수욕장", "contentType": "12", "lat": 35.1587, "lng": 129.1604}],
  "page": 0,
  "size": 20,
  "total": 1
}
```

[관광지 OpenAPI](../contracts/tour.yaml) · [숙소 OpenAPI](../contracts/lodging.yaml) · [교통 조회 OpenAPI](../contracts/transport.yaml)

## 장바구니·예약·결제

아래 장바구니와 예약 요청은 회원 토큰을 사용한다. 날짜는 계약에 따라 `YYYY-MM-DD`로 보낸다.

| 요청 | 주요 입력과 결과 |
|---|---|
| `GET /cart/items` · `POST /cart/items` | 장바구니 조회와 항목 추가. 추가할 때 `kind`는 `LODGING` 또는 `TRANSPORT`이며 `selection`은 종류별 계약을 따른다. |
| `PUT /cart/items/{itemId}` · `DELETE /cart/items/{itemId}` | 항목 ID로 내용을 교체하거나 삭제한다. 수정 본문은 추가와 같은 형식이다. |
| `POST /cart/items/{itemId}/start` | 숙소 예약을 홀드하거나 일반 교통 좌석 선택을 시작한다. `reservationId`를 후속 결제 경로에 사용한다. |
| `GET /cart/reservations` · `GET /cart/reservations/{reservationId}` | 예약 목록 또는 상세. 목록에는 `period=UPCOMING` 또는 `period=PAST`가 필수다. |
| `GET /cart/reservations/{reservationId}/cancellation-quote` · `POST /cart/reservations/{reservationId}/cancellation` | 취소·환불 견적을 먼저 확인한 뒤 취소한다. |
| `GET /cart/notifications` · `PUT /cart/notifications/{notificationId}/read` · `PUT /cart/notifications/read` | 알림 조회, 한 건 읽음, 전체 읽음. |
| `POST /lodging/reservations` · `GET /lodging/reservations/{id}` | 숙소·객실 ID, 숙박일, 인원으로 홀드를 만들고 예약 ID로 조회한다. |
| `POST /lodging/reservations/{id}/payment` · `POST /lodging/payments/confirm` | `guestName`을 보내 결제 주문을 준비한 뒤 승인한다. 승인 본문은 `orderId`, `paymentKey`, `amount`다. |
| `GET /lodging/reservations/{id}/cancellation-quote` · `POST /lodging/reservations/{id}/cancellation` | 숙소 예약의 취소 견적과 취소를 처리한다. |
| `GET /transport/reservations/{id}` · `PUT /transport/reservations/{id}/seats` | 일반 교통 예약 조회와 좌석 홀드. 좌석 본문과 결제 결과 조회용 `X-Transport-Payment-Key`는 교통 결제 계약을 참조한다. |
| `POST /transport/reservations/{id}/payment` · `POST /transport/payments/confirm` | 교통 결제 주문을 준비한 뒤 숙소와 같은 승인 본문으로 승인한다. |
| `POST /lodging/payments/webhook` · `POST /transport/payments/webhook` | 공급자 결제 이벤트 수신. 필요한 헤더와 이벤트 본문은 각 결제 계약을 따른다. |

숙소를 장바구니에 담을 때는 `GET /lodging/properties/{lodgingId}` 상세 응답의 `id`와 선택한 객실의 `rooms[].id`를 각각 `selection.lodgingId`, `selection.roomId`로 복사한다. 두 ID는 양의 정수 문자열로 보낸다.

`POST /cart/items` 숙소 요청과 `POST /cart/items/{itemId}/start`의 `200` 응답 예시.

```json
{"kind":"LODGING","selection":{"lodgingId":"23","roomId":"54","checkIn":"2027-01-29","checkOut":"2027-01-31","guests":2}}
```

```json
{"reservationId":"R-20551","holdExpiresAt":"2027-01-26T03:10:00Z"}
```

결제창을 열 때 준비 응답의 `orderId`, `amount`를 사용한다. 결제창에서 돌아온 뒤 `POST /lodging/payments/confirm`에 아래처럼 주문 ID와 결제 키, 금액을 보낸다.

```json
{"orderId":"lodging-R-20551","paymentKey":"example-payment-key","amount":232000}
```

승인 응답의 예약 상태를 읽어 확정 여부를 판단한다. 승인 결과가 불명확하면 예약을 다시 조회해 대사 결과를 확인한다. 홀드 만료와 좌석·객실 충돌은 오류 코드에 따라 다시 선택할 수 있다.

[장바구니·예약 OpenAPI](../contracts/cart.yaml) · [숙소 결제 OpenAPI](../contracts/lodging.yaml) · [교통 결제 OpenAPI](../contracts/transport-booking.yaml)

## 명절 예매

| 요청 | 주요 입력과 결과 |
|---|---|
| `GET /holiday/events` · `GET /holiday/events/{eventId}` | 공개 행사 목록과 상세. |
| `POST /holiday/events/{eventId}/queue-tickets` | 요청 본문 없이 번호표를 받는다. `201` 응답의 `id`, `sequence`, `pollAfterMs`를 사용한다. |
| `GET /holiday/events/{eventId}/queue-tickets/{ticketId}` | 서버가 준 `pollAfterMs`에 따라 상태를 조회한다. |
| `POST /holiday/events/{eventId}/queue-tickets/{ticketId}/admission` | 상태가 `ADMITTABLE`이면 입장권을 요청한다. `token`과 `expiresAt`을 받는다. |
| `GET /holiday/events/{eventId}/trips` · `GET /holiday/events/{eventId}/trips/{tripId}/seats` | 같은 회원·입장권·예매 창으로 특별 운행편과 좌석을 조회한다. |
| `PUT /holiday/events/{eventId}/trips/{tripId}/hold` · `DELETE /holiday/events/{eventId}/trips/{tripId}/hold` | JSON `seats`로 좌석을 홀드하거나 현재 홀드를 해제한다. |
| `POST /holiday/events/{eventId}/trips/{tripId}/hold/{holdId}/payment` | 예약 홀드 ID로 결제 주문을 준비한다. |
| `POST /holiday/events/{eventId}/trips/{tripId}/hold/{holdId}/payment/confirm` | 준비한 주문의 `orderId`, `paymentKey`, `amount`로 승인한다. |
| `GET /holiday/.well-known/jwks.json` | 입장권 검증용 공개 키 집합을 조회한다. |

번호표 `201` 응답과 입장 후 좌석 홀드 요청 예시.

```json
{"id":"ticket-5502","sequence":5502,"pollAfterMs":2000}
```

```json
{"seats":[{"coach":1,"seatId":"1A"}]}
```

[명절 예매 OpenAPI](../contracts/holiday.yaml) · [입장권 공개 키 라우트](../deploy/k8s/gateway.yaml)

## 관리자

| 요청 | 주요 입력과 결과 |
|---|---|
| `POST /admin/auth/login` | JSON `username`, `password`. 성공 시 `accessToken`, `tokenType`, `expiresIn`, `role`, `displayName`. |
| `GET /admin/queue` | 명절 대기열·입장·만료 집계. |
| `GET /admin/payments` | 숙소 결제 상태별 집계 `counts`, 확인 대상 `unknown`, 대사 `reconciliations`, 보상 `compensations`를 조회한다. |
| `GET /admin/events` · `GET /admin/events/{eventId}` | 운영 행사 목록 또는 상세와 수정 가능 여부를 조회한다. |
| `DELETE /admin/events/{eventId}` | `OWNER`가 행사 ID로 삭제한다. 성공 시 `204`. |
| `POST /admin/traffic/runs` | 프리셋을 시작한다. `OWNER`는 `CUSTOM`과 세부 옵션을 사용할 수 있다. 성공 시 `201`과 실행 정보. |
| `GET /admin/traffic/runs/current` · `DELETE /admin/traffic/runs/{runId}` | 현재 또는 마지막 실행을 조회하거나 실행 ID로 중지한다. |

트래픽 실행 요청과 숙소 대사 조회 응답 예시.

```json
{"preset":"NORMAL"}
```

```json
{"counts":{"pending":2,"checking":0,"confirmed":3,"expired":0,"cancelled":0},"unknown":[],"reconciliations":[],"compensations":[]}
```

[관리 OpenAPI](../contracts/admin.yaml)의 상담·챗봇 지표 경로는 이 릴리스 범위에서 제외한다.

## 오류 응답

앱 오류는 보통 `application/problem+json`으로 응답한다. HTTP 상태로 분기한 뒤 `code`를 확인한다. Gateway에서 라우트가 매칭되지 않으면 앱의 문제 JSON 없이 `404`가 올 수 있다.

| 상태 | 처리 기준 |
|---|---|
| `400` | 파라미터나 본문의 필수값·형식·범위를 확인한다. |
| `401` | 회원과 관리자 토큰 종류 및 만료를 확인한다. 회원 재발급이 실패하면 다시 로그인한다. |
| `403` | 해당 역할에 허용된 동작인지 확인한다. |
| `404` | 리소스 ID와 공개 경로, 메서드를 확인한다. |
| `409`, `410` | 행사 상태, 좌석·객실 충돌, 홀드와 번호표 만료 등 계약의 오류 코드를 확인한다. |
| `429` | 요청 한도를 넘었다. 응답에 `Retry-After`가 있으면 그 시간 뒤 다시 요청한다. |
| `502`, `503` | 공급자 또는 의존 서비스가 일시적으로 실패했다. 결제 승인 재시도 전에 현재 예약 상태를 확인한다. |

관리 토큰 없이 `GET /admin/payments`를 호출한 경우의 예시.

```json
{"type":"about:blank","title":"Unauthorized","status":401,"code":"ADMIN_AUTH_REQUIRED"}
```
