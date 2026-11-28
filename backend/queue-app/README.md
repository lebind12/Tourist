# 명절 대기열 서버

대기열은 WebFlux와 Redis를 사용하는 별도 프로세스다. 개발 Redis를 켠 뒤 저장소 루트에서 실행한다.

```sh
export TOURIST_QUEUE_TICKET_SECRET="$(openssl rand -base64 32)"
cd backend
./gradlew :queue-app:bootRun
```

기본 포트는 8081이다. 확인 주소는 `http://localhost:8081/actuator/health`다. 여러
인스턴스를 실행할 때는 같은 번호표 비밀 키를 환경 또는 Secret에서 지정한다.
번호표는 대기열 서버 내부에서만 확인하므로 HMAC-SHA256을 사용한다.

Task 7의 Vite 프록시는 `/api/holiday/events/{eventId}/queue-tickets`와 그 하위 경로를
8081로 전달하며, 전달할 때 `/api`를 제거한다.
