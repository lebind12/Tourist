---
title: 운영 DB 연결과 격리 시험
date: 2026-11-30
type: guide
area: [database, local, operations]
status: active
related: [docs/guides/deploy.md, docs/guides/data-collection.md]
---

# 운영 DB 연결과 격리 시험

## 일반 개발과 시연

`deploy/local/run-booking-app.sh`는 운영 Supabase 세션 풀러에 `booking_app` 역할로 접속한다. TLS는 서버 이름과 인증서를 확인하는 `verify-full`을 사용한다. 런처는 루프백에만 HTTP 서버를 열고 DB의 새 트랜잭션을 읽기 전용으로 시작한다. Flyway, 홀드·결제 정리, 명절 기간 갱신, 예약 이벤트 전달은 로컬 조회 프로필에서 동작하지 않는다. 대기열·관측에 쓰는 Redis·Kafka는 일반 Compose로 개별 실행할 수 있다.

기본 파일 위치는 `$HOME/.local/share/tourist/release-cloud-rollout`이다. 다른 설치에서는 `TOURIST_RUNTIME_DIR`에 기존 환경 파일 디렉터리를 지정한다. 환경 파일 권한은 600으로 두고 암호와 URL을 출력하거나 커밋하지 않는다.

| 호출 경로 | 읽는 설정 | 권한 |
|---|---|---|
| 로컬 예약 앱 | `booking-db.env`의 JDBC URL, 사용자, 예약 역할 암호와 같은 디렉터리의 `supabase-ca.crt` | 기존 `booking_app` 권한, 로컬에서 읽기 전용 |
| 수집기 적재·Mac 정기 발행 | `collector-publish.env` 또는 배포 환경에서 주입한 접속 설정 | 기존 `member_app`, `lodging_app`, `transport_app` 각자의 스키마 |
| 승인된 Flyway 작업 | 명시적인 migrator URL·사용자·암호와 `TOURIST_MIGRATION_ENABLED=true` | 기존 `tourist_migrator` |

배포 런타임의 기존 역할·Secret은 그대로 쓴다. 정상 운영 예약 서비스는 쓰기와 정기 정리를 담당한다. 로컬 런처는 migrator 정보를 전달하지 않는다. 스키마 변경 배포 전에 [운영 배포 안내](deploy.md#6-supabase-도쿄와-초기-마이그레이션)를 따른다.

### 5279 읽기 확인 재현

저장소 루트에서 로컬 서명 키가 없다면 `bash deploy/local/gen-jwt-key.sh local-1`을 먼저 실행한다. 첫 터미널에서 다음을 실행한다.

```sh
bash deploy/local/run-booking-app.sh --server.port=18177
```

두 번째 터미널에서 프런트엔드를 시작한다.

```sh
npm --prefix frontend ci
VITE_USE_MOCK=false VITE_API_PROXY_TARGET=http://127.0.0.1:18177 \
  npm --prefix frontend run dev -- --host 127.0.0.1 --port 5279 --strictPort
```

`http://127.0.0.1:5279`를 열고 해운대 관광지와 주변 숙소를 조회한다. 프런트 프록시를 통과하는 GET을 터미널에서도 확인할 수 있다.

```sh
preview=http://127.0.0.1:5279
curl -fsS -G "$preview/api/tour/attractions" --data-urlencode 'q=해운대'
curl -fsS "$preview/api/tour/attractions/2"
curl -fsS "$preview/api/lodging/properties?attractionId=2"
curl -fsS "$preview/api/lodging/properties/18"
```

ID 2는 해운대해수욕장, 숙소 ID 18은 가든장이다. 이 시연은 두 터미널에서 실행하는 임시 확인이다.

## 쓰기·리셋·부하 시험

- 화면에서 회원가입·홀드·결제 등을 재현할 때 `VITE_USE_MOCK=true`와 결제 대역을 사용한다. 저장소 SQL·권한·마이그레이션·트랜잭션은 CI의 임시 PostgreSQL에서 실행한다. Java Testcontainers와 수집기 시험은 자체 포트 및 시험 자격 증명을 쓴다.
- 연결 쓰기 시험이 필요한 기존 작업은 **그 작업에 할당한 격리 DB와 프로세스**를 사용한다. `compose.test-db.yaml`은 그 절차에 필요한 테스트 전용 정의다. 일반 Compose에서 PostgreSQL을 시작하지 않는다. 시험 픽스처는 운영 URL과 런타임 파일을 읽는 런처에 전달하지 않는다.
- `sample load`, `generate`, `generate-reviews`, `daily roll`은 `TOURIST_TEST_PG_PORT` 및 스키마별 `TOURIST_TEST_*_APP_PASSWORD`로 지정한 루프백 시험 DB를 사용한다. 역할 암호는 격리 DB에 부여한 값을 사용한다.
- `daily-collect.sh --check-db`는 정기 적재와 같은 설정으로 세 역할을 연결한 뒤 읽기 전용으로 사용자 이름만 확인한다. 검증 과정에서 수집, 적재, 정리, 마이그레이션을 실행할 필요가 없다.

### 격리 시험용 예약 앱 환경

이미 할당된 루프백 시험 DB에서 연결 시험을 실행할 때 `.env.test-db.example`을 참고해 `deploy/local/.env.test-db`에 그 DB의 포트와 시험 역할 암호를 지정한다. 저장소 루트의 시험 전용 셸에서 다음을 실행한다.

```sh
set -a
. deploy/local/.env.test-db
set +a
export SPRING_DATASOURCE_URL="jdbc:postgresql://127.0.0.1:${TOURIST_TEST_PG_PORT:?}/tourist"
export SPRING_DATASOURCE_USERNAME=booking_app
export TOURIST_MIGRATION_URL="$SPRING_DATASOURCE_URL"
export TOURIST_MIGRATION_USERNAME=tourist_migrator
export TOURIST_MIGRATION_ENABLED=true
export TOURIST_JWT_PRIVATE_KEY_PATH="$PWD/deploy/local/keys/local-1.pem"
export TOURIST_JWT_KID=local-1
```

이 환경에서 격리 시험의 `bootRun`이나 Testcontainers 실행 절차를 따른다. 이미 마이그레이션된 시험 DB에서 Flyway 실행이 필요 없으면 `TOURIST_MIGRATION_ENABLED=false`로 둔다.

## 별도 관리 범위

상담 T10은 전용 검증 DB에서 상담 대화, 메시지, 규정, 상담 연결표와 평가 쓰기를 한다. 운영 Supabase에 T10의 상담 스키마·역할·클러스터 Secret이 준비되기 전까지 이 검증은 기존 격리 경로를 사용한다. 프로젝트 문서 RAG의 색인·웹 역할과 DB는 [RAG 실행 안내](project-rag.md)를 따른다.
