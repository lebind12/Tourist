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
