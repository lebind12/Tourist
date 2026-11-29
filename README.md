# Tourist

국내 관광지 주변의 숙소와 철도·고속버스를 한곳에서 예약하는 여행 서비스다.

## API 문서

[공개 API 안내](docs/api.md)에서 인증, 경로, 요청·응답 예시와 기능별 OpenAPI 계약을 확인할 수 있다.

## 배포 URL

서비스·명절 예매·관리 화면은 같은 출처의 `/api`로 요청한다. Vercel이 `/api`를 제거하고 Azure Gateway에 전달한다.

| 화면 또는 API | 운영 URL |
|---|---|
| 서비스 홈 | [Tourist](https://tourist-ochre.vercel.app/) |
| 전국 관광 지도 | [전국 관광 지도](https://tourist-ochre.vercel.app/?view=nationwide) |
| 명절 예매 | [명절 예매](https://tourist-ochre.vercel.app/holiday) |
| 관리자 | [관리자 로그인](https://tourist-ochre.vercel.app/admin) |
| 공개 API Gateway | `https://tourist-lebind12.koreacentral.cloudapp.azure.com` · [상태 확인](https://tourist-lebind12.koreacentral.cloudapp.azure.com/system/ping) |
| 공개 API 문서 | [배포 버전의 한국어 API 안내](https://github.com/lebind12/Tourist/blob/440753a1541f3f8175a2049b44bdf44591e97ce6/docs/api.md) |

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

[공공데이터 수집과 부산 표본 적재 안내](docs/guides/data-collection.md)

T01 기반 구축이 끝나면 저장소 루트에서 아래 순서로 실행한다. 2~4단계는 각각 새 터미널에서 실행한다.

1. Compose로 PostgreSQL, Redis, Kafka를 시작한다. 처음 실행할 때 `.env.example`을 `.env`로 복사한다.

   호스트 포트는 `deploy/local/.env`의 `TOURIST_PG_PORT`, `TOURIST_REDIS_PORT`, `TOURIST_KAFKA_PORT`로 바꿀 수 있다(기본 5432, 6379, 9092). 바꾼 값은 로컬 백엔드 실행 환경에도 전달한다.

   ```sh
   [ -f deploy/local/.env ] || cp deploy/local/.env.example deploy/local/.env
   docker compose -f deploy/local/compose.yaml --env-file deploy/local/.env up -d --wait
   sh deploy/local/init-reservation-topic.sh
   ```

   PostgreSQL 초기화 스크립트는 볼륨이 비어 있을 때 한 번만 실행된다. 비밀번호나 계정 SQL을 바꾼 뒤 `docker compose -f deploy/local/compose.yaml down -v`로 로컬 DB 볼륨을 삭제하고 다시 띄운다.

2. 예약 백엔드를 시작한다. 상태 확인 주소는 `http://localhost:8080/actuator/health`다.

   `reservation-events` 프로필은 예약 이벤트를 Kafka로 전달하고 내 예약과 알림을 갱신한다. [예약 이벤트 로컬 실행 안내](deploy/local/reservation-events.md)

   기존 교통 DB에 V20 이상이 적용됐고 V4가 없으면 명절 기능 통합 후 첫 기동에 `TOURIST_MIGRATION_TRANSPORT_OUT_OF_ORDER=true`를 예약 앱 환경에 추가한다. V4가 적용된 뒤에는 변수를 제거한다. [기존 교통 DB 갱신](deploy/local/holiday-booking.md)

   예약 앱에는 `BOOKING_APP_PASSWORD`, `TOURIST_MIGRATOR_PASSWORD`, 서명 키 파일과 키 ID가 필요하다. PostgreSQL 호스트 포트를 바꿨다면 `TOURIST_PG_PORT`도 사용한다.

   저장소 루트에서 아래 명령으로 개인 키와 공개 키를 생성한다. 이미 `local-1` 키를 만들었다면 이 단계는 건너뛴다.

   ```sh
   bash deploy/local/gen-jwt-key.sh local-1
   ```

   `deploy/local/.env`에 다음 값을 설정한다. 로컬 HTTP에서 재발급 쿠키를 사용하기 위해 `TOURIST_AUTH_COOKIE_SECURE=false`를 지정한다.

   ```dotenv
   TOURIST_JWT_PRIVATE_KEY_PATH=deploy/local/keys/local-1.pem
   TOURIST_JWT_KID=local-1
   TOURIST_AUTH_COOKIE_SECURE=false
   ```

   저장소 루트에서 환경을 읽고 개인 키 경로를 절대 경로로 바꾼다. Gradle `bootRun`은 실제 앱을 `backend/booking-app/`에서 시작한다.

   ```sh
   set -a
   . deploy/local/.env
   SPRING_PROFILES_ACTIVE=reservation-events
   TOURIST_KAFKA_BOOTSTRAP_SERVERS="localhost:${TOURIST_KAFKA_PORT:-9092}"
   TOURIST_JWT_KID=${TOURIST_JWT_KID:-local-1}
   TOURIST_JWT_PRIVATE_KEY_PATH=${TOURIST_JWT_PRIVATE_KEY_PATH:-deploy/local/keys/local-1.pem}
   case "$TOURIST_JWT_PRIVATE_KEY_PATH" in
     /*) ;;
     *) TOURIST_JWT_PRIVATE_KEY_PATH="$PWD/$TOURIST_JWT_PRIVATE_KEY_PATH" ;;
   esac
   set +a
   cd backend && ./gradlew :booking-app:bootRun
   ```

   예약 API가 `UP`이면 새 터미널에서 `(cd collector && uv run tourist-collector sample load)`를 실행해 예약에 사용할 부산 표본을 적재한다.

   키 교체 후 이전 공개 키가 필요하면 `tourist.auth.signing.retired-public-keys[0].key-id`와 `tourist.auth.signing.retired-public-keys[0].public-key-path`에 이전 키 ID와 공개 PEM 경로를 설정한다.

3. 상담 기능도 사용할 경우 상담 서버를 시작한다. 상태 확인 주소는 `http://localhost:8090/health`다.

   ```sh
   cd support
   uv run uvicorn tourist_support.app:app --port 8090
   ```

4. 프론트엔드 의존성을 설치하고 개발 서버를 시작한다. 실제 인증 확인은 `http://localhost:5173/login`에서 새 계정을 만든 뒤 진행한다.

   백엔드 포트를 바꿀 때는 예약 앱에 `SERVER_PORT=8081`을, 프런트엔드에 `VITE_API_PROXY_TARGET=http://localhost:8081`을 지정한다. 기본 프록시 주소는 `http://localhost:8080`이다.

   **실제 연결 모드**는 Compose와 예약 앱을 시작한 뒤 실행한다.

   ```sh
   cd frontend
   npm ci
   VITE_USE_MOCK=false npm run dev -- --host localhost
   ```

   교통 결제와 내 예약을 직접 확인하려면 [일반 교통 연결 시연](deploy/local/reservation-events.md#일반-교통-연결-시연)에서 테스트 결제 설정과 확인 순서를 따른다.

   **목업 모드**는 프런트엔드 디렉터리에서 실행한다. 복원 실패를 확인할 때는 5315 포트에서 두 번째 명령을 실행하고 `http://localhost:5315/me`를 연다.

   ```sh
   VITE_USE_MOCK=true npm run dev -- --host localhost
   ```

   ```sh
   VITE_USE_MOCK=true VITE_MOCK_REFRESH_503=true npm run dev -- --host localhost --port 5315
   ```

   프런트엔드 검증 명령은 `npm test && npm run typecheck && npm run build`다.

## 설계 기록

- [ADR 0005 · 서버 분리 단계와 모듈 경계](docs/adr/0005-server-stages.md)
- [ADR 0012 · 프론트엔드 앱과 라우팅](docs/adr/0012-frontend-apps.md)
- [ADR 0013 · 인프라와 배포](docs/adr/0013-infra-deploy.md)
