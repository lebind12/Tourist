# 명절 대기열 서버

대기열은 WebFlux와 Redis를 사용하는 별도 프로세스다. 개발 Redis를 켠 뒤 저장소 루트에서 실행한다.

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

교통 서버는 대기열 서버의 `GET /holiday/.well-known/jwks.json`에서 입장권 공개 키를 읽는다.
이 경로는 인증 없이 읽을 수 있으며 교통 서버가 내부 주소로 직접 호출한다. 브라우저용
Vite 프록시에 추가할 필요는 없다. 키 교체 때는 새 서명 키의 공개 PEM과 `kid`를
`tourist.queue.signing.additional-public-keys`에 먼저 추가한다. 검증 서버가 새 키 목록을
받은 뒤 서명을 전환하고 기존 입장권이 만료될 때까지 이전 공개 키를 유지한다.

Task 7의 Vite 프록시는 `/api/holiday/events/{eventId}/queue-tickets`와 그 하위 경로를
8081로 전달하며, 전달할 때 `/api`를 제거한다.

## 관제

`GET /admin/queue`는 `TOURIST_QUEUE_MONITOR_EVENT_ID`에 지정한 행사 하나를 읽는다.
기본값은 `seollal`이다. 개발 환경에서 `SPRING_PROFILES_ACTIVE=local`과
`TOURIST_QUEUE_LOCAL_ADMIN_TOKEN`을 설정하고 `Authorization: Bearer <token>`을 보낸다.
운영 프로필은 T10의 관리자 역할 검증을 연결하기 전까지 401을 반환한다.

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
`ACTUAL` 흐름의 `id`는 번호표의 SHA-256 소문자 16진수다. Task 7에서 실제 관제의
`id`를 브라우저가 공유한 해시와 직접 비교하면 본인 점을 표시할 수 있다.
Task 9에서 외부 요청의 가상 사용자 헤더를 제거하고 내부 생성기 경로에만 허용한다.

Redis 키는 `holiday:{<base64url 행사 ID>}:`로 묶는다. `last_seq`는 마지막 도착 번호,
`pointer`는 발급 차례에 도달한 마지막 번호다. `pending`과 `active`에는 번호와
마감 시각을, `lease`에는 처리기 소유자를 저장한다. 2.5초 임대가 만료되면 다른
처리기가 이어받는다. `tick`은 처리 사이에 1초 간격을 보장한다. `waiting_bot`,
`waiting_actual`, `actors`는 관제용 번호와 해시를 담고, `stats`와
`recent_expired`는 누적·분별 집계와 최근 만료 표본을 담는다.
