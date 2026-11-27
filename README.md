# Tourist

국내 관광지 주변의 숙소와 철도·고속버스를 한곳에서 예약하는 여행 서비스다.

## 저장소 구조

| 폴더 | 역할 |
|---|---|
| `contracts/` | 프론트엔드와 API 서버가 공유하는 OpenAPI 계약 |
| `backend/` | 예약·회원 백엔드와 명절 대기열 앱을 포함한 Gradle 멀티 모듈 |
| `support/` | FastAPI 상담 서버 |
| `crowd/` | 명절 예매 트래픽 생성기 |
| `frontend/` | 서비스·명절 예매·관리 화면을 제공하는 React 앱 |
| `deploy/` | 로컬 의존 서비스의 Docker Compose 설정과 초기화 스크립트 |
| `infra/` | Terraform 인프라 구성 |
| `loadtest/` | k6 부하 시험 스크립트 |

## 사전 설치

- JDK 21
- Docker와 Docker Compose
- Node.js 22
- uv

## 로컬 실행

T01 기반 구축이 끝나면 저장소 루트에서 아래 순서로 실행한다. 2~4단계는 각각 새 터미널에서 실행한다.

1. Compose로 PostgreSQL, Redis, Kafka를 시작한다. 처음 실행할 때 `.env.example`을 `.env`로 복사한다.

   호스트 포트는 `deploy/local/.env`의 `TOURIST_PG_PORT`, `TOURIST_REDIS_PORT`, `TOURIST_KAFKA_PORT`로 바꿀 수 있다(기본 5432, 6379, 9092). 바꾼 값은 로컬 백엔드 실행 환경에도 전달한다.

   ```sh
   [ -f deploy/local/.env ] || cp deploy/local/.env.example deploy/local/.env
   docker compose -f deploy/local/compose.yaml --env-file deploy/local/.env up -d --wait
   ```

   PostgreSQL 초기화 스크립트는 볼륨이 비어 있을 때 한 번만 실행된다. 비밀번호나 계정 SQL을 바꾼 뒤 `docker compose -f deploy/local/compose.yaml down -v`로 로컬 DB 볼륨을 삭제하고 다시 띄운다.

2. 예약 백엔드를 시작한다. 상태 확인 주소는 `http://localhost:8080/actuator/health`다.

   예약 앱에는 `BOOKING_APP_PASSWORD`, `TOURIST_MIGRATOR_PASSWORD`, 서명 키 파일과 키 ID가 필요하다. PostgreSQL 호스트 포트를 바꿨다면 `TOURIST_PG_PORT`도 사용한다.

   처음 한 번 저장소 루트에서 `bash deploy/local/gen-jwt-key.sh local-1`을 실행한다. 이 명령은 `deploy/local/keys/`에 개인 키와 공개 키를 생성한다. 다른 키를 사용하려면 `.env`의 `TOURIST_JWT_PRIVATE_KEY_PATH`와 `TOURIST_JWT_KID`를 함께 설정한다.

   ```sh
   set -a
   . deploy/local/.env
   TOURIST_JWT_KID=${TOURIST_JWT_KID:-local-1}
   TOURIST_JWT_PRIVATE_KEY_PATH=${TOURIST_JWT_PRIVATE_KEY_PATH:-deploy/local/keys/local-1.pem}
   case "$TOURIST_JWT_PRIVATE_KEY_PATH" in
     /*) ;;
     *) TOURIST_JWT_PRIVATE_KEY_PATH="$PWD/$TOURIST_JWT_PRIVATE_KEY_PATH" ;;
   esac
   set +a
   cd backend && ./gradlew :booking-app:bootRun
   ```

   키 교체 후 이전 공개 키가 필요하면 `tourist.auth.signing.retired-public-keys[0].key-id`와 `tourist.auth.signing.retired-public-keys[0].public-key-path`에 이전 키 ID와 공개 PEM 경로를 설정한다.

3. 상담 서버를 시작한다. 상태 확인 주소는 `http://localhost:8090/health`다.

   ```sh
   cd support
   uv run uvicorn tourist_support.app:app --port 8090
   ```

4. 프론트엔드 의존성을 설치하고 개발 서버를 시작한다. 브라우저에서 `http://localhost:5173`을 연다.

   API 프록시 대상은 `VITE_API_PROXY_TARGET`으로 바꿀 수 있다(기본 `http://localhost:8080`). 프론트엔드 검증 명령은 `npm test && npm run typecheck && npm run build`다.

   `VITE_USE_MOCK=true`로 인증 목업을 실행한다. 복원 실패를 확인할 때는 별도 포트의 목업 서버에 `VITE_MOCK_REFRESH_503=true`를 추가하고 `/me`를 연다.

   ```sh
   cd frontend
   npm ci
   npm run dev
   ```

## 설계 기록

- [ADR 0005 · 서버 분리 단계와 모듈 경계](docs/adr/0005-server-stages.md)
- [ADR 0012 · 프론트엔드 앱과 라우팅](docs/adr/0012-frontend-apps.md)
- [ADR 0013 · 인프라와 배포](docs/adr/0013-infra-deploy.md)
