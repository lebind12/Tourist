---
title: Tourist 서비스 구현 과정 기록
date: 2026-11-27
type: plan
area: [service, progress]
status: active
related: [2026-11-27-T177, 2026-11-27-T180, docs/plans/2026-11-27-tourist-roadmap.md, docs/plans/2026-11-27-t01-foundation.md]
---

# Tourist 서비스 구현 과정 기록

[로드맵](2026-11-27-tourist-roadmap.md)의 계획과 Task가 실제로 어떻게 진행됐는지를 남기는 문서다. 결정의 이유는 ADR과 일지에, 수치는 실험 기록에 쓰고, 이 문서에는 **누가 언제 무엇을 했고 어디까지 왔는지**만 적는다.

## 작성 규칙

- **조율 세션**: Task를 워커에게 배정할 때 행을 추가하고, 검토 결과와 사용자 승인을 받을 때 상태를 고친다.
- **구현 워커**: Task를 끝내면 해당 Task 절의 "구현 메모"에 한 일, 계획과 달라진 점과 이유, 막힌 점을 적는다.
- **상태 값**: `대기` → `구현 중` → `검토 중` → `수정 중` → `검토 통과` → `목업 승인 대기` → `목업 승인` → (백엔드 구현·연결) → `사용 승인 대기` → `승인`. 화면 없는 계획은 목업 단계를 건너뛴다. 실패로 넘긴 경우 `인계`(다음 순위 워커).
- **승인 두 번**: 서비스 기능 계획은 목업 모드에서 화면·흐름을 승인받고(목업 승인), 실제 백엔드에 연결한 같은 화면을 직접 사용해 승인받는다(직접 사용 승인). 승인 날짜와 대화 번호를 계획 현황 표에 적는다.
- 커밋 해시, 검토 보고서 경로, 캡처 경로, 대화 번호를 반드시 남긴다. 테스트 결과는 텍스트로 붙인다.
- 결정 주체 표기를 넣지 않는다.

## 계획 현황

| 계획 | 상세 계획 | 브랜치 | 상태 | 시작 | 목업 승인 | 직접 사용 승인 |
|---|---|---|---|---|---|---|
| T01 기반 구축 | [t01-foundation](2026-11-27-t01-foundation.md) | `feat/t01-foundation` | 승인 | – | 해당 없음 | 2026-11-27 (T203) |
| T02 디자인·전체 목업 | [t02-frontend](2026-11-29-t02-frontend.md) | `lebind12/design-mockups`, `lebind12/design-holiday`, `lebind12/design-admin` | 디자인 목업 승인(관리 앱 보류), 본 화면 구현 중 | 2026-11-28 | 탐색 목업: 명절 앱 2026-11-29 (T027), 서비스 앱 2026-11-29 (T042) / 본 화면: – | – |
| T03 인증 | [t03-auth](2026-11-27-t03-auth.md) | `feat/t03-auth` | 승인(직접 확인 보류) | 2026-11-27 | 2026-11-28 (T007) | 2026-11-29 (T017), 직접 확인 보류 |
| T04 데이터 적재 | [t04-data](2026-11-29-t04-data.md) | `feat/t04-data` | 구현 중 | 2026-11-29 | 해당 없음(화면 연결은 T02 승인 후) | 완료 시 승인 예정, 직접 확인 보류 (T017) |
| T05 숙소 예약·결제 | 작성 예정 | – | 대기 | – | – | – |
| T06 교통 일반 예매 | 작성 예정 | – | 대기 | – | – | – |
| T07 일정·이벤트·알림 | 작성 예정 | – | 대기 | – | – | – |
| T08 명절 대기열·예매 | 작성 예정 | – | 대기 | – | – | – |
| T09 트래픽 생성기 | 작성 예정 | – | 대기 | – | – | – |
| T10 상담 서버 | 작성 예정 | – | 대기 | – | – | – |
| T11 관측 | 작성 예정 | – | 대기 | – | – | – |
| T12 인프라·배포 | 작성 예정 | – | 대기 | – | – | – |
| T13 정식 실험 1차 | 작성 예정 | – | 대기 | – | – | – |
| T14 2단계 분리 | 작성 예정 | – | 대기 | – | – | – |
| T15 정식 실험 2차 | 작성 예정 | – | 대기 | – | – | – |
| T16 크레딧 종료 대비 | 작성 예정 | – | 대기 | – | – | – |

## 사용자 사전 작업

| 작업 | 필요한 계획 | 상태 |
|---|---|---|
| Azure B 계열 vCPU 한도 증설 요청(10 → 20) | T12, T13 | 대기 |
| Grafana Cloud 무료 가입 | T11, T12 | 대기 |
| Supabase 계정과 서울 프로젝트 | T12 | 대기 |
| Vercel 계정과 레포 연결 | T12 | 대기 |
| 공공데이터포털 API 키(TourAPI, 관광 빅데이터, TAGO) | T04 | 대기 |
| 토스페이먼츠 테스트 키 | T05 | 대기 |
| 공공데이터 대상 지역 확정 | T04 | 대기 |

## T01 기반 구축

### Task 진행

| Task | 내용 | 구현 워커 | 검토 워커 | 상태 | 커밋 | 검토 보고서 | 대화 번호 |
|---|---|---|---|---|---|---|---|
| 1 | 모노레포 구조와 개발 안내 | Codex | Claude Opus 5.5 | 검토 통과 | `cbfa29bc11f1695d9e3436bf5b37ad28a86787f3` | Orca dispatch `ctx_c7479d721cd9` (With fixes, 반영 커밋 `d2a062be66f498edbf50c8184ca61a2c4cb95bee`) | 2026-11-27-T001 |
| 2 | Gradle 멀티 모듈 백엔드 | Codex | Claude Opus 5.5 | 검토 통과 | `f27fc0e20e0a47a5e04bc91a39fcea05bb7eed57` | Orca dispatch `ctx_13dff2c767d6` (With fixes, 반영 커밋 `e2c734f2454d5951e2008008d69e4c7a3f674358`) | 2026-11-27-T003 |
| 3 | 모듈 경계 검사 | Codex | Claude Opus 5.5 | 검토 통과 | `d3e28e8e906cc594efd81428e95d296728697708` | Orca dispatch `ctx_025c164368ac` (With fixes, 반영 커밋 `457d4d87e0525ab94e19b3f117c9db749ec850d5`) | 2026-11-27-T006 |
| 4 | 로컬 의존 서비스(Compose) | Codex | Claude Opus 5.5 | 검토 통과 | `467fc76580cf4e870e03f34f89b36e8ccc57a908`, `e60112a9ad2c76df75ae14c3f5c7a2ce40637840` | Orca dispatch `ctx_21f2d7030a06` (Yes, Minor 반영 커밋 `93d0ad5a686865c1cfc1d4de900ac017814e6636`) | 2026-11-27-T012, 2026-11-27-T013 |
| 5 | 스키마별 마이그레이션과 DB 계정 | Codex | Claude Opus 5.5 | 검토 통과 | `a271fa889f76da329923e23383e112e0615c0d3e` | Orca dispatch `ctx_6eedd9d2be52` (With fixes, 반영 커밋 `033764f8ed5f0e69072ec9cc7669470cd536cc7b`) | 2026-11-27-T015 |
| 6 | Python 프로젝트 뼈대 | Codex | Claude Opus 5.5 | 검토 통과 | `df5227e4134e6530d25f08cb119cdfca3843cd7b` | Orca dispatch `ctx_ef9c78a25761` (Yes, Minor 반영 커밋 `dede3372400bbcd62dac5c181dd0699eb03b6db7`) | 2026-11-27-T017 |
| 7 | 프론트엔드 뼈대 | Codex | Claude Opus 5.5 | 검토 통과 | `d9590f05a1fcbc86ab4019976059eecfbd9fa75e` | Orca dispatch `ctx_86267a5f8422` (Yes, Minor 반영 커밋 `2ae64aeb69e27f00df42f172a0d5e45d69a3f37e`) | 2026-11-27-T019 |
| 8 | 계약·목업 기반 | Codex | Claude Opus 5.5 | 검토 통과 | `4b47ab1b5bd984e75da43c797c9dcd1ccc49f9aa` | Orca dispatch `ctx_79a193b41c6f` (With fixes, 반영 커밋 `083ed7c26e6a1cdf1d58e53e2f307e4b9cf5ae34`) | 2026-11-27-T021 |
| 9 | CI | Codex | Claude Opus 5.5 | 검토 통과 | `25f752863bb0dd75b1b468cfc80010d8f720174a` | Orca dispatch `ctx_5dd10fa1b0b4` (Yes, 반영 커밋 `4baf1b29ed5b58d1e6af145caf59620086a59192`) | 2026-11-27-T023, 2026-11-27-T025 |

### 구현 메모

(Task가 끝날 때마다 아래 형식으로 추가한다.)

```
#### Task N · YYYY-MM-DD · <워커>
- 한 일:
- 계획과 달라진 점과 이유:
- 테스트 결과: (명령과 출력 요약)
- 막힌 점·다음 Task에 넘길 것:
```

#### Task 1 · 2026-11-27 · Codex

- 한 일: 루트 개발 안내와 인프라·부하 시험 자리 안내, 로컬 환경 변수 예시를 작성하고 `.gitignore`에 13개 규칙을 추가했다.
- 계획과 달라진 점과 이유: 구현 변경 없음. 자동 대화 기록 시작 시 의존성이 빠져 있어 `npm ci` 후 기록 명령으로 대화 번호를 발급했다.
- 테스트 결과: 변경 전 `git check-ignore deploy/local/.env backend/x/build/a frontend/dist/a`는 출력 없이 종료 코드 1을 반환했다. 변경 후 종료 코드 0과 아래 출력을 확인했다.

  ```text
  deploy/local/.env
  backend/x/build/a
  frontend/dist/a
  ```

  기록 하네스의 `npm test`도 153개 통과했다.

- 검토 반영: Terraform은 T12, k6는 T13으로 로드맵과 일치시켰다. 임시 디렉터리에서 `.env`가 없을 때만 복사하고 기존 파일의 내용을 보존하는 것을 확인했다. 반영 기록은 [2026-11-27-T003](../devlog/2026-11-27.md#2026-11-27-t003)에 남겼다.
- 막힌 점·다음 Task에 넘길 것: 로컬 실행 안내의 앱과 Compose 구성은 각 후속 Task에서 추가한다.

#### Task 2 · 2026-11-27 · Codex

- 한 일: Java 21과 Gradle 9.9.2 래퍼로 6개 모듈과 의존성을 구성했다. Spring Boot 4.0.10에서 예약 앱은 Spring MVC와 가상 스레드, 대기열 앱은 Spring WebFlux로 실행한다.
- 계획과 달라진 점과 이유: Spring Framework 7의 `SpringExtension`이 JUnit Jupiter 6 이상을 요구해 Spring Boot가 관리하는 6.0.3을 썼다. T12 쿠버네티스 배포를 위해 Spring Boot 4 기본 liveness·readiness 프로브를 사용한다. `/actuator/health`의 계약은 HTTP 200과 본문의 `status` 필드 `UP`으로 정리했다. [Spring Framework 테스트 문서](https://docs.spring.io/spring/reference/7.0/testing/testcontext-framework/support-classes.html), [Spring Boot 설정 문서](https://docs.spring.io/spring-boot/4.0/appendix/application-properties/)
- 테스트 결과: 구현 전 `cd backend && ./gradlew test`는 `:booking-app:compileTestJava`에서 `BookingApplication`을 찾지 못해 `BUILD FAILED`가 나왔다. `:queue-app:compileTestJava`도 `QueueApplication`이 없어 실패했다. 검토 반영 후 `cd backend && ./gradlew test`는 `BUILD SUCCESSFUL`이었고 두 앱의 health·liveness 테스트 4개가 통과했다. 기록 하네스의 `npm test`도 153개 통과했다.
- 실행 확인: `./gradlew :booking-app:bootRun`과 `./gradlew :queue-app:bootRun`으로 8080과 8081의 `/actuator/health`에서 상태 `UP`을 확인하고 두 앱을 종료했다. 8081의 IPv4 루프백은 기존 컨테이너가 사용 중이어서 검증 프로세스에만 `SERVER_ADDRESS=::1`을 적용했다.
- 막힌 점·다음 Task에 넘길 것: Task 5에서 예약 앱에 JDBC·Flyway 의존성을 추가할 때 테스트의 제외 설정을 제거하고 실제로 DB 자동 설정이 동작하는지 확인한다.

#### Task 3 · 2026-11-27 · Codex

- 한 일: 예약 앱의 테스트 클래스패스에서 ArchUnit 1.5.1과 JUnit 6으로 숙소·교통·회원의 상호 참조를 검사한다. 본 규칙 검사에서 테스트 클래스를 제외하고, `fixtureViolationIsDetected`는 `member.internal.MemberInternalMarker`를 참조하는 `BoundaryViolationFixture`를 가져와 같은 숙소 규칙이 위반을 보고하는지 확인한다.
- 검토 반영: ArchUnit 버전은 버전 카탈로그로 옮겼다. 이후에도 Spring Boot BOM이 관리하지 않는 버전은 카탈로그에 둔다. 숙소·교통 모듈에 내부 마커 클래스를 두어 빈 검사 대상으로 통과하는 예외를 제거했고, 두 앱의 readiness HTTP 200 시험을 추가했다.
- 테스트 결과: `cd backend && ./gradlew :booking-app:test --tests '*ModuleBoundaryTest*'`는 구현 전 ArchUnit 의존성과 `MemberInternalMarker`가 없어 `:booking-app:compileTestJava`에서 `BUILD FAILED`였다. 구현 후 `BUILD SUCCESSFUL`이었고 모듈 규칙 3개와 `fixtureViolationIsDetected`가 통과했다. `./gradlew test --rerun-tasks`로 백엔드 테스트 8개를 다시 실행해 모두 통과했다.
- 막힌 점·다음 Task에 넘길 것: T14 2단계 분리 전에 booking-app·shared 방향 경계 규칙 추가 여부를 결정한다.

#### Task 4 · 2026-11-27 · Codex

- 한 일: PostgreSQL 17과 pgvector, Redis 8, 단일 노드 Kafka KRaft를 로컬 Compose로 구성했다. PostgreSQL 초기화 SQL에서 마이그레이션 계정이 네 스키마를 소유하고 각 앱 계정이 자기 스키마에만 접근하도록 했다. `check.sh`는 DB·Redis·Kafka 도구를 각 컨테이너에서 실행한다.
- 계획과 달라진 점과 이유: `apache/kafka:4.1` 매니페스트가 없어 동일 계열의 공식 `apache/kafka:4.1.2`를 사용했다. 5432와 9092를 ChannelX가 사용해 사용자 결정으로 Tourist 호스트 포트를 `TOURIST_PG_PORT`·`TOURIST_REDIS_PORT`·`TOURIST_KAFKA_PORT`로 설정할 수 있게 했다. Kafka는 컨테이너용 내부 리스너와 호스트용 외부 리스너를 분리했다. [Apache Kafka 릴리스 목록](https://kafka.apache.org/community/downloads/)
- 테스트 결과: 구현 전 `bash deploy/local/check.sh`는 `compose.yaml`이 없어 종료 코드 1이었다. 미커밋 `.env`에서 호스트 포트를 15432/16379/19092로 지정하고 첫 기동과 `down -v` 후 재기동에서 모두 종료 코드 0을 확인했다. 두 번 모두 세 서비스가 healthy였고 PostgreSQL 스키마 4개·계정 5개·`vector` 확장, Redis `appendonly=yes`, Kafka 토픽 목록 조회가 성공했다. 스키마 소유권·기본 DML 및 시퀀스 권한·다른 스키마 접근 제한·`public` 생성 권한 회수, Redis `appendfsync=everysec`, 호스트 Kafka 브로커 주소 `localhost:19092`와 토픽 목록 조회도 두 번 확인했다. 포트 변수화 이후 ChannelX 컨테이너의 시작 시각은 바뀌지 않았다.
- 검토 반영: `pgvector/pgvector:0.8.7-pg17`과 `redis:8.12.0`을 내려받아 고정했다. `check.sh`는 Compose의 텍스트 출력으로 상태를 확인한다. 새 Compose 구성에서 `check.sh` 종료 코드 0을 확인했다. 기존 `\quit` 가드는 빠진 변수 이름을 출력한 뒤 성공 코드로 끝났다. Task 5 검토에서 가드를 SQL 오류로 바꿨고, `MEMBER_APP_PASSWORD`가 없는 새 Postgres 컨테이너가 `exited 3`이 되는 것을 확인했다. 확인용 컨테이너와 볼륨을 삭제했다.
- 막힌 점·다음 Task에 넘길 것: 비밀번호나 초기화 SQL이 바뀌면 Tourist 볼륨을 재생성한 뒤 기동한다.

#### Task 5 · 2026-11-27 · Codex

- 한 일: `tourist_migrator`로 member·lodging·transport에 각각 Flyway V1을 적용하고 `booking_app`을 예약 앱의 자동 설정 DataSource 계정으로 사용한다. `booking_app`은 세 모듈 계정을 상속한다. Testcontainers는 Compose와 같은 초기화 SQL을 재사용하고 테스트용 환경 변수를 주입한다.
- 계획과 달라진 점과 이유: Testcontainers도 Task 4 검토에서 고정한 `pgvector/pgvector:0.8.7-pg17`을 사용했다. 예약 앱의 health 테스트와 격리 테스트가 같은 PostgreSQL 테스트 구성을 쓰도록 했다.
- 테스트 결과: 구현 전 `./gradlew :booking-app:test --tests '*SchemaIsolationTest*'`는 `lodging.ping`, 스키마별 Flyway 이력, `DataSource`가 없어 4개 중 3개가 실패했다. 구현 후 `./gradlew test`와 `./gradlew test --rerun-tasks`가 `BUILD SUCCESSFUL`이었다. `SchemaIsolationTest` 4개를 포함한 전체 14개가 통과했다. Flyway 실행자가 `tourist_migrator`이고, 숙소 계정의 회원 스키마 조회 시 SQLState `42501`, 자기 스키마 쓰기 성공, `booking_app`의 세 스키마 조회 성공과 support 접근 제한을 확인했다.
- 실행 확인: Tourist 볼륨을 `down -v`로 삭제한 뒤 다시 띄웠다. 예약 앱 실행 환경에 `TOURIST_PG_PORT=15432`, `BOOKING_APP_PASSWORD`, `TOURIST_MIGRATOR_PASSWORD`를 전달했다. `curl -s localhost:8080/actuator/health`는 `{"groups":["liveness","readiness"],"status":"UP"}`를 반환했고 앱과 Tourist 컨테이너를 종료했다. ChannelX 컨테이너의 시작 시각은 작업 전후 동일했다.
- 검토 반영: 변수 누락을 PostgreSQL 초기화 실패로 처리한다. 별도 프로젝트와 호스트 포트 25432에서 `MEMBER_APP_PASSWORD`를 빼자 Postgres 컨테이너가 `exited 3`이 됐다. 확인용 컨테이너와 볼륨을 삭제했다. README의 Compose → `.env` 로드 → `bootRun` 순서로 `status: UP`을 확인했고, Flyway 스타터를 JDBC 스타터와 Flyway core·PostgreSQL 모듈로 교체한 뒤 Gradle 테스트 14개가 통과했다.
- 막힌 점·다음 Task에 넘길 것: 첫 JPA·리포지토리가 들어오는 계획에서 `schemaMigrations` 빈에 대한 초기화 순서를 `@DependsOn` 또는 `EntityManagerFactoryDependsOnPostProcessor`로 고정한다. T12 전에 아래 항목을 정한다.
  - Supabase 계정·권한 구성에 `01-roles.sql`을 재사용할지, 별도 bootstrap SQL을 둘지 결정한다.
  - 마이그레이션 접속은 직결 또는 세션 풀러를 사용한다. 트랜잭션 풀러(6543)는 사용 대상에서 제외한다.
  - 운영 마이그레이션을 Kubernetes Job 또는 init container로 분리할지 결정한다.

#### Task 6 · 2026-11-27 · Codex

- 한 일: Python 3.12 프로젝트 `tourist_support`와 `tourist_crowd`를 구성하고 `uv.lock`을 각각 생성했다. 상담 서버의 `/health`는 HTTP 200과 `{"status":"ok"}`를 반환한다. 트래픽 생성기는 환경 변수 세 개를 읽어 불변 `CrowdConfig`를 생성하며, 대기 인원이나 동시 행동 수가 0 이하이면 `ValueError`를 발생시킨다.
- 계획과 달라진 점과 이유: 구현은 계획을 따랐다. 작업 환경에는 uv가 없어 임시 디렉터리에 uv 0.13.10과 Python 3.12.16을 설치해 검증했다.
- 테스트 결과: 구현 전 `uv run pytest -q`는 두 프로젝트에서 모듈 부재로 `ModuleNotFoundError`와 종료 코드 2였다. 구현 후 상담 서버 1개, 트래픽 생성기 3개 테스트가 통과했고 두 프로젝트에서 `uv run ruff check .`와 `uv lock --check`가 통과했다. FastAPI `TestClient`가 사용하는 `httpx`에 대해 Starlette 사용 중단 예정 경고가 1건 있었다.
- 실행 확인: `cd support && uv run uvicorn tourist_support.app:app --port 8090`으로 띄운 뒤 `curl -fsS localhost:8090/health`가 `{"status":"ok"}`를 반환하는 것을 확인하고 종료했다.
- 검토 반영: `CrowdConfig` 로드에서 숫자 형식 오류와 빈 URL에 변수 이름을 표시한다. Starlette의 `httpx` 사용 중단 예정 경고 하나만 필터링했다. 상담 서버 테스트 1개와 트래픽 생성기 테스트 5개, 두 프로젝트의 Ruff 및 잠금 파일 검사에 통과했다.
- 막힌 점·다음 Task에 넘길 것: T10에서 Starlette·FastAPI를 올릴 때 개발 의존성을 `httpx`에서 `httpx2`로 바꾼다.

#### Task 7 · 2026-11-27 · Codex

- 한 일: Node 22에서 React 19, TypeScript, Vite 7.3.8, Vitest 4.1.12로 세 진입점을 구성했다. Vercel rewrites와 `apiUrl`을 추가하고 `frontend/package-lock.json`을 커밋했다.
- 계획과 달라진 점과 이유: 운영에서는 Vercel rewrites를 쓴다. 개발에서는 Vite 미들웨어가 `/holiday/*`와 `/admin/*`의 HTML 요청을 각 진입점으로 보낸다. `/api` 프록시 기본 대상은 `http://localhost:8080`이며 `VITE_API_PROXY_TARGET`으로 바꿀 수 있다.
- 테스트 결과: 구현 전 `npm ci`는 통과했고 `npx vitest run`은 `../src/common/api`와 `index.html`이 없어 실패했다. 구현 후 Vitest 테스트 4개가 통과했고 `npx tsc --noEmit`과 `npm run build`는 종료 코드 0이었다. 빌드에서 `dist/index.html`, `dist/holiday.html`, `dist/admin.html`을 확인했다.
- 실행 확인: `cd frontend && npm run dev`로 5173 포트를 열었다. `curl -fsS`로 HTML의 진입 스크립트 경로를 확인하고, Orca 브라우저에서 같은 URL을 열어 렌더링된 `main h1`을 확인했다.

  | 경로 | 제목 | HTML 진입 스크립트 |
  |---|---|---|
  | `/` | Tourist | `/src/service/main.tsx` |
  | `/holiday/x` | 명절 예매 | `/src/holiday/main.tsx` |
  | `/admin/x` | Tourist 관리 | `/src/admin/main.tsx` |

  임시 HTTP 서버를 `VITE_API_PROXY_TARGET`으로 지정하고 `/api/ping?x=1` 요청이 `/ping?x=1`로 도착하는 것도 확인했다. 개발 서버와 확인용 탭을 닫았다.

- 검토 반영: 개발 라우팅은 `Accept: text/html`이 있는 확장자 없는 경로에 적용한다. 파일 요청과 HTML을 요청하지 않는 호출을 브라우저 진입점으로 보내지 않는 것을 테스트한다. Vercel rewrites는 파일 시스템을 먼저 확인하고 실제 파일이 없을 때 적용된다. `npm test` 7개, `npm run typecheck`, `npm run build`, crowd pytest 5개가 통과했다.
- 막힌 점·다음 Task에 넘길 것: T12에서 Vercel 미리보기로 `/assets/*`, `/holiday`, `/holiday/x/y`, `/api/x`를 확인한다.

#### Task 8 · 2026-11-27 · Codex

- 한 일: OpenAPI `GET /system/ping` 계약, 응답 예시 검사, 생성 타입, API 클라이언트와 MSW 브라우저 워커를 구현했다. 예약 앱 컨트롤러를 추가했고 프론트 목업과 백엔드 응답을 같은 계약에 대조했다.
- 계획과 달라진 점과 이유: 생성 명령은 계약 파일이 하나일 때 바로 타입을 만들고 여러 개일 때 Redocly로 먼저 합친다. 계약 시험의 `tourist.contracts.dir`은 Gradle의 `backend/` 기준 `../contracts`를 지정한다. 운영 빌드에는 목업 JS와 `mockServiceWorker.js` 파일이 포함되지 않으며, 목업 플래그가 켜진 상태도 테스트한다.
- 테스트 결과: 구현 전 Vitest는 목업 핸들러 모듈을 찾지 못했고 Gradle은 `SystemPingController` 부재로 컴파일에 실패했다. 구현 후 Redocly 오류 0, 생성 타입 diff 없음, 프론트 테스트 11개와 타입 검사·빌드 통과, 백엔드 테스트 16개 통과를 확인했다. 예시를 지운 임시 계약은 Redocly의 `response-example-required`에 걸렸다.
- 실행 확인: Orca 브라우저에서 목업 모드는 백엔드 없이 `/api/system/ping`에 서비스 워커 응답 HTTP 200, 연결 모드는 Vite를 거쳐 예약 앱 응답 HTTP 200을 받았다. 두 모드 모두 `booking: ok`를 표시했다. [캡처 비교](../changes/2026-11-27-T021-system-ping.md)
- 검토 반영: 프론트 계약 검증을 `responseValidator`로 모으고 계약 밖 필드와 필수 필드 누락을 거부하는 테스트를 추가했다. Orca 브라우저에서 `/lodging/1/rooms`를 새로고침해 서비스 앱과 `booking: ok`가 표시되는 것을 확인했다. 프론트 18개, 백엔드 16개 테스트, 타입 검사와 빌드가 통과했다.
- 막힌 점·다음 Task에 넘길 것: 새 기능 계약을 추가할 때 [계약 안내](../../contracts/README.md)의 순서를 따른다.

#### Task 9 · 2026-11-27 · Codex

- 한 일: `backend`, `python`, `frontend`, `secrets` 워크플로를 추가했다. 변경 경로에 따라 시험을 실행하고 비밀 값 검사는 전체 Git 이력을 대상으로 한다. 백엔드 워크플로가 `backend/`에서 호출하는 Gradle 계약 시험은 저장소의 `../contracts`를 읽는다. 액션은 커밋 SHA로 고정했다.
- 계획과 달라진 점과 이유: 발견된 AWS 키 형식 2건은 기록 하네스의 동일한 마스킹 테스트 값과 계획 문서에 복사된 예제였다. 해당 규칙, 원래 커밋 두 개, 파일 경로와 정확한 테스트 값이 함께 일치할 때만 예외로 처리했다. actionlint 1.7.12는 공식 릴리스를 임시 디렉터리에 내려받아 사용했고 Gitleaks 8.30.1은 기존 로컬 설치를 사용했다. CI에서 설치할 Linux 아카이브는 공식 SHA-256과 일치함을 확인했다.
- 테스트 결과: 구현 전 actionlint는 워크플로가 없어 파일 없음 오류를 반환했다. 구현 후 actionlint 오류 0, Gitleaks `no leaks found`를 확인했다. 별도의 임시 파일에 넣은 가짜 AWS 형식 값은 `aws-access-token` 1건과 종료 코드 1을 반환했고 확인 후 임시 파일을 삭제했다. 프론트와 Python 워크플로의 명령도 로컬에서 실행해 통과했다.
- 검토 반영: 백엔드 워크플로는 초기화 SQL 변경에도 실행한다. 경로 필터가 있는 워크플로는 각자 설정 파일의 변경을 감지한다. 백엔드는 체크아웃 직후 Gradle 래퍼를 검증한다. actionlint 오류 0과 Gitleaks `no leaks found`를 확인했다.
- 막힌 점·다음 Task에 넘길 것: Review Focus 셋째 줄의 `down -v` 재생성은 CI에서 Testcontainers로만 간접 보장한다. Compose `check.sh`는 수동으로 확인한다. GitHub 실행은 브랜치를 푸시하고 PR을 열 때 확인한다.

### 계획 단위 마감

- 시연 방법: [README의 로컬 실행 순서](../../README.md#로컬-실행)대로 Compose → 예약 앱 → 상담 서버 → 프론트엔드를 실행한다. 목업 확인은 백엔드를 내린 상태에서 `cd frontend && VITE_USE_MOCK=true npm run dev`로 시작한다. 실제 연결 확인은 목업 개발 서버를 종료한 뒤 Compose와 예약 앱을 먼저 시작하고 `cd frontend && npm run dev`를 실행한다.
- 확인 시나리오: `localhost:5173`의 `Tourist`, `/holiday/x`의 `명절 예매`, `/admin/x`의 `Tourist 관리`와 `localhost:8080/actuator/health`의 `UP`을 확인한다. 목업과 실제 연결 모드 각각에서 `/`를 열어 `booking: ok`가 표시되는지 확인한다.
- 전후 캡처: [목업·실제 연결 캡처 비교](../changes/2026-11-27-T021-system-ping.md)
- 사용자 승인: 2026-11-27 22:28 승인 (대화 2026-11-27-T203), 시나리오 1~5 확인

## T03 인증

### Task 진행

| Task | 내용 | 구현 워커 | 검토 워커 | 상태 | 커밋 | 검토 보고서 | 대화 번호 |
|---|---|---|---|---|---|---|---|
| 1 | 인증 계약과 목업 핸들러 | Codex gpt-6.2-sol | Claude Opus 5.5 | 검토 통과 | `53ffeaea56b9a39f6b8ccd7fb6d5c2f995b4d532` | Orca dispatch ctx_623b491c854d (With fixes, 반영 커밋 `65f6e0834546cdc26403ea8629137e1a4e4fa7e2`) | 2026-11-27-T007, 2026-11-28-T001 |
| 2 | 프론트엔드 인증 세션과 최소 화면(목업 승인) | Codex gpt-6.2-sol | Claude Opus 5.5 | 검토 통과 | `5d8eaebd102e165248c193ee2b00705b02e13aa0` | Orca dispatch ctx_75eb5595ad0f (With fixes, 반영 커밋 `11b35148dfa7f25a206465cf9b12cf0ddffada64`), 재검토 ctx_7d6bd91acd6f (No → 반영 커밋 `870120af26cc381133197aa29a49bf2741a6e33c`), 최종 재검토 ctx_445cda08679a (Yes) | 2026-11-28-T001, 2026-11-28-T003, 2026-11-28-T005, 2026-11-28-T007 |
| 3 | 계정 저장과 가입·체험 계정 | Codex gpt-6.2-sol | Claude Opus 5.5 | 검토 통과 | `67b62262beb1c6d5235908a75be23c0df7d636d9` | Orca dispatch ctx_9f3dbe3d97c2 (Yes, Minor 반영 커밋 `0cd1839f2f13f89a1ced73b6e0088f3d1bb0c4ac`) | 2026-11-28-T008, 2026-11-28-T010 |
| 4 | ES256 서명과 공개 키 목록 | Codex gpt-6.2-sol | Claude Sonnet 5.5 | 검토 통과 | `72bb175b7cd2e7820c32ce0bea609658ecee6598` | Orca dispatch ctx_358653378ea9 (With fixes, 반영 커밋 `e64609c6ae1191aa4105456c1fe4e8b64f08de2b`) | 2026-11-28-T010, 2026-11-28-T012 |
| 5 | 공통 접근 토큰 검증기 | Codex gpt-6.2-sol | Claude Sonnet 5.5 | 검토 통과 | `3bf59a62f499303bd5dfb3ae44d532ad6fd74903` | Orca dispatch ctx_b599afb7ca33 (With fixes, 반영 커밋 `cb42b2f07d6ff4f4d0ebc0f50ae23c115107a608`), 재검토 ctx_1df0863987c6 Yes, Important 3은 rejectsNonEs256BeforeKeyLookup으로 대체 | 2026-11-28-T012, 2026-11-28-T015 |
| 6 | 로그인·재발급 회전·로그아웃·내 정보 | Codex gpt-6.2-sol | Claude Sonnet 5.5 | 검토 통과 | `b732653626e592965ebdbdca0ab9ffeb95f6a658` | Orca dispatch ctx_cec04dd3366e (Yes, Minor 반영 커밋 `7cf023b3194d5a64c3144f832303fd3875689e6b`) | 2026-11-28-T018, 2026-11-28-T020 |
| 7 | 연결과 직접 사용 준비 | Codex gpt-6.2-sol | Claude Sonnet 5.5 | 검토 통과 | `f9b52383f09ea045cbd56762d3a68d88ff4803eb` | Orca dispatch ctx_ab81ac4cae3a (With fixes, 반영 커밋 `9e18d5329f21cf936450d5f970233d7e607de41d`) | 2026-11-28-T020, 2026-11-28-T023 |

### 구현 메모

#### Task 1 · 2026-11-27 · Codex gpt-6.2-sol

- 한 일: 회원 인증 연산 7개의 OpenAPI 계약을 작성하고 타입을 생성했다. MSW 핸들러에서 가입, 체험, 로그인, 재발급과 로그아웃, 내 정보 조회, 공개 키 목록을 제공한다. 재발급 목업은 토큰을 회전하며 10초 유예와 재사용 시 세션 폐기를 처리한다.
- 계획과 달라진 점과 이유: 기존 `responseValidator`는 JSON 응답만 읽었다. 오류 응답도 같은 검증기로 확인하도록 미디어 유형 인자와 UUID 형식 검증을 추가했다. 타입 재생성 비교는 생성본을 스테이징한 뒤 실행해 기존 `HEAD`와의 차이 대신 연속 생성 결과의 차이를 확인했다. 계획의 테스트 단언값은 그대로 적용했다.
- 테스트 결과: Step 2에서 회원 인증 핸들러 모듈을 찾지 못해 새 스위트가 실패했고 기존 18개 테스트는 통과했다. Step 4에서 계약 lint 오류 0건, `schema.d.ts` 재생성 차이 없음, 프런트 테스트 28개 통과, TypeScript 오류 0건을 확인했다.
- 막힌 점·다음 Task에 넘길 것: Task 1 독립 검토가 남았다. 목업의 토큰 상태는 메모리에 있으므로 브라우저 전체 새로고침 후 세션 복원은 Task 2에서 확인해야 한다.

#### Task 1 검토 반영 · 2026-11-28 · Codex gpt-6.2-sol

- 한 일: 로그인 입력은 실패 시 401로 통일하고 객체의 추가 필드를 제한했다. 입력 정규화와 Unicode·BCrypt 길이 제한, 체험 계정 이름, 재발급 실패 시 쿠키 삭제를 계약과 목업에 반영했다.
- 테스트 결과: 반영 전 새 검증 7개가 실패했다. 반영 후 계약 lint와 타입 생성이 성공했고 테스트 34개, TypeScript 검사 오류 0건을 확인했다. 가입 이메일 형식 400과 재발급 30일 상한 시험을 포함했다.

#### Task 2 · 2026-11-28 · Codex gpt-6.2-sol

- 한 일: 모듈 메모리 세션, 한 탭의 단일 비행 재발급, 탭 간 `navigator.locks` 직렬화와 `BroadcastChannel` 결과 방송, 401 응답 후 한 번 재시도를 구현했다. 로그인·가입·내 정보 화면을 추가했고 React Router 7.18.7을 고정했다.
- 계획과 달라진 점과 이유: MSW의 브라우저 목업 서버 상태를 IndexedDB로 옮겨 새로고침과 탭 공유를 지원했다. MSW의 쿠키 저장 키 하나를 앱 저장소 단언에서 제외했다. 캡처 대상 목록이 비어 있어 Orca 브라우저로 직접 캡처했다.
- 테스트 결과: Step 2에서 새 세션 모듈이 없어 새 스위트가 실패했고 기존 34개는 통과했다. Step 4에서 프런트 테스트 40개, TypeScript 검사와 프로덕션 빌드가 통과했다. 루트 기록 테스트는 153개가 통과했다. Step 5에서 단일·두 탭 새로고침, 로그아웃과 보호 경로, 가입·체험 계정, 홈을 확인했다.
- 막힌 점·다음 Task에 넘길 것: 목업 승인 대기다. 개발 서버는 확인 후 종료했다.

#### Task 2 검토 반영 · 2026-11-28 · Codex gpt-6.2-sol

- 한 일: 탭 간 잠금과 잠금이 없을 때의 10초 유예, 회전된 쿠키, 로그아웃 방송을 자동 시험에 추가했다. 복원 중 서버에 연결할 수 없으면 `/me`에 재시도 버튼을 표시한다. 가입 원문은 문자열로 받고 정규화 후 검증하며, 401 재시도는 요청에 설정된 fetch를 사용한다. MSW 2.15.0과 가상 쿠키 저장 형식을 고정했다.
- 테스트 결과: 계약 lint 오류 0건, `schema.d.ts` 재생성 차이 없음, 프런트 테스트 45개 통과, TypeScript 검사와 빌드 성공. Orca의 별도 5313 포트에서 503이면 `/me`에 머물고 재시도 후 401이면 `/login`으로 이동하는 것을 확인했다.
- 막힌 점·다음 Task에 넘길 것: 로그인 상태의 `/login`·`/signup` 접근 처리는 T02에서 결정한다. 접근 토큰을 `BroadcastChannel`로 같은 출처 탭에 방송한다(같은 출처의 holiday·admin 앱도 수신 가능, 메시지 로그 금지). ADR 0006 보완 메모 후보다.

#### Task 2 재검토 반영 · 2026-11-28 · Codex gpt-6.2-sol

- 한 일: 요청에 설정된 fetch를 함수로 호출하도록 401 재시도를 수정했다. 복원 실패 화면을 확인할 때 `VITE_MOCK_REFRESH_503=true`로 목업 재발급만 503을 반환할 수 있게 했다.
- 테스트 결과: 수정 전 `retriesOnceAfterInvalidToken`에서 `TypeError: Illegal invocation`을 재현했다. 수정 후 테스트 45개, TypeScript 검사와 빌드가 통과했다. Orca 목업에서 토큰 만료 뒤 `/member/me 401 → refresh 200 → /member/me 200`과 정상 화면을 확인했다. [브라우저 결과와 503 재현 절차](../changes/2026-11-28-T001-auth-mock.md#task-2-재검토-확인)

#### Task 3 · 2026-11-28 · Codex gpt-6.2-sol

- 한 일: `member.account`와 대소문자를 무시하는 이메일 유일 인덱스를 만들었다. 가입 검증과 BCrypt 저장, 체험 계정, 로그인 검증, 읽기 전용 회원 조회를 구현했다.
- 계획과 달라진 점과 이유: `booking.auth`의 새 테스트가 상속할 수 있도록 기존 Postgres 통합 시험 기반 클래스의 가시성을 공개로 바꿨다. 홈 환경의 기본 Java 17 대신 Gradle이 요구하는 Java 21 경로를 명령 환경에 지정했다.
- 테스트 결과: Step 2의 `:booking-app:compileTestJava`에서 `AccountService`, `MemberDirectory`, 가입·로그인 예외 타입을 찾지 못했다. Step 4 `./gradlew test`는 백엔드 28개가 통과했다. 계정 통합 시험 12개와 모듈 경계 시험 4개가 포함된다.
- 막힌 점·다음 Task에 넘길 것: Task 3 독립 검토가 남았다.

#### Task 3 검토 반영 · 2026-11-28 · Codex gpt-6.2-sol

- 한 일: 이메일 유일 인덱스 위반만 원인 예외 없는 `EmailTakenException`으로 변환한다. 표시 이름 원문의 제어 문자와 양방향 제어·서식 문자를 거부하도록 서버·계약·목업을 맞췄다. Clock 빈을 `TimeConfig`로 옮겼다.
- 테스트 결과: 백엔드 31개, 프런트엔드 47개, 계약 lint와 타입 생성·검사가 통과했다. 계정 시험에 잘못된 kind 직접 삽입 거부와 주입 Clock의 저장 시각 검증을 추가했다.
- 막힌 점·다음 Task에 넘길 것: Task 6은 `EmailTakenException`, `InvalidCredentialsException`, `ValidationFailedException`을 로그 없이 계약 응답으로만 변환한다.

#### Task 4 · 2026-11-28 · Codex gpt-6.2-sol

- 한 일: PKCS#8 P-256 키로 ES256 접근 토큰을 서명하고, 현재와 퇴역 공개 키를 JWKS로 제공한다. 로컬 키 생성 스크립트와 실행 안내를 작성했다.
- 계획과 달라진 점과 이유: 개인 키 파일만으로 공개 키를 계산하기 위해 카탈로그에 Bouncy Castle을 추가했다. Spring 통합 시험에는 각 JVM에서 생성한 임시 개인 키를 주입한다.
- 테스트 결과: Step 2의 `:booking-app:compileTestJava`에서 Nimbus와 서명 타입을 찾지 못했다. Step 4 백엔드 36개가 통과했다. JWKS 계약, 공개 좌표, 개인 키 값 비공개, 서명·클레임 시험을 포함한다. OpenSSL이 생성한 `review-1.pem`과 `review-1.pub.pem` 모두 `-rw-------`(600)이고 OpenSSL 키 검사를 통과했다. 시험 키는 확인 후 삭제했다.
- 막힌 점·다음 Task에 넘길 것: Task 4 독립 검토가 남았다.

#### Task 4 검토 반영 · 2026-11-28 · Codex gpt-6.2-sol

- 한 일: 생성 과정에서 명명 곡선 OID를 확인한다. 개인 키 로딩과 잘못된 설정 시험을 보강했고, JWKS에 5분 공개 캐시를 지정했다. 이메일 제약 처리와 PostgreSQL 예외 참조는 저장소 계층으로 옮겼다.
- 결정과 이유: PKCS#8 곡선 식별자를 확인하고 개인 키에서 공개 좌표를 안전하게 구하도록 Bouncy Castle을 유지했다.
- 테스트 결과: 백엔드 43개 통과. 시스템 LibreSSL 3.3.6과 Homebrew OpenSSL 3.6.2에서 생성한 키를 각각 `LocalEcKeySigner`로 열어 서명을 확인했다. 두 쌍의 권한은 600이었고 확인한 뒤 삭제했다.

#### Task 5 · 2026-11-28 · Codex gpt-6.2-sol

- 한 일: Spring 없이 ES256 서명, 발급자·대상 서버, 시간 오차와 계정 식별자를 검증한다. JWKS 캐시는 시작 시 읽고 조회 시 10분 갱신 여부를 검사한다. 미등록 kid의 추가 조회는 60초당 한 번으로 제한하고, 요청 실패 시 마지막 목록을 유지한다.
- 계획과 달라진 점과 이유: HS256 시험은 독립 시험용 비밀 키로 서명한 유효 입력으로 ES256 고정 규칙과 `ALGORITHM` 응답을 단언한다.
- 테스트 결과: Step 2에서 인증 API와 구현 타입 누락으로 `:shared:compileTestJava`가 실패했다. Step 4에서 전체 58개, 새 검증기·캐시 시험 15개가 통과했다. 토큰 헤더가 가리킨 로컬 HTTP 서버의 요청 수는 0건이었다.
- 막힌 점·다음 Task에 넘길 것: Task 5 독립 검토가 남았다.

#### Task 5 검토 반영 · 2026-11-28 · Codex gpt-6.2-sol

- 한 일: JWKS 갱신을 단일 비행으로 실행하고 동시에 들어온 요청은 마지막 스냅샷으로 답한다. 본문 64KiB, 연결부터 본문 처리까지 5초로 제한했다. 공개 EC P-256와 `use`·`alg`를 검사하고 미래 `nbf`를 `NOT_YET_VALID`로 구분한다. 발급자·대상 서버 상수를 공유한다.
- 테스트 결과: 수정 전 갱신 지연·본문 정체·크기 제한, 키 선택과 `nbf` 시험이 실패했다. 수정 후 `./gradlew test --rerun-tasks`에서 70개가 통과했다. 이번 실행에서 3초 지연 갱신 중 보관 키 조회는 0.006ms, 본문 정체 시 기존 키 반환은 5.012초였다.
- 새 시험: `knownKeyDoesNotWaitForThreeSecondRefresh`, `fiftyConcurrentUnknownKidsCauseOneAdditionalRequest`, `incompleteBodyTimesOutAndKeepsPreviousKeys`, `responseOver64KiBDoesNotReplaceCachedKeys`, `rejectsEncryptionUseAsUnknownKey`, `rejectsMismatchedJwkAlgorithmAsUnknownKey`, `rejectsRsaAsUnknownKey`, `embeddedJwkDoesNotChangeInvalidSignatureResult`, `rejectsUnknownCriticalHeader`, `acceptsSingleStringAudience`, `rejectsMissingExpiration`, `rejectsWrongEs256SignatureLength`.
- 시험 범위: Important 3은 `rejectsNonEs256BeforeKeyLookup`으로 대체했다. 비 ES256 알고리즘 여섯 종류 모두 `ALGORITHM`으로 거부되고 키 조회는 0회다. 공개 키 재료로 HMAC 토큰을 만드는 시험은 작성하지 않았으며, 기존 독립 시험 키로 HS256 거부를 확인하는 시험은 유지했다. 기존 `jku` 시험에 등록된 kid와 외부 요청 0건 단언을 추가했다.
- 막힌 점·다음 Task에 넘길 것: 같은 키로 다른 종류 JWT를 발급하게 되면 `typ` 검사를 추가한다.

- 재검토 반영: 65536바이트 JWKS 수용과 65537바이트 거부를 시험한다. 크기 검사를 잠시 제거했을 때 초과 응답 시험이 실패했다. ES256 철자 변형을 거부하고 기본 검증기 설정의 대상을 Tourist 대상 서버로 제한했다.

#### Task 6 · 2026-11-28 · Codex gpt-6.2-sol

- 한 일: PostgreSQL에 재발급 토큰의 SHA-256 해시를 저장한다. 로그인, 가입과 체험 신청, 재발급·로그아웃, Bearer로 내 정보 조회를 계약에 연결했다.
- 결정과 이유: 줄기의 첫 토큰 행을 먼저 잠근 뒤 요청 토큰 행을 잠근다. 같은 줄기의 회전과 폐기를 직렬화해 폐기 과정에서 새 토큰 행이 살아남지 않게 한다. `@CurrentMember`는 member와 booking이 같이 사용할 수 있도록 shared API에 두었다.
- 테스트 결과: Step 2는 세션 관련 타입이 없어 `:booking-app:compileTestJava`가 실패했다. Step 4에서 전체 85개, 새 세션·HTTP·계약 시험 12개가 통과했다. 응답 본문과 로그의 재발급 토큰 원문 비노출도 확인했다.
- 막힌 점·다음 Task에 넘길 것: Task 6 독립 검토가 남았다.

#### Task 6 검토 반영 · 2026-11-28 · Codex gpt-6.2-sol

- 한 일: 인증 요청·응답 계약 시험, Bearer 변형과 만료·변조 거부, 가입부터 재발급까지의 로그 비노출 시험을 보강했다. 인증 응답에 `Cache-Control: no-store`를 추가하고 예약 앱의 전역 토큰 오류 처리에서 문제 응답을 만든다.
- 테스트 결과: 검토 반영 후 백엔드 시험 88개가 통과했다. Bearer 없는 `/member/me`만 의도적으로 요청 검증을 제외한다.
- 막힌 점·다음 Task에 넘길 것: Content-Type 415 응답과 만료·폐기된 재발급 토큰 행의 정리 작업은 후속에서 다룬다.

#### Task 7 · 2026-11-28 · Codex gpt-6.2-sol

- 한 일: 실제 PostgreSQL·예약 앱·Vite 연결을 확인하고 사용자 실행 절차를 정리했다. Vite의 `/api` 경로 재작성과 Set-Cookie 속성 보존을 백엔드 직접 응답과 비교했다.
- 테스트 결과: 실제 연결에서 가입, 로그인과 로그아웃, 단일·두 탭 새로고침, 두 탭 로그아웃, 체험 계정, 홈, 사용된 쿠키 차단, 접근 토큰 만료 후 자동 재시도, 백엔드 중단 화면을 확인했다. 프런트 시험 47개, 타입 검사·빌드, 백엔드 시험 88개가 통과했다. [시나리오별 결과와 화면 캡처](../changes/2026-11-28-T020-auth-connected.md)
- 막힌 점·다음 Task에 넘길 것: 사용자 직접 사용 승인 대기다. 검증 포트의 서버와 검증용 Tourist 프로젝트는 종료했다.

#### 브랜치 검토 반영 · 2026-11-28 · Codex gpt-6.2-sol

- 한 일: CI와 동일한 Gitleaks 8.30.1이 감지한 `AuthFlowTest.java`의 쿠키 수명 값과 시연 계정 SHA-256 해시를 각 경로·값으로 제한해 허용했다. 실제 연결과 목업 실행 명령을 분리했고, 브라우저 시계 조정이 목업에서만 만료를 재현함을 기록했다.
- 테스트 결과: 브랜치 이력과 CI와 같은 `--all` 이력 스캔에서 0건을 확인했다. 임시 복사본에서 두 파일의 다른 위치에 추가한 합성 키는 각각 탐지됐다.
- 막힌 점·다음 Task에 넘길 것: 500 응답이 스택과 원인을 노출하지 않는 시험을 후속으로 남긴다. T03은 사용자 직접 사용 승인 대기다.

### 계획 단위 마감

- 목업 승인: 2026-11-28 02:38 승인, 대화 2026-11-28-T007, 시나리오 10개.
- 시연 방법: [README 로컬 실행 순서](../../README.md#로컬-실행)대로 Compose와 예약 앱을 시작한다. 프런트는 `cd frontend && npm ci && VITE_USE_MOCK=false npm run dev -- --host localhost`로 실행한다. Orca에서 `http://localhost:5173/login`을 연다.
- 확인 시나리오: 새 계정 가입, 로그아웃과 로그인, `/me` 새로고침, 두 탭 동시 새로고침, 두 탭 로그아웃, 체험 계정, 홈의 `booking: ok`, 만료 후 자동 재시도, 연결 실패. [직접 확인 절차](../changes/2026-11-28-T020-auth-connected.md#사용자-직접-확인)
- 전후 캡처: [목업](../changes/2026-11-28-T001-auth-mock.md) · [실제 연결](../changes/2026-11-28-T020-auth-connected.md).
- 사용자 승인: 2026-11-29 03:10 승인 (대화 2026-11-29-T017). 지금 직접 확인할 환경이 없어 확인 시나리오 실행은 보류했다. 워커 검증 결과(프런트 시험 47개, 백엔드 시험 88개, 실제 연결 시나리오 확인, Gitleaks 0건)를 근거로 승인했고, 보류한 직접 확인은 이후 배포 환경 확인(T12) 때 함께 한다.

## T04 공공데이터 적재와 가상 재고

### Task 진행

| Task | 내용 | 구현 워커 | 검토 워커 | 상태 | 커밋 | 검토 보고서 | 대화 번호 |
|---|---|---|---|---|---|---|---|
| 1 | 수집기 뼈대·원본 보관·사용량 장부 | Codex gpt-6.2-sol | – | 구현 중 | – | – | 2026-11-29-T017 |
| 2 | 관광지·축제 | Codex gpt-6.2-sol | – | 대기 | – | – | – |
| 3 | 혼잡 예측 | Codex gpt-6.2-sol | – | 대기 | – | – | – |
| 4 | 숙소·인허가·좌표 변환 | Codex gpt-6.2-sol | – | 대기 | – | – | – |
| 5 | 역·터미널·시각표 | Codex gpt-6.2-sol | – | 대기 | – | – | – |
| 6 | 경로 모양 | Codex gpt-6.2-sol | – | 대기 | – | – | – |
| 7 | 스키마·적재기 | Codex gpt-6.2-sol | – | 대기 | – | – | – |
| 8 | 가상 재고·좌석·매일 작업 | Codex gpt-6.2-sol | – | 대기 | – | – | – |
| 9 | 관광 조회 계약·백엔드 | Codex gpt-6.2-sol | – | 대기 | – | – | – |
| 10 | 표본 데이터셋·실행 안내 | Codex gpt-6.2-sol | – | 대기 | – | – | – |

### 구현 메모

(Task가 끝날 때마다 T01 형식으로 추가한다.)

### 계획 단위 마감

- 시연 방법:
- 확인 시나리오:
- 사용자 승인:

## T02 디자인·전체 목업

디자인 탐색 목업은 `prototypes/design/`의 일회성 화면이다. 승인된 화면을 기준으로 [T02 상세 계획](2026-11-29-t02-frontend.md)(계약 초안, `frontend/` 본 구현, 브랜치 `feat/t02-frontend`)을 진행한다.

| 묶음 | 브랜치 · 커밋 | 주소 | 상태 | 대화 번호 |
|---|---|---|---|---|
| A 서비스 앱(메인 지도·장바구니·로그인·내 예약·상담 위젯) | `lebind12/design-mockups` · A9 `6ed71aa` | localhost:5181 | 목업 승인 2026-11-29 (T042) | 2026-11-28-T001 ~ 2026-11-29-T042 |
| B 명절 앱 | `lebind12/design-holiday` · `4509e3f` | localhost:5182 | 목업 승인 2026-11-29 (T027) | 2026-11-29-T021 |
| C 관리 앱 | `lebind12/design-admin` · `e686eed` | localhost:5183/admin | 수정 없이 보류(서비스 앱 확정 후 재확인) | 2026-11-29-T021 |

### Task 진행 (본 화면)

| Task | 내용 | 구현 워커 | 검토 워커 | 상태 | 커밋 | 검토 보고서 | 대화 번호 |
|---|---|---|---|---|---|---|---|
| 1 | 디자인 토큰·공통 부품 | Codex gpt-6.2-sol | Claude Sonnet | 검토 1 반영 | `7053e30` | 검토 1: With fixes(Sonnet, ctx_575be2da110a), 반영 커밋 「fix(t02): 검토 1 반영 — 움직임 줄이기 시험과 목업 상태 유지」 | 2026-11-29-T001, 2026-11-29-T003 |
| 2 | 서비스 앱 계약·목업 응답 | Codex gpt-6.2-sol | Claude Sonnet | 검토 1 반영 | `9310a2e` | 검토 1: With fixes(Sonnet, ctx_575be2da110a), 반영 커밋 「fix(t02): 검토 1 반영 — 움직임 줄이기 시험과 목업 상태 유지」 | 2026-11-29-T001, 2026-11-29-T003 |
| 3 | 명절·상담·관리 계약·목업 응답 | Codex gpt-6.2-sol | Claude Sonnet | 검토 1 반영 | `a4da1be` | 검토 1: With fixes(Sonnet, ctx_575be2da110a), 반영 커밋 「fix(t02): 검토 1 반영 — 움직임 줄이기 시험과 목업 상태 유지」 | 2026-11-29-T001, 2026-11-29-T003 |
| 4 | 서비스 앱 셸 | Codex gpt-6.2-sol | – | 구현 완료, 검토 대기 | `b31416e` | – | 2026-11-29-T002 |
| 5 | 지도 화면(T04 병합 뒤) | – | – | 대기 | – | – | – |
| 6 | 장바구니·내 예약·알림 | Codex gpt-6.2-sol | – | 구현 완료, 검토 대기 | `179f2a5` | – | 2026-11-29-T002 |
| 7 | 상담 위젯 | Codex gpt-6.2-sol | – | 구현 완료, 검토 대기 | `feat(t02): 상담 위젯` | – | 2026-11-29-T002 |
| 8 | 관리 앱 | – | – | 대기 | – | – | – |
| 9 | 명절 앱 | – | – | 대기 | – | – | – |
| 10 | 마감·캡처·승인 요청 | – | – | 대기 | – | – | – |

### 구현 메모

(Task가 끝날 때마다 T01 형식으로 추가한다.)

#### Task 1 · 2026-11-29 · Codex

- 한 일: 세 앱의 공통 디자인 토큰과 글꼴, 공통 UI 12종, 진입점 3개의 `noindex`를 추가했다.
- 계획과 달라진 점과 이유: A9의 420px 최대 폭과 31vw 데스크톱 제한을 함께 적용했다. 모바일의 47dvh 바텀시트는 별도 `Sheet` 부품으로 제공한다. 글꼴은 목업의 시스템 대체 글꼴 목록을 사용한다. 자동 기록 시작에서 의존성이 빠져 루트 `npm ci` 후 기록 명령으로 대화 번호를 발급했다.
- 시험 결과: 변경 전 공통 UI 모듈 누락 및 3개 진입점 단언 실패. 변경 후 `npm run typecheck`, `npm test`(9파일 56개), `npm run build`(3개 진입점), `npm run contracts:lint`(2개 계약) 통과.
- 다음 Task에 넘길 것: 셸과 지도에서 공통 토큰과 부품을 가져온다. 장바구니 비행과 퐁당을 적용할 때 사용자 움직임 줄이기 설정을 따른다.

| 토큰 | 값 |
|---|---|
| 바탕·표면·본문 | `#f5f2e8` · `#fffdf7` · `#203834` |
| 바다 청록·코랄·민트 | `#176271` · `#d77564` · `#cbeadd` |
| 관제 바탕·표면·본문·강조 | `#101923` · `#17222e` · `#edf1f4` · `#87c9de` |
| 글꼴·숫자 | Inter, OS 기본 글꼴, 한국어 대체 글꼴 · `tabular-nums` |
| 간격·모서리 | 4/8/12/16/24px · 8/13/20/99px |
| 패널 그림자 | `0 12px 30px #2b484b2e, 0 2px 7px #283f3a10` |
| 패널·시트·사진 | 최대 420px, 헤더 아래 84px, 가장자리 18px · 47dvh · 16:9 |
| 모션 | 패널 335/35/0.87, 로그인 320/28/0.83, 장바구니 등장 470/29/0.84, 복원 430/16/0.67, 배지 590/19/0.55, 비행 0.68초, 눌림 9px·반동 13px |

#### Task 2 · 2026-11-29 · Codex

- 한 일: 숙소 4개, 교통 4개, 장바구니·내 예약·알림 10개 API 경로의 계약과 MSW 응답을 추가했다. 체험 회원 토큰으로 사용자별 장바구니를 분리하고, 담을 때 가격·현재 가격 차이, 항목별 예약 시작, 취소 환불·알림·읽음, 이용 완료 후 리뷰 작성과 생성 리뷰 집계 제외를 재현한다.
- 계획과 달라진 점과 이유: 장바구니 대안 교체는 `PUT /cart/items/{itemId}` 한 번으로 처리해 기존 항목과 새 항목이 중간 상태에 남지 않게 했다. `demo=fail-next`는 예약 시작 요청 하나에 붙이는 옵션이다. 목업 예약 날짜는 현재 서울 날짜 기준으로 배치해 날짜가 지나도 예정·지난 화면과 취소 수수료를 시연할 수 있다. 목업 숙소 요금과 경로는 A9의 간단한 예시를 따르며, 실제 날짜별 요금과 노선 모양은 백엔드 연결 단계에서 받는다.
- 시험 결과: 구현 전 장바구니 핸들러 모듈을 찾지 못해 서비스 계약 시험 실패. 구현 후 `npm run contracts:types`, `npm run typecheck`, `npm test`(10파일 62개), `npm run build`(3개 진입점), `npm run contracts:lint`(5개 계약) 통과. 세 계약의 모든 HTTP 응답 상태를 검증했다.
- 다음 Task에 넘길 것: Task 5는 검색·상세·대안 스키마와 사진 출처 `frontend/public/lodging/CREDITS.md`를, Task 6은 장바구니와 취소·알림 API를 사용한다. T05 연결 전 예약 시작은 성공 안내나 마감 결과를 반환한다.

#### Task 3 · 2026-11-29 · Codex

- 한 일: 명절 8개, 상담 4개, 관리 14개 경로의 계약과 MSW 응답을 추가했다. 번호표·입장권·창 제한·좌석 홀드, 상담 상태·근거 조항·인계 맥락, 관제 수치·트래픽 프리셋·공개 계정 권한을 시연할 수 있다.
- 계획과 달라진 점과 이유: 같은 출처의 탭은 `BroadcastChannel`로 상태를 받는다. 나중에 연 탭은 `localStorage`의 최신 상태에서 시작하고, 동시에 보낸 메시지는 Web Locks로 차례대로 기록한다. 명절은 상시 행사와 오픈 예정 예시를 각각 제공하고, 일반·명절 앱에서 같은 운행편을 조회한다. 명절 전용 날짜의 해당 운행편은 일반 예매 재고를 0으로 보인다. 번호표·입장권은 목업 서버가 생성한 임의 식별자로 조회한다. 실제 서명과 Redis 처리는 후속 백엔드에서 구현한다.
- 시험 결과: 변경 전 관리 핸들러 모듈을 찾지 못해 계약 시험이 실패했다. 변경 후 `npm run typecheck`, `npm test`(11파일 68개), `npm run build`(3개 진입점), `npm run contracts:lint`(8개 계약), `npm run contracts:types`가 통과했다. REST에서 아직 쓰이지 않는 WebSocket 스키마에 Redocly 경고 1개가 남는다. 행사 삭제 성공 204는 후속 백엔드의 소유자 계정 응답이다. 공개 계정의 403과 이유를 포함해 이번 목업이 제공하는 모든 HTTP 응답 상태를 검증했다.
- 브라우저 결과: `VITE_USE_MOCK=true`로 실행한 같은 출처의 서비스와 관리 탭에서 #1042의 상담 인계·배정·답장·해결을 확인했다. #1043에 두 탭에서 동시에 보낸 메시지 두 건도 보존됐다.
- 다음 Task에 넘길 것: Task 4는 `frontend/src/common/ui`, `frontend/src/common/design`, T03의 `authSession`·`createAuthedClient`를 사용한다. 헤더의 알림은 `GET /cart/notifications`와 항목·전체 읽음 요청을 쓴다. 명절 기본 행사는 `seollal`이고, Task 9는 창별 식별자와 입장권을 메모리에 둔다. Task 7과 8은 상담 REST를 같은 출처에서 호출하고, WebSocket 실연결은 T10에서 한다.

##### Task 1~3 계약 경로

경로는 OpenAPI 기준이다. 브라우저에서는 `/api`를 앞에 붙인다.

| 계약 | 경로 |
|---|---|
| `lodging.yaml` | `/lodging/properties`, `/lodging/properties/{lodgingId}`, `/lodging/properties/{lodgingId}/reviews`, `/lodging/alternatives` |
| `transport.yaml` | `/transport/stops`, `/transport/trips`, `/transport/routes/{routeId}`, `/transport/alternatives` |
| `cart.yaml` | `/cart/items`, `/cart/items/{itemId}`, `/cart/items/{itemId}/start`, `/cart/reservations`, `/cart/reservations/{reservationId}`, `/cart/reservations/{reservationId}/cancellation-quote`, `/cart/reservations/{reservationId}/cancellation`, `/cart/notifications`, `/cart/notifications/{notificationId}/read`, `/cart/notifications/read` |
| `holiday.yaml` | `/holiday/events`, `/holiday/events/{eventId}`, `/holiday/events/{eventId}/queue-tickets`, `/holiday/events/{eventId}/queue-tickets/{ticketId}`, `/holiday/events/{eventId}/queue-tickets/{ticketId}/admission`, `/holiday/events/{eventId}/trips`, `/holiday/events/{eventId}/trips/{tripId}/seats`, `/holiday/events/{eventId}/trips/{tripId}/hold` |
| `support.yaml` | `/support/conversations`, `/support/conversations/{conversationId}`, `/support/conversations/{conversationId}/messages`, `/support/conversations/{conversationId}/messages/{messageId}/reaction` |
| `admin.yaml` | `/admin/auth/login`, `/admin/support/conversations`, `/admin/support/conversations/{conversationId}`, `/admin/support/conversations/{conversationId}/assignment`, `/admin/support/conversations/{conversationId}/messages`, `/admin/support/conversations/{conversationId}/resolution`, `/admin/bot-metrics`, `/admin/queue`, `/admin/payments`, `/admin/events`, `/admin/events/{eventId}`, `/admin/traffic/runs`, `/admin/traffic/runs/current`, `/admin/traffic/runs/{runId}` |

#### 검토 1 반영 · 2026-11-29 · Codex

- 움직임 줄이기 설정에 따라 패널과 시트가 즉시 열린다. 패널 폭 420px, 사진 비율 16:9, 장바구니 비행 0.68초와 스프링 수치를 시험으로 고정했다.
- 장바구니·예약·알림과 숙소 리뷰 상태를 브라우저 출처의 저장소에 기록한다. 손상되거나 버전이 다른 스냅샷은 초기화한다. 장바구니가 새로고침 뒤 유지되는지 Playwright에서 검증한다.
- WebSocket 문서용 스키마 하나를 린트 예외로 표시했다. 상담 반응 미선택은 이미 nullable이어서 null 저장 시험을 추가했다. 명절 매수 상한, 지난 날짜 담기와 예약 시작 409, 글꼴 대체 이유를 명시했다.

#### Task 4 · 2026-11-29 · Codex

- 한 일: 랜딩 영상과 포스터, 로그인 패널, 회원가입 3단계, 보호 주소 복귀, 오류 화면, 명절 알림 카드와 헤더를 구현했다.
- 계획과 달라진 점과 이유: 목업의 아이디 입력·사전 중복 확인 대신 T03 계약의 이메일과 가입 응답 409를 사용한다. 체험 계정 전환 메뉴는 기존 가입으로 연결된다. 계정 ID나 체험 기록을 이전하려면 별도 인증 계약이 필요하다. 로그인 뒤 검색어와 추천 선택을 `/?q=`에 보존하며 지도 이동은 Task 5에서 연결한다. 동작 줄이기 설정의 화면에는 포스터가 보인다.
- 시험 결과: 최초 Playwright에서 랜딩 제목을 찾지 못했다. 구현 후 프론트엔드 시험 68개와 Playwright 세 시나리오, 타입 검사, 빌드, 계약 린트가 통과했다.
- 캡처: [로그인 패널](../assets/captures/2026-11-29/T002/manual/t02-shell/after/a6-login-drop.png), [약관](../assets/captures/2026-11-29/T002/manual/t02-shell/after/a6-signup-terms.png), [보호 주소](../assets/captures/2026-11-29/T002/manual/t02-shell/after/a6-auth-required.png), [환영](../assets/captures/2026-11-29/T002/manual/t02-shell/after/a7-welcome-countdown.png). 같은 폴더에 명절 카드, 정보 오류, 404·서버 오류·만료도 남겼다.

#### Task 6 · 2026-11-29 · Codex

- 한 일: 장바구니의 날짜 순서·가격 변동·지난 항목, 예약 시작 결과와 대안 교체, 내 예약 목록·상세·취소, 알림 읽음과 상세 이동을 연결했다. 비교 지도와 예약 위치는 같은 2D MapLibre 부품으로 표시한다.
- 계획과 달라진 점과 이유: 장바구니 경로의 `point`·`routeId`를 원래 항목의 지도 표시에 사용하고, API가 `demoCanFailNext`를 줄 때만 실패 스위치를 표시한다. 시험은 체험 계정의 장바구니에 API로 담은 다음 진행한다. 만료의 [다시 찾기] 링크는 검색어와 항목 ID를 넘기고, 지도를 여는 동작은 Task 5에서 연결한다. 캡처의 후보와 알림 개수는 목업 데이터 상태에 따라 달라질 수 있다.
- 시험 결과: 구현 전 내 예약 카드를 찾지 못했고 계약 시험에서 원래 항목 좌표가 빠져 실패했다. 구현 후 프론트엔드 시험 68개와 Playwright 두 시나리오, 타입 검사, 빌드, 계약 린트가 통과했다. Vite는 지도를 열 때 내려받는 MapLibre 청크 크기를 경고한다.
- 캡처: [숙소 대안](../assets/captures/2026-11-29/T002/manual/t02-bookings/after/a9-cart-fail-any-lodging.png), [교통 대안](../assets/captures/2026-11-29/T002/manual/t02-bookings/after/a9-cart-fail-any-transport.png), [내 예약](../assets/captures/2026-11-29/T002/manual/t02-bookings/after/a7-reservations-upcoming.png), [예약 상세](../assets/captures/2026-11-29/T002/manual/t02-bookings/after/a7-reservation-detail.png), [취소 확인](../assets/captures/2026-11-29/T002/manual/t02-bookings/after/a7-cancel-modal.png), [알림](../assets/captures/2026-11-29/T002/manual/t02-bookings/after/a7-notifications.png). 같은 폴더에 실패 스위치, 지난 예약과 취소 완료를 남겼다.

#### Task 7 · 2026-11-29 · Codex

- 한 일: 상담 홈과 목록, 진행 중 상담 이어 보기, 대화·근거 조항·반응, 예약 카드에서 여는 취소 모달, 인계 맥락과 상태, 해결 후 만족도를 구현했다.
- 계획과 달라진 점과 이유: 위젯은 상담 REST를 열려 있는 동안 2초마다 조회한다. 서비스 앱 안에서 상담원 답장을 지어내는 목업 버튼 대신 같은 출처의 관리 API에서 배정·답장·해결을 받는다. 시험은 관리 탭에서 API를 호출하고 관리 앱 상담함 UI는 Task 8에서 연결한다. 챗봇 답변 반응은 API에 기록하고 해결 후 만족도는 현재 탭 세션에 둔다.
- 시험 결과: 구현 전 상담 버튼이 없어 Playwright가 실패했다. 프론트엔드 시험 68개, 타입 검사, 빌드, 계약 린트와 Playwright 두 시나리오가 통과했다. #1042의 상담원 왕복과 모바일에서 체험 로그인 후 문의 재개를 확인했다. 계약 시험에서 MSW 응답의 복제본과 원본을 연속으로 읽을 때 간헐 실패가 재현됐다. 시험 헬퍼가 본문을 한 번만 읽고 같은 내용을 상태 진단과 계약 검증에 사용하도록 정리했다.
- 캡처: [상담 홈](../assets/captures/2026-11-29/T002/manual/t02-support/after/a7-chat-home.png), [챗봇 답변](../assets/captures/2026-11-29/T002/manual/t02-support/after/a7-chat-bot-answer.png), [인계](../assets/captures/2026-11-29/T002/manual/t02-support/after/a7-chat-handoff.png), [상담원 답장](../assets/captures/2026-11-29/T002/manual/t02-support/after/a7-chat-agent.png), [해결·만족도](../assets/captures/2026-11-29/T002/manual/t02-support/after/a7-chat-resolved.png).
- 재현: 저장소 루트에서 `node --test --test-concurrency=1 frontend/e2e/service-*.pw.mjs`로 2단계 Playwright 흐름을 실행한다. 캡처를 다시 찍으려면 `TOURIST_E2E_CAPTURES`에 출력 폴더를 지정한다.
