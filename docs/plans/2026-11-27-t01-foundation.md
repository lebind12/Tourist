---
title: T01 기반 구축 구현 계획
date: 2026-11-27
type: plan
area: [service, foundation]
status: draft
related: [2026-11-27-T177, 2026-11-27-T180, docs/plans/2026-11-27-tourist-roadmap.md, docs/plans/2026-11-27-tourist-progress.md, docs/adr/0005-server-stages.md, docs/adr/0012-frontend-apps.md, docs/adr/0013-infra-deploy.md]
---

# T01 기반 구축 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 이후 모든 계획이 올라설 모노레포 뼈대를 만든다. 백엔드 모듈 경계, 로컬 의존 서비스, 스키마별 DB 계정, Python·프론트엔드 프로젝트, 계약·목업 기반, CI가 실제로 동작해야 한다.

**Architecture:** `backend/`는 Gradle 멀티 모듈이다. 1단계 실행 앱 `booking-app`이 `lodging`·`transport`·`member` 모듈을 묶고, `queue-app`은 따로 실행한다. 모듈 사이 참조는 각 모듈의 `api` 패키지로만 허용하고 의존성 선언과 ArchUnit으로 막는다. PostgreSQL은 스키마 `member`·`lodging`·`transport`·`support`로 나누고 서버별 계정은 자기 스키마만 쓴다. 로컬은 Docker Compose로 DB·Redis·Kafka만 띄운다. 화면과 백엔드는 `contracts/`의 OpenAPI 계약으로 이어진다. 프론트엔드는 목업 모드에서 MSW가 계약대로 응답하고, 백엔드는 계약 시험으로 응답 형태를 검증한다([로드맵](2026-11-27-tourist-roadmap.md)의 "화면 먼저, 계약으로 연결").

**Tech Stack:** Java 21, Spring Boot 4.0 계열(구현 시점 최신 패치), Gradle 9 래퍼(Kotlin DSL), Flyway, ArchUnit, Testcontainers, JUnit 5, swagger-request-validator(MockMvc) / Python 3.12, uv, FastAPI, pytest, ruff / Node 22, React 19 + TypeScript + Vite, Vitest, MSW 2, openapi-typescript, openapi-fetch, Ajv, Redocly CLI / Docker Compose / GitHub Actions, gitleaks, actionlint

**Spec:** ADR [0005](../adr/0005-server-stages.md)(서버 단계·모듈 경계), [0012](../adr/0012-frontend-apps.md)(앱 3개·rewrites), [0013](../adr/0013-infra-deploy.md)(레포 구조·로컬·CI·DB 계정)

## Global Constraints

- 하네스 영역 `scripts/`, `.claude/`, `.agents/`, 루트 `package.json`·`package-lock.json`은 수정하지 않는다. 루트 `.gitignore`는 줄을 **추가만** 한다.
- 최상위 폴더: `contracts/`, `backend/`, `support/`, `crowd/`, `frontend/`, `deploy/`, `infra/`, `loadtest/`.
- 계약 파일: `contracts/<기능>.yaml`, OpenAPI 3.0.3. 모든 경로는 `/api` 접두어 없이 적는다(프론트엔드가 `/api`를 붙이고, Vercel·Vite가 떼어 백엔드로 보낸다). 응답마다 `example`을 하나 이상 둔다.
- 목업 스위치: 환경 변수 `VITE_USE_MOCK`. 값이 `true`일 때만 MSW가 켜진다. 운영 빌드(`vite build`의 production 모드)에는 MSW 코드가 포함되지 않는다. 이 계획은 `infra/`, `loadtest/`에 `README.md`만 둔다.
- Java 패키지 루트: `dev.tourist`. 모듈 패키지: `dev.tourist.lodging`, `dev.tourist.transport`, `dev.tourist.member`, `dev.tourist.queue`, `dev.tourist.shared`, 앱 `dev.tourist.booking`.
- 모듈의 공개 인터페이스는 `dev.tourist.<모듈>.api` 패키지에만 둔다. 다른 모듈의 `api` 밖 패키지 참조는 금지.
- DB 스키마: `member`, `lodging`, `transport`, `support`. 실행 계정: `member_app`, `lodging_app`, `transport_app`, `support_app`(자기 스키마에만 USAGE·DML). 마이그레이션 계정: `tourist_migrator`.
- 로컬 이미지: `pgvector/pgvector:0.8.7-pg17`, `redis:8.12.0`(AOF `appendfsync everysec`), `apache/kafka:4.1.2`(KRaft 단일 노드). 호스트 포트는 `deploy/local/.env`의 `TOURIST_PG_PORT`·`TOURIST_REDIS_PORT`·`TOURIST_KAFKA_PORT`(기본 5432/6379/9092)로 바꿀 수 있다. 로컬 앱이 이 서비스에 접속할 때도 같은 변수 또는 같은 값을 받는 Spring 속성을 쓴다.
- 프론트엔드 진입점: `index.html`(서비스), `holiday.html`(명절, `/holiday/*`), `admin.html`(관리, `/admin/*`).
- `vercel.json` rewrites 순서: `/api/:path*` → `https://TOURIST_API_HOST/:path*`, `/holiday/:path*` → `/holiday.html`, `/admin/:path*` → `/admin.html`, `/:path*` → `/index.html`. Azure 주소는 T12에서 넣으므로 자리표시자 `TOURIST_API_HOST`를 그대로 둔다.
- 비밀 값은 어떤 파일에도 넣지 않는다. 로컬 비밀번호는 `deploy/local/.env`(gitignore)에 두고 `deploy/local/.env.example`만 커밋한다.
- 커밋은 Task별로, 파일을 경로로 지정해 한다(`git add -A` 금지). 브랜치 `feat/t01-foundation`.

## Review Focus

- 다른 모듈의 내부 클래스를 import한 코드 → 컴파일 실패하거나 ArchUnit 테스트가 실패해야 한다. (Task 3)
- `lodging_app` 계정으로 `member` 스키마 표 조회 → 권한 오류가 나야 한다. 같은 계정으로 자기 스키마는 읽고 쓸 수 있어야 한다. (Task 5)
- Compose를 지웠다 다시 띄움(`down -v` 후 `up`) → 스키마·계정이 다시 만들어지고 마이그레이션이 처음부터 적용되어야 한다. (Task 4, 5)
- `/admin/chat`, `/holiday/123/wait`처럼 깊은 경로를 새로고침 → 각 진입점 HTML로 가야 하고, `/api/...`는 화면 HTML로 가면 안 된다. (Task 7)
- 백엔드 응답에 계약에 없는 필드가 빠지거나 타입이 다름(예: `status`를 숫자로 반환) → 백엔드 계약 시험이 실패해야 한다. MSW 응답이 계약과 어긋나도 프론트엔드 시험이 실패해야 한다. (Task 8)
- 운영 빌드에 목업이 섞임 → `VITE_USE_MOCK`이 없거나 `false`인 빌드 결과에 MSW 코드가 없어야 한다. (Task 8)
- 비밀 값이 들어간 커밋 → gitleaks 작업이 실패해야 한다. (Task 9)

---

## File Structure

```
.gitignore                                   (줄 추가만)
README.md                                    개발 시작 안내 (새 파일, 루트)
backend/settings.gradle.kts                  모듈 목록
backend/build.gradle.kts                     공통 설정(Java 21, 테스트)
backend/gradle/libs.versions.toml            버전 카탈로그
backend/shared/                              공통(현재는 빈 api 패키지와 마커)
backend/lodging/ transport/ member/          모듈: src/main/java/dev/tourist/<모듈>/{api,internal}
backend/booking-app/                         1단계 실행 앱 + 경계 테스트 + 마이그레이션 테스트
backend/queue-app/                           대기열 실행 앱(뼈대)
backend/*/src/main/resources/db/migration/<스키마>/   스키마별 Flyway 마이그레이션
deploy/local/compose.yaml                    로컬 의존 서비스
deploy/local/initdb/01-roles.sql             스키마·계정 생성
deploy/local/.env.example                    로컬 비밀번호 예시
support/  crowd/                             Python 프로젝트(pyproject.toml, src/, tests/)
contracts/system.yaml                        첫 계약(시스템 확인 API), 이후 기능 계약이 여기에 추가됨
contracts/redocly.yaml                       계약 검사 규칙
frontend/                                    Vite 프로젝트(진입점 3개, src/{service,holiday,admin,common}, src/mocks, vercel.json)
frontend/src/api/schema.d.ts                 계약에서 생성한 타입(생성물, 커밋함)
.github/workflows/{backend,python,frontend,secrets}.yml
infra/README.md  loadtest/README.md          자리 안내
```

---

### Task 1: 모노레포 구조와 개발 안내

**Files:**
- Create: `README.md`, `infra/README.md`, `loadtest/README.md`, `deploy/local/.env.example`
- Modify: `.gitignore` (아래 줄 추가)

**Interfaces:**
- Produces: 최상위 폴더 구조, `.gitignore` 규칙. 이후 Task가 이 폴더에 파일을 만든다.

- [ ] **Step 1: `.gitignore`에 줄 추가**

```
.gradle/
backend/**/build/
.venv/
__pycache__/
*.pyc
frontend/node_modules/
frontend/dist/
deploy/local/.env
*.tfvars
!*.tfvars.example
*.tfstate
*.tfstate.*
.terraform/
```

- [ ] **Step 2: `README.md` 작성** — 폴더별 역할 표(Global Constraints의 최상위 폴더), 사전 설치(JDK 21, Docker, Node 22, uv), 로컬 실행 순서(Task 4·2·6·7의 명령을 이 순서로: Compose → booking-app → support → frontend)와 ADR 0005·0012·0013 링크. 명령은 각 Task가 확정한 것을 그대로 옮긴다.

- [ ] **Step 3: `infra/README.md`, `loadtest/README.md`** — 각각 "T12에서 Terraform(ADR 0013)", "T13에서 k6 스크립트(ADR 0014)"가 들어온다는 두 줄.

- [ ] **Step 4: `deploy/local/.env.example`**

```
POSTGRES_PASSWORD=change-me
TOURIST_MIGRATOR_PASSWORD=change-me
MEMBER_APP_PASSWORD=change-me
LODGING_APP_PASSWORD=change-me
TRANSPORT_APP_PASSWORD=change-me
SUPPORT_APP_PASSWORD=change-me
```

- [ ] **Step 5: 확인** — `git check-ignore deploy/local/.env backend/x/build/a frontend/dist/a` 가 세 줄을 모두 출력.

- [ ] **Step 6: Commit**

```bash
git add .gitignore README.md infra/README.md loadtest/README.md deploy/local/.env.example
git commit -m "chore(t01): 모노레포 폴더 구조와 개발 안내"
```

---

### Task 2: Gradle 멀티 모듈 백엔드

**Files:**
- Create: `backend/settings.gradle.kts`, `backend/build.gradle.kts`, `backend/gradle/libs.versions.toml`, Gradle 래퍼, 모듈별 `build.gradle.kts`
- Create: `backend/booking-app/src/main/java/dev/tourist/booking/BookingApplication.java`, `backend/queue-app/src/main/java/dev/tourist/queue/QueueApplication.java`
- Create: 모듈마다 `src/main/java/dev/tourist/<모듈>/api/package-info.java`, `.../internal/package-info.java`
- Test: `backend/booking-app/src/test/java/dev/tourist/booking/BookingApplicationTest.java`, `backend/queue-app/src/test/java/dev/tourist/queue/QueueApplicationTest.java`

**Interfaces:**
- Produces: Gradle 프로젝트 경로 `:shared`, `:lodging`, `:transport`, `:member`, `:booking-app`, `:queue-app`. 의존 규칙: `lodging`·`transport`·`member` → `shared`만. `booking-app` → `lodging`, `transport`, `member`, `shared`. `queue-app` → `shared`만.
- Produces: 실행 명령 `./gradlew :booking-app:bootRun`(포트 8080), `./gradlew :queue-app:bootRun`(포트 8081). `GET /actuator/health`는 200을 반환하고 본문의 `status` 필드는 `UP`이다. T12 쿠버네티스 프로브용 `/actuator/health/liveness`와 `/actuator/health/readiness`를 켜 둔다.
- `queue-app`은 Spring WebFlux, `booking-app`은 Spring MVC + `spring.threads.virtual.enabled=true`.

- [ ] **Step 1: 실패 테스트 작성** — 두 앱 각각 `@SpringBootTest(webEnvironment = RANDOM_PORT)`로 `/actuator/health`가 200과 본문 `status` 필드 `UP`을 반환하고 `/actuator/health/liveness`가 200을 반환하는지 단언한다. 예약 앱 테스트에서는 DB 자동 설정을 끈다(`spring.autoconfigure.exclude`에 DataSource·Flyway 자동 설정, Task 5에서 제거).

- [ ] **Step 2: 실패 확인**

Run: `cd backend && ./gradlew test`
Expected: FAIL (앱 클래스 없음 또는 컴파일 오류)

- [ ] **Step 3: 구현** — 위 Interfaces대로 모듈·의존·앱 클래스·`application.yaml`(포트, 가상 스레드, actuator `health` 노출)을 만든다. 버전은 `libs.versions.toml`에 모은다.

- [ ] **Step 4: 통과 확인**

Run: `cd backend && ./gradlew test`
Expected: BUILD SUCCESSFUL, 두 앱의 health·liveness 테스트 4개 PASS

- [ ] **Step 5: Commit**

```bash
git add backend/
git commit -m "feat(t01): Gradle 멀티 모듈 백엔드와 실행 앱 2개"
```

---

### Task 3: 모듈 경계 검사

**Files:**
- Modify: `backend/booking-app/build.gradle.kts` (ArchUnit 테스트 의존성)
- Test: `backend/booking-app/src/test/java/dev/tourist/booking/ModuleBoundaryTest.java`

**Interfaces:**
- Consumes: Task 2의 패키지 구조.
- Produces: 규칙 `모듈 X의 클래스는 다른 모듈 Y의 dev.tourist.Y.api 밖 클래스에 의존하지 않는다` (X, Y ∈ lodging, transport, member). 이후 모든 계획이 이 테스트를 통과해야 한다.

- [ ] **Step 1: 실패 테스트 작성** — ArchUnit으로 `dev.tourist` 전체를 가져와 아래 규칙 세 개를 검사한다.

```java
@ArchTest
static final ArchRule lodging_uses_only_api_of_others =
    noClasses().that().resideInAPackage("dev.tourist.lodging..")
        .should().dependOnClassesThat(
            resideInAnyPackage("dev.tourist.transport..", "dev.tourist.member..")
                .and(not(resideInAnyPackage("dev.tourist.transport.api..", "dev.tourist.member.api.."))));
// transport, member에 대해서도 같은 규칙
```

검사가 실제로 잡는지 보이기 위해, 테스트 소스에만 `dev.tourist.lodging.internal.BoundaryViolationFixture`(member.internal 클래스를 참조)를 두고 그 클래스만 대상으로 한 규칙이 **위반을 보고하는지** 단언하는 테스트 `fixtureViolationIsDetected`를 추가한다. 이 픽스처는 본 규칙 검사 대상에서 제외한다(`ImportOption.DoNotIncludeTests`).

- [ ] **Step 2: 실패 확인**

Run: `cd backend && ./gradlew :booking-app:test --tests '*ModuleBoundaryTest*'`
Expected: FAIL (ArchUnit 의존성 또는 픽스처 대상 클래스 없음)

- [ ] **Step 3: 구현** — ArchUnit 의존성, `member.internal`에 픽스처가 참조할 빈 클래스 `MemberInternalMarker`를 추가한다.

- [ ] **Step 4: 통과 확인**

Run: `cd backend && ./gradlew :booking-app:test --tests '*ModuleBoundaryTest*'`
Expected: PASS (본 규칙 3개 통과, `fixtureViolationIsDetected` 통과)

- [ ] **Step 5: Commit**

```bash
git add backend/booking-app/ backend/member/
git commit -m "test(t01): 모듈 경계 ArchUnit 검사"
```

---

### Task 4: 로컬 의존 서비스(Compose)

**Files:**
- Create: `deploy/local/compose.yaml`, `deploy/local/initdb/01-roles.sql`
- Test: `deploy/local/check.sh`

**Interfaces:**
- Produces: 서비스 이름 `postgres`(DB `tourist`), `redis`, `kafka`. 호스트에서 각각 `localhost:<TOURIST_PG_PORT>/tourist`, `localhost:<TOURIST_REDIS_PORT>`, `localhost:<TOURIST_KAFKA_PORT>`로 접속한다(기본 5432/6379/9092). Kafka는 내부 리스너 `kafka:9092`와 외부 리스너를 따로 두며 외부 리스너의 advertised 주소에 호스트 포트를 사용한다. `check.sh`는 컨테이너 안에서 고정된 내부 포트로 확인한다.
- Produces: `01-roles.sql`이 Global Constraints의 스키마 4개와 계정 5개를 만든다. 비밀번호는 `.env`의 값을 쓴다(psql 변수 또는 init 스크립트에서 환경 변수 치환). `tourist_migrator`는 네 스키마의 소유자다. 각 `*_app` 계정은 자기 스키마에 `USAGE`와, `ALTER DEFAULT PRIVILEGES FOR ROLE tourist_migrator IN SCHEMA <스키마> GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES`, 시퀀스 `USAGE, SELECT`만 받는다. `PUBLIC`의 `public` 스키마 생성 권한은 회수한다. `CREATE EXTENSION IF NOT EXISTS vector` 포함.

- [ ] **Step 1: 실패하는 확인 스크립트 작성** — `check.sh`가 순서대로 확인하고 하나라도 실패하면 종료 코드 1:
  1. `docker compose -f deploy/local/compose.yaml ps --format '{{.Service}} {{.Health}}'`에서 세 서비스가 `healthy`
  2. `psql`로 `select count(*) from pg_namespace where nspname in ('member','lodging','transport','support')` = 4
  3. `select count(*) from pg_roles where rolname in ('tourist_migrator','member_app','lodging_app','transport_app','support_app')` = 5
  4. `select extname from pg_extension where extname='vector'` 한 줄
  5. `redis-cli CONFIG GET appendonly` → `yes`
  6. `kafka-topics.sh --bootstrap-server localhost:9092 --list` 종료 코드 0

- [ ] **Step 2: 실패 확인**

Run: `bash deploy/local/check.sh`
Expected: 종료 코드 1 (compose 파일 없음)

- [ ] **Step 3: 구현** — `compose.yaml`(이미지·포트는 Global Constraints, 세 서비스 healthcheck, Postgres 볼륨과 `initdb/` 마운트, Redis `--appendonly yes --appendfsync everysec`, Kafka KRaft 단일 노드 환경 변수)과 `01-roles.sql`.

- [ ] **Step 4: 통과 확인** — 처음부터 두 번 확인한다.

Run: `([ -f deploy/local/.env ] || cp deploy/local/.env.example deploy/local/.env) && docker compose -f deploy/local/compose.yaml --env-file deploy/local/.env up -d --wait && bash deploy/local/check.sh && docker compose -f deploy/local/compose.yaml down -v && docker compose -f deploy/local/compose.yaml --env-file deploy/local/.env up -d --wait && bash deploy/local/check.sh`
Expected: 두 번 모두 종료 코드 0

- [ ] **Step 5: Commit**

```bash
git add deploy/local/compose.yaml deploy/local/initdb/01-roles.sql deploy/local/check.sh
git commit -m "feat(t01): 로컬 의존 서비스와 스키마·계정 초기화"
```

---

### Task 5: 스키마별 마이그레이션과 DB 계정 권한

**Files:**
- Create: `backend/member/src/main/resources/db/migration/member/V1__init.sql`, `backend/lodging/.../db/migration/lodging/V1__init.sql`, `backend/transport/.../db/migration/transport/V1__init.sql`
- Create: `backend/booking-app/src/main/java/dev/tourist/booking/config/SchemaMigrationConfig.java`
- Modify: `backend/booking-app/src/main/resources/application.yaml`, Task 2 테스트의 자동 설정 제외 제거
- Test: `backend/booking-app/src/test/java/dev/tourist/booking/SchemaIsolationTest.java`

**Interfaces:**
- Consumes: Task 4의 스키마·계정 정의(`01-roles.sql`을 Testcontainers 초기화 스크립트로 재사용).
- Produces: 스키마마다 독립된 Flyway 이력 표(`<스키마>.flyway_schema_history`). 마이그레이션은 `tourist_migrator`로, 앱 실행은 `spring.datasource`의 계정으로 한다. 1단계 `booking-app`의 실행 계정은 `member_app`·`lodging_app`·`transport_app`을 모두 상속하는 `booking_app`(Task 4 `01-roles.sql`에 함께 추가)이다. 2단계에서는 서버별 계정을 그대로 쓴다.
- Produces: 각 `V1__init.sql`은 자기 스키마에 확인용 표 하나만 만든다: `member.ping`, `lodging.ping`, `transport.ping` (`id bigint primary key`). 실제 표는 각 기능 계획이 `V2__` 이후로 추가한다.

- [ ] **Step 1: 실패 테스트 작성** — Testcontainers(`pgvector/pgvector:pg17`, `01-roles.sql` 적용)로 `booking-app`을 띄운 뒤:
  - `flywayMigratesEachSchemaSeparately`: 세 스키마 각각의 `flyway_schema_history`에 `V1` 성공 1건
  - `lodgingAppCannotReadMemberSchema`: `lodging_app`으로 접속해 `select * from member.ping` → `SQLException`, SQLState `42501`
  - `lodgingAppCanWriteOwnSchema`: `lodging_app`으로 `insert into lodging.ping values (1)` 성공
  - `bookingAppCanReadAllThree`: `booking_app`으로 세 `ping` 표 조회 성공

- [ ] **Step 2: 실패 확인**

Run: `cd backend && ./gradlew :booking-app:test --tests '*SchemaIsolationTest*'`
Expected: FAIL

- [ ] **Step 3: 구현** — `SchemaMigrationConfig`에서 스키마별 `Flyway` 인스턴스 3개를 `tourist_migrator` 자격으로 만들고 `member` → `lodging` → `transport` 순서로 `migrate()`한다(각각 `schemas(<스키마>)`, `locations("classpath:db/migration/<스키마>")`). JDBC 스타터와 Flyway core·PostgreSQL 지원 모듈을 사용한다. 접속 정보는 `tourist.migration.*`, `spring.datasource.*` 설정으로 받는다.

- [ ] **Step 4: 통과 확인**

Run: `cd backend && ./gradlew test`
Expected: BUILD SUCCESSFUL (Task 2·3·5 테스트 모두 PASS)

- [ ] **Step 5: 로컬 확인** — Task 4 Compose를 띄운 상태에서 저장소 루트에서 `cd backend && set -a && . ../deploy/local/.env && set +a && ./gradlew :booking-app:bootRun`을 실행한다. 예약 앱은 `BOOKING_APP_PASSWORD`, `TOURIST_MIGRATOR_PASSWORD`와 PostgreSQL 호스트 포트를 바꾼 경우 `TOURIST_PG_PORT`를 사용한다. `curl -s -w '\n%{http_code}\n' localhost:8080/actuator/health`로 HTTP 200과 본문 `status` 필드 `UP`을 확인한다. T12 쿠버네티스용 liveness·readiness 프로브를 켜 둔다.

- [ ] **Step 6: Commit**

```bash
git add backend/ deploy/local/initdb/01-roles.sql
git commit -m "feat(t01): 스키마별 Flyway 마이그레이션과 계정 권한 분리"
```

---

### Task 6: Python 프로젝트 뼈대

**Files:**
- Create: `support/pyproject.toml`, `support/src/tourist_support/{__init__.py,app.py}`, `support/tests/test_health.py`
- Create: `crowd/pyproject.toml`, `crowd/src/tourist_crowd/{__init__.py,config.py}`, `crowd/tests/test_config.py`

**Interfaces:**
- Produces: `tourist_support.app:app` (FastAPI). `GET /health` → 200, `{"status": "ok"}`. 실행 `uv run uvicorn tourist_support.app:app --port 8090`.
- Produces: `tourist_crowd.config.load() -> CrowdConfig` (frozen dataclass: `queue_internal_url: str`, `max_waiting: int`, `max_concurrent_actions: int`). 환경 변수 `CROWD_QUEUE_INTERNAL_URL`(기본 `http://localhost:8081/internal/queue`), `CROWD_MAX_WAITING`(기본 1500), `CROWD_MAX_CONCURRENT_ACTIONS`(기본 50). 기본값은 ADR 0008의 "오픈 직후 1,500명" 프리셋을 상한으로 한다.
- 두 프로젝트 모두 Python 3.12, 개발 의존성 pytest·ruff·httpx.

- [ ] **Step 1: 실패 테스트 작성**
  - `test_health_returns_ok`: FastAPI `TestClient`로 `/health` → 200, `{"status": "ok"}`
  - `test_load_uses_defaults`: 환경 변수 없이 `load()` → `max_waiting == 1500`, `max_concurrent_actions == 50`
  - `test_load_reads_env`: `CROWD_MAX_WAITING=300` → `max_waiting == 300`
  - `test_load_rejects_non_positive`: `CROWD_MAX_WAITING=0` → `ValueError`

- [ ] **Step 2: 실패 확인**

Run: `cd support && uv run pytest -q; cd ../crowd && uv run pytest -q`
Expected: FAIL (모듈 없음)

- [ ] **Step 3: 구현** — 위 Interfaces대로.

- [ ] **Step 4: 통과 확인**

Run: `cd support && uv run pytest -q && uv run ruff check . && cd ../crowd && uv run pytest -q && uv run ruff check .`
Expected: 모든 테스트 PASS, ruff 오류 0

- [ ] **Step 5: Commit**

```bash
git add support/ crowd/
git commit -m "feat(t01): 상담 서버와 트래픽 생성기 Python 뼈대"
```

---

### Task 7: 프론트엔드 뼈대

**Files:**
- Create: `frontend/package.json`, `frontend/vite.config.ts`, `frontend/tsconfig.json`, `frontend/{index,holiday,admin}.html`
- Create: `frontend/src/service/main.tsx`, `frontend/src/holiday/main.tsx`, `frontend/src/admin/main.tsx`, `frontend/src/common/api.ts`
- Create: `frontend/vercel.json`
- Test: `frontend/tests/vercel-rewrites.test.ts`, `frontend/tests/build-entries.test.ts`

**Interfaces:**
- Produces: 진입점 3개와 각 루트 컴포넌트가 화면 제목을 그린다: 서비스 "Tourist", 명절 "명절 예매", 관리 "Tourist 관리".
- Produces: `frontend/src/common/api.ts`의 `apiUrl(path: string): string` → `"/api" + path` (path는 `/`로 시작해야 하며 아니면 `Error`). 이후 계획의 모든 API 호출은 이 함수를 거친다.
- Produces: 개발 서버 `npm run dev`(포트 5173)에서 `/api`를 예약 앱 HTTP 주소로 프록시(`/api` 접두어 제거). 프록시 대상은 `VITE_API_PROXY_TARGET`으로 바꿀 수 있다(기본 `http://localhost:8080`). 예약 앱 등 로컬 백엔드가 PostgreSQL·Redis·Kafka에 접속할 때는 Task 4의 호스트 포트 변수 또는 같은 값을 받는 Spring 속성을 사용한다.

- [ ] **Step 1: 실패 테스트 작성**
  - `vercel-rewrites.test.ts`: `vercel.json`을 읽어 `rewrites`의 `source` 순서가 정확히 `["/api/:path*", "/holiday/:path*", "/admin/:path*", "/:path*"]`이고, 대상이 각각 `https://TOURIST_API_HOST/:path*`, `/holiday.html`, `/admin.html`, `/index.html`인지 단언
  - 같은 파일에 `apiUrl`: `apiUrl("/lodging/search")` → `"/api/lodging/search"`, `apiUrl("lodging")` → throw
  - `build-entries.test.ts`: `vite build` 결과 `dist/`에 `index.html`, `holiday.html`, `admin.html`이 모두 있는지 단언(테스트 안에서 Vite `build()` API 호출)

- [ ] **Step 2: 실패 확인**

Run: `cd frontend && npm ci && npx vitest run`
Expected: FAIL

- [ ] **Step 3: 구현** — Vite `build.rollupOptions.input`에 HTML 3개, React 플러그인, 개발 프록시, `vercel.json`, 진입점과 `apiUrl`.

- [ ] **Step 4: 통과 확인**

Run: `cd frontend && npm test && npm run typecheck && npm run build`
Expected: 테스트 PASS, 타입 오류 0, `dist/`에 HTML 3개

- [ ] **Step 5: Commit**

```bash
git add frontend/
git commit -m "feat(t01): 프론트엔드 진입점 3개와 Vercel rewrites"
```

---

### Task 8: 계약·목업 기반

**Files:**
- Create: `contracts/system.yaml`, `contracts/redocly.yaml`
- Create: `frontend/src/api/client.ts`, `frontend/src/api/schema.d.ts`(생성물), `frontend/src/mocks/{browser.ts,handlers/system.ts,index.ts}`, `frontend/public/mockServiceWorker.js`(MSW 생성물)
- Modify: `frontend/package.json`(스크립트 `contracts:types`, `contracts:lint`), 세 진입점 `main.tsx`(목업 시작), `frontend/src/service/main.tsx`(확인 표시)
- Create: `backend/booking-app/src/main/java/dev/tourist/booking/system/SystemPingController.java`
- Modify: `backend/booking-app/build.gradle.kts`(테스트 의존성 `com.atlassian.oai:swagger-request-validator-mockmvc`, `contracts/`를 테스트 리소스로 읽기)
- Test: `frontend/tests/contract-mocks.test.ts`, `frontend/tests/mock-not-in-prod.test.ts`, `backend/booking-app/src/test/java/dev/tourist/booking/system/SystemPingContractTest.java`

**Interfaces:**
- Consumes: Task 7의 `apiUrl`, 진입점 3개. Task 2의 `booking-app`.
- Produces: 계약 `GET /system/ping` → 200, 스키마 `SystemPing { status: "ok" (enum), service: string }`, 예시 `{ "status": "ok", "service": "booking" }`.
- Produces: `createApiClient()` (`frontend/src/api/client.ts`) — `openapi-fetch`의 `createClient<paths>({ baseUrl: "/api" })`를 감싼 함수. 이후 모든 화면은 이 클라이언트로 호출한다.
- Produces: `startMocking(): Promise<void>` (`frontend/src/mocks/index.ts`) — `import.meta.env.VITE_USE_MOCK === "true"`일 때만 MSW 워커를 동적 import로 시작하고, 아니면 아무것도 하지 않는다. 세 진입점은 렌더 전에 이 함수를 `await`한다.
- Produces: 핸들러 규칙 — 기능마다 `frontend/src/mocks/handlers/<기능>.ts`, 응답 본문은 계약의 `example`을 그대로 쓰거나 같은 스키마를 따른다.
- Produces: 계약의 `components.schemas` 이름은 기능 이름으로 시작한다. 숙소 방 스키마는 `LodgingRoom`으로 쓴다.
- Produces: 백엔드 계약 시험 규칙 — 기능마다 `<기능>ContractTest`에서 MockMvc 응답을 `contracts/<기능>.yaml`로 검증한다(`OpenApiValidationMatchers.openApi().isValid(...)`).
- 프론트엔드 스크립트: `npm run contracts:types`(= `openapi-typescript ../contracts/*.yaml`을 합쳐 `src/api/schema.d.ts` 생성), `npm run contracts:lint`(= `redocly lint ../contracts/*.yaml --config ../contracts/redocly.yaml`).

- [ ] **Step 1: 실패 테스트 작성**
  - `contract-mocks.test.ts`: `contracts/system.yaml`을 `@apidevtools/swagger-parser`로 역참조하고, MSW 핸들러를 `msw/node`의 `setupServer`로 띄워 `GET /api/system/ping`을 호출한 응답을 계약의 200 응답 스키마로 Ajv 검증 → 통과. 같은 파일에 `statusAsNumberIsRejected`: `{ "status": 1, "service": "booking" }`을 같은 검증기에 넣으면 실패를 단언(검증기가 실제로 잡는지 확인).
  - `mock-not-in-prod.test.ts`: `VITE_USE_MOCK` 없이 production 모드로 빌드한 `dist/assets/*.js`에 문자열 `msw`와 `mockServiceWorker`가 없음을 단언.
  - `SystemPingContractTest`: MockMvc로 `GET /system/ping` → 상태 200, 응답이 `contracts/system.yaml`에 대해 유효. 같은 클래스에 `invalidResponseIsRejected`: 시험용 컨트롤러가 `{ "status": 1 }`을 돌려주게 한 경우 검증이 실패함을 단언.

- [ ] **Step 2: 실패 확인**

Run: `cd frontend && npx vitest run tests/contract-mocks.test.ts tests/mock-not-in-prod.test.ts; cd ../backend && ./gradlew :booking-app:test --tests '*SystemPingContractTest*'`
Expected: FAIL (계약·핸들러·컨트롤러 없음)

- [ ] **Step 3: 구현** — 계약 파일과 Redocly 규칙(권장 규칙 + 응답 `example` 필수), `contracts:types`로 타입 생성, `createApiClient`, `startMocking`, `system` 핸들러, `npx msw init public`, 컨트롤러(`{ status: "ok", service: "booking" }`). 서비스 앱 첫 화면 제목 아래에 `GET /system/ping` 결과(`booking: ok`)를 표시한다. 계약 파일은 백엔드 테스트가 레포의 `contracts/`를 직접 읽게 한다(복사본을 두지 않는다).

- [ ] **Step 4: 통과 확인**

Run: `cd frontend && npm run contracts:lint && npm run contracts:types && git diff --exit-code src/api/schema.d.ts && npx vitest run && cd ../backend && ./gradlew test`
Expected: 계약 검사 오류 0, 생성 타입이 커밋본과 같음, 프론트엔드·백엔드 시험 모두 PASS

- [ ] **Step 5: 화면 확인** — 두 모드에서 같은 화면이 같은 결과를 보이는지 확인한다.
  - 목업: `cd frontend && VITE_USE_MOCK=true npm run dev` → `localhost:5173`에 `booking: ok` (백엔드를 띄우지 않은 상태)
  - 연결: Compose와 `booking-app`을 띄우고 `npm run dev` → 같은 `booking: ok`, 브라우저 네트워크 탭에서 요청이 `localhost:8080`으로 프록시됨

- [ ] **Step 6: Commit**

```bash
git add contracts/ frontend/ backend/booking-app/
git commit -m "feat(t01): OpenAPI 계약과 MSW 목업, 계약 시험 기반"
```

---

### Task 9: CI

**Files:**
- Create: `.github/workflows/backend.yml`, `.github/workflows/python.yml`, `.github/workflows/frontend.yml`, `.github/workflows/secrets.yml`, `.gitleaks.toml`

**Interfaces:**
- Consumes: Task 2~8의 테스트 명령.
- Produces: 워크플로 이름 `backend`, `python`, `frontend`, `secrets`. 트리거는 `pull_request`와 `main` 푸시. 경로 필터: `backend/**`·`contracts/**`, `support/**`·`crowd/**`, `frontend/**`·`contracts/**`. 계약이 바뀌면 백엔드와 프론트엔드 시험이 함께 돈다. `secrets`는 경로 필터 없이 항상.
- 외부 저장소의 PR(`github.event.pull_request.head.repo.fork == true`)에서는 비밀 값을 쓰는 작업이 없도록 한다. 이 계획의 워크플로는 비밀 값을 쓰지 않는다. 권한은 `contents: read`.

- [ ] **Step 1: 실패 확인용 검사** — 워크플로 파일이 없는 상태에서 `actionlint .github/workflows/*.yml` → 파일 없음 오류.

- [ ] **Step 2: 구현**
  - `backend.yml`: JDK 21(Temurin), Gradle 캐시, `cd backend && ./gradlew test`(Testcontainers는 러너의 Docker 사용)
  - `python.yml`: uv 설치, `support`·`crowd` 각각 `uv run pytest -q`, `uv run ruff check .`
  - `frontend.yml`: Node 22, `npm ci`, `npm run contracts:lint`, `npm run contracts:types` 후 `git diff --exit-code src/api/schema.d.ts`(생성 타입이 계약과 어긋나면 실패), `npm test`, `npm run typecheck`, `npm run build`
  - `secrets.yml`: gitleaks 실행(전체 이력), `.gitleaks.toml`에서 `deploy/local/.env.example`의 `change-me` 값만 허용 목록에 둔다

- [ ] **Step 3: 확인**

Run: `actionlint .github/workflows/*.yml && gitleaks detect --source . --config .gitleaks.toml --no-banner`
Expected: actionlint 오류 0, gitleaks "no leaks found"

- [ ] **Step 4: 탐지 확인** — 임시 파일에 가짜 AWS 형식 키 문자열을 넣고 `gitleaks detect --no-git --source <임시 폴더>`가 1건을 찾는지 확인한 뒤 임시 파일을 지운다(커밋하지 않음).

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/ .gitleaks.toml
git commit -m "ci(t01): 경로별 빌드·시험과 비밀 값 검사"
```

---

## 계획 마감

- 이 계획은 개발 기반이라 서비스 기능이 없다. 마감 시연은 두 가지를 보여 준다.
  1. README의 순서대로 Compose → `booking-app` → `support` → `frontend`를 띄워 `localhost:5173`, `localhost:5173/holiday/x`, `localhost:5173/admin/x`에서 각 제목이 보이고, `localhost:8080/actuator/health`가 UP인지.
  2. 화면 먼저 흐름의 최소 예: 백엔드 없이 목업 모드에서 `booking: ok`가 보이고, 백엔드를 띄운 연결 모드에서 같은 화면에 같은 값이 보이는지.
- 캡처는 `capture` 스킬로 남긴다.
- 다음 계획 T02(디자인 기반과 전체 목업)는 이 계약·목업 기반 위에서 기능별 계약 초안과 세 앱의 목업 화면을 만든다.
- 진행 상황과 구현 메모는 [구현 과정 기록](2026-11-27-tourist-progress.md)의 T01 절에 남긴다.
