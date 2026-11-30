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

예약 앱은 운영 Supabase의 공개 데이터를 읽는 모드로 실행한다. 로컬 PostgreSQL 설치나 표본 적재 없이 관광지·숙소·교통을 확인할 수 있다. [운영 DB 연결과 격리 시험](docs/guides/database-runtime.md)

1. 예약 앱을 시작한다. 기존 로컬 서명 키가 있으면 생성 단계는 건너뛴다.

   ```sh
   bash deploy/local/gen-jwt-key.sh local-1
   bash deploy/local/run-booking-app.sh
   ```

   상태는 `http://127.0.0.1:8080/actuator/health`에서 확인한다. 백엔드 포트는 `--server.port=18177` 같은 인자로 바꿀 수 있다.

2. 프런트엔드를 시작한다. `VITE_API_PROXY_TARGET`은 로컬 예약 앱에 연결한다.

   ```sh
   npm --prefix frontend ci
   VITE_USE_MOCK=false VITE_API_PROXY_TARGET=http://127.0.0.1:8080 \
     npm --prefix frontend run dev -- --host 127.0.0.1
   ```

   회원가입·예약·결제·상담의 쓰기 흐름은 `VITE_USE_MOCK=true` 목업 또는 격리 통합 시험에서 확인한다. [수집과 정기 적재](docs/guides/data-collection.md)

3. 대기열·이벤트 시험이나 로컬 계측에 필요한 Redis·Kafka는 별도로 시작한다.

   ```sh
   [ -f deploy/local/.env ] || cp deploy/local/.env.example deploy/local/.env
   docker compose -f deploy/local/compose.yaml --env-file deploy/local/.env up -d --wait
   ```

프런트엔드 검증 명령은 `cd frontend && npm test && npm run typecheck && npm run build`다.

## 설계 기록

- [ADR 0005 · 서버 분리 단계와 모듈 경계](docs/adr/0005-server-stages.md)
- [ADR 0012 · 프론트엔드 앱과 라우팅](docs/adr/0012-frontend-apps.md)
- [ADR 0013 · 인프라와 배포](docs/adr/0013-infra-deploy.md)
