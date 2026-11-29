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
| T02 디자인·전체 목업 | [t02-frontend](2026-11-29-t02-frontend.md) | `feat/t02-frontend` | 목업 승인(관리 앱 포함) | 2026-11-28 | 탐색 목업: 명절 앱 (T027), 서비스 앱 (T042) / 본 화면(세 앱, 목업 모드): 2026-11-29 | 각 기능 계획(T04~T10)에서 실제 API 연결 후 |
| T03 인증 | [t03-auth](2026-11-27-t03-auth.md) | `feat/t03-auth` | 승인(직접 확인 보류) | 2026-11-27 | 2026-11-28 (T007) | 2026-11-29 (T017), 직접 확인 보류 |
| T04 데이터 적재 | [t04-data](2026-11-29-t04-data.md) | `feat/t04-data` | 승인(직접 확인 보류) | 2026-11-29 | 해당 없음(화면 연결은 T02 Task 5) | 2026-11-29 (T017), 직접 확인 보류 |
| T05 숙소 예약·결제 | [t05-lodging-booking](2026-11-29-t05-lodging-booking.md) | `feat/t05-lodging-booking` | 승인 | 2026-11-29 | 2026-11-29 | 2026-11-29 (T107) |
| T06 교통 일반 예매 | [t06-transport](2026-11-29-t06-transport.md) | `integ/t06-t07-live` | 통합본 사용자 승인 | 2026-11-29 | 해당 없음(T02 화면 사용) | 2026-11-29 (T109) |
| T07 장바구니·이벤트·알림 | [t07-events-cart](2026-11-29-t07-events-cart.md) | `integ/t06-t07-live` | 통합본 사용자 승인 | 2026-11-29 | 해당 없음 | 2026-11-29 (T109) |
| T08 명절 대기열·예매 | [t08-holiday-queue](2026-11-29-t08-holiday-queue.md) | `feat/t08-holiday-queue` | 통합 시연 사용자 승인 | 2026-11-29 | [비교 캡처](../changes/2026-11-29-T003-t08-connected.md) | `0947232` 승인 범위 |
| T09 트래픽 생성기 | [t09-traffic](2026-11-29-t09-traffic.md) | `feat/t09-traffic` | 통합 시연 사용자 승인 | 2026-11-29 | 해당 없음 | `0947232` 승인 범위 |
| T10 상담 서버 | [t10-support](2026-11-29-t10-support.md) | `feat/t10-support` | 승인 | 2026-11-29 | 해당 없음(T02 화면 사용) | 2026-11-29 (T107) |
| T11 관측 | [t11-observability](2026-11-29-t11-observability.md) | `feat/t11-observability` | 1단계 main 병합(2단계: 기능 병합 뒤 실제 지표·Cloud 업로드) | 2026-11-29 | 해당 없음 | 해당 없음(운영 도구) |
| T12 인프라·배포 | [t12-infra](2026-11-29-t12-infra.md) | `feat/t12-infra` | 1단계(코드) main 병합, 2단계(실제 배포) 대기 | 2026-11-29 | 해당 없음 | 배포 환경 확인 때 |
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
| 1 | 수집기 뼈대·원본 보관·사용량 장부 | Codex gpt-6.2-sol | – | 구현 완료 | 4358ab5 | 검토 1: With fixes(Sonnet, dispatch ctx_91c1c0697bda), 반영 커밋 `ae42ffc` / 재검토: With fixes(ctx_7c386935f5e8), 반영 커밋 `ca0cc16` | 2026-11-29-T001 |
| 2 | 관광지·축제 | Codex gpt-6.2-sol | – | 구현 완료 | d429121 | 검토 1: With fixes(Sonnet, dispatch ctx_91c1c0697bda), 반영 커밋 `ae42ffc` / 재검토: With fixes(ctx_7c386935f5e8), 반영 커밋 `ca0cc16` | 2026-11-29-T001 |
| 3 | 혼잡 예측 | Codex gpt-6.2-sol | – | 구현 완료 | 88c96ed | 검토 1: With fixes(Sonnet, dispatch ctx_91c1c0697bda), 반영 커밋 `ae42ffc` / 재검토: With fixes(ctx_7c386935f5e8), 반영 커밋 `ca0cc16` | 2026-11-29-T001 |
| 4 | 숙소·인허가·좌표 변환 | Codex gpt-6.2-sol | – | 구현 완료 | 2ec1ace | 검토 1: With fixes(Sonnet, dispatch ctx_91c1c0697bda), 반영 커밋 `ae42ffc` / 재검토: With fixes(ctx_7c386935f5e8), 반영 커밋 `ca0cc16` | 2026-11-29-T001 |
| 5 | 역·터미널·시각표 | Codex gpt-6.2-sol | – | 구현 완료 | c201d1b | 검토 1: With fixes(Sonnet, dispatch ctx_91c1c0697bda), 반영 커밋 `ae42ffc` / 재검토: With fixes(ctx_7c386935f5e8), 반영 커밋 `ca0cc16` | 2026-11-29-T001 |
| 6 | 경로 모양 | Codex gpt-6.2-sol | – | 구현 완료 | 0f52c6c | 검토 1: With fixes(Sonnet, dispatch ctx_91c1c0697bda), 반영 커밋 `ae42ffc` / 재검토: With fixes(ctx_7c386935f5e8), 반영 커밋 `ca0cc16` | 2026-11-29-T001 |
| 7 | 스키마·적재기 | Codex gpt-6.2-sol | – | 구현 완료 | 2f15fe0 | 검토 2: With fixes, 반영 커밋 `d53b2ba` | 2026-11-29-T004, T006 |
| 8 | 가상 재고·좌석·매일 작업 | Codex gpt-6.2-sol | – | 구현 완료 | `feat(t04): 가상 재고·좌석 생성과 매일 작업` | 검토 2: With fixes, 반영 커밋 `d53b2ba` | 2026-11-29-T004, T006 |
| 9 | 관광 조회 계약·백엔드 | Codex gpt-6.2-sol | – | 구현 완료 | `c638149` | 검토 3: With fixes(ctx_45f5bb1ece8a), 반영 커밋 `55eb335` | 2026-11-29-T006, T007 |
| 10 | 표본 데이터셋·실행 안내 | Codex gpt-6.2-sol | – | 구현 완료 | `docs(t04): 표본 데이터셋과 수집·적재 실행 안내` | 검토 3: With fixes(ctx_45f5bb1ece8a), 반영 커밋 `55eb335` | 2026-11-29-T006, T007 |

### 구현 메모

(Task가 끝날 때마다 T01 형식으로 추가한다.)

#### Task 1 · 2026-11-29 · Codex

- 한 일: Python 3.12 수집기, CLI, 키 가림, gzip 캐시, 서울 날짜 기준 사용량 장부와 커서를 구현했다. TAGO 철도·버스는 장부의 TAGO 한도를 공유한다.
- 계획과 달라진 점과 이유: 요청은 정수 건수이므로 한도 10에서는 9건까지 허용하고 10번째 요청 전에 멈춘다. 재시도도 할당량을 쓰므로 매 시도 직전 장부에 원자적으로 예약한다. TAGO에는 공식 명세에 있는 공통 파라미터만 보내고 MobileOS/MobileApp은 TourAPI 계열에서 사용한다. PATH에 없던 uv는 임시 디렉터리에 설치했다.
- 테스트 결과: 첫 `uv run pytest -q` → 구현 모듈이 없어 수집 오류 2건. 구현 후 `uv run pytest` → `7 passed`. `uv run ruff check` → `All checks passed!`. `uv run tourist-collector --help` → 하위 명령 7개.
- 확인 결과와 남은 항목: 성공 코드 `0000`·`00`·`0`을 실제 응답으로 확인했다. 이번 키에서 승인 오류가 발생하지 않아 실제 인증 실패 본문은 확인하지 않았다.
- 다음 Task에 넘길 것: `PublicApi.get`의 캐시·사용량 예약과 `QuotaLedger`의 명령별 커서.

#### Task 2 · 2026-11-29 · Codex

- 한 일: TourAPI 지역·시군구, 관광지·축제 페이지, 상세 개요를 수집하는 명령과 정제 명령을 추가했다. 표본 이름·ID·주소·이미지 URL은 형식 시험용이며 실제 API 호출 없이 작성했다. 제주 코드 39·50, 제주 위도대, 국내 좌표 범위 밖, 중복 ID를 걸러 건수를 출력한다.
- 계획과 달라진 점과 이유: 국문 활용매뉴얼 v4.4의 응답 예제는 법정동·신분류를 사용한다. 기본 명령은 `ldongCode2`를 쓰며, 계획에 명시된 구분류는 `--legacy-codes`로 수집할 수 있다. 정제는 기존 값이 있으면 보존하고 비어 있으면 법정동·신분류 값을 쓴다. [국문 관광정보 서비스 명세 및 매뉴얼](https://www.data.go.kr/data/15101578/openapi.do)
- 테스트 결과: 최초 `uv run pytest -q` → 정제 모듈 미구현으로 수집 오류 1건. 두 코드 방식 구현 후 `uv run pytest` → `12 passed`. `uv run ruff check` → `All checks passed!`.
- 확인 결과와 남은 항목: 부산 두 구에서 실제 필드와 빈 문자열 형태를 확인했다. 구분류 조회는 여전히 응답했으나 법정동 조회 결과보다 적었다. 구분류 지원 종료 시점은 미확인이다.
- 다음 Task에 넘길 것: `attractions.jsonl`의 정제 좌표, 출처 ID, 지역 코드와 명령별 원본 디렉터리.

| 작업 | 요청·응답에서 쓰는 필드 |
|---|---|
| `areaCode2`, `ldongCode2` | 지역 또는 시군구 조회 결과 `code`, `name`. 시군구는 각각 `areaCode`, `lDongRegnCd`로 제한한다. |
| `areaBasedList2` | `contentTypeId` (12·14·28). 응답 `contentid`, `contenttypeid`, `title`, `addr1/2`, `mapx/y`, `firstimage`와 지역·분류 코드. |
| `searchFestival2` | 필수 `eventStartDate`. 응답 공통 목록 필드와 `eventstartdate`, `eventenddate` (YYYYMMDD). |
| `detailCommon2` | 요청 `contentId`, 응답 `contentid`, `overview`. |

#### Task 3 · 2026-11-29 · Codex

- 한 일: `collect bigdata`와 `collect bigdata-visitors`로 예측과 지역 방문자 수를 각 원본에 보관하고 같은 빅데이터 한도를 적용한다. `normalize crowd`로 정제 관광지의 ID에 예측을 연결했다. 공백·괄호를 뺀 이름과 시군구가 일치할 때 우선 연결하고, 검증된 별도 좌표가 전달되면 500m 이내 최근접을 찾는다.
- 계획과 달라진 점과 이유: 집중률은 법정동 2자리 시도 및 5자리 시군구를 쓴다. 법정동 정제 값은 코드를 비교하고 구분류 정제 값은 주소의 시도·시군구를 비교한다. 대상을 명시하려면 `--district`를 반복한다. 좌표는 집중률 API의 공식 응답 필드가 아니므로 별도 보강 입력으로만 받는다.
- 테스트 결과: 최초 `uv run pytest -q` → 정제 모듈 미구현으로 수집 오류 1건. 구현 후 `uv run pytest` → `17 passed`. `uv run ruff check` → `All checks passed!`. 표본 5곳 × 30일 연결, 잘못된 시군구와 500m 밖 사례를 미연결로 확인했다.
- 확인 결과와 남은 항목: 해운대구와 사하구의 예측 대상 수와 이름 일치율을 확인했다. 다른 지역과 예측 좌표를 보강할 원천, 지역별 방문자 수의 최신 데이터 제공 시점은 미확인이다.
- 다음 Task에 넘길 것: `crowd_forecast.jsonl`의 `source_id`, `date`, `rate`, 미연결 원본 `crowd_unmatched.jsonl`.

| API | 요청과 항목 |
|---|---|
| [관광지 집중률 예측](https://www.data.go.kr/data/15128555/openapi.do) `TatsCnctrRateService/tatsCnctrRatedList` | `areaCd`, `signguCd`, 선택 `tAtsNm`. 응답 `baseYmd`, `areaCd/Nm`, `signguCd/Nm`, `tAtsNm`, `cnctrRate`. 참고 매뉴얼 v4.1의 코드표에서 부산 26, 해운대구 26350, 사하구 26380을 확인했다. |
| [지역별 방문자수](https://www.data.go.kr/data/15101972/openapi.do) `DataLabService/metcoRegnVisitrDDList`, `locgoRegnVisitrDDList` | `startYmd/endYmd`. 응답 `baseYmd`, `areaCode/areaNm` 또는 `signguCode/signguNm`, `daywkDivCd/Nm`, `touDivCd/Nm`, `touNum`. 첨부 활용매뉴얼에서 `_type=json`을 확인했다. |

#### Task 4 · 2026-11-29 · Codex

- 한 일: `collect tourapi-lodgings`로 TourAPI 콘텐츠 유형 32를 수집하고 `collect license`로 내려받은 CSV를 보관한다. `normalize lodgings`는 영업 중인 인허가만 EPSG:5174에서 변환한 뒤 이름 및 100m 거리 조건으로 합친다. TourAPI의 기존 필드와 ID를 보존한다.
- 계획과 달라진 점과 이유: 공공데이터포털이 안내한 LOCALDATA 파일 서비스 상세 URL은 이 환경에서 HTTP 403을 반환했다. 공식 다운로드 후 압축을 푼 CSV를 입력으로 받으며 서울 열린데이터광장에 공개된 숙박업·관광숙박업 컬럼으로 표본을 만들었다. 개방자치단체코드는 TourAPI 지역코드와 체계가 달라 인허가 단독 행의 지역·시군구는 비워 둔다.
- 테스트 결과: 최초 `uv run pytest -q` → 정제 모듈 미구현으로 수집 오류 1건. EPSG 5191과 기준점 투영을 교차 확인한 뒤 `uv run pytest` → `22 passed`. `uv run ruff check` → `All checks passed!`. 서울교통공사 시청역·을지로3가역 공개 WGS84 좌표를 EPSG 5191 Molodensky–Badekas 식과 Proj4js 투영으로 독립 계산한 고정 입력의 오차는 각각 0.005512m, 0.005442m였다. [공개 역 좌표](https://www.data.go.kr/data/15099316/fileData.do), [EPSG 변환 5191](https://epsg.io/5174-5191)
- 확인 결과와 남은 항목: 숙박업 조회서비스의 UTF-8 JSON 필드와 두 구의 기관코드·법정동 매핑을 확인했다. 별도 전국 CSV와 관광숙박업 다운로드의 헤더·인코딩, 다른 지역 매핑, 실제 인허가 좌표의 위치 정확도는 미확인이다.
- 다음 Task에 넘길 것: `lodgings.jsonl`의 출처 ID, 분류, 주소, 좌표와 지역코드. 지원 유형은 호텔·모텔·펜션·게스트하우스·기타다.

| 원천 | 명세와 분류 |
|---|---|
| [TourAPI](https://www.data.go.kr/data/15101578/openapi.do) | `areaBasedList2`의 `contentTypeId=32`로 수집하며 `searchStay2` 원본도 정제할 수 있다. `lclsSystm3`의 `AC010100/AC030100/AC040100/AC060100/AC060200`을 호텔/펜션/모텔/게스트하우스/게스트하우스로 분류하고 나머지는 이름으로 판정한다. |
| [숙박업](https://www.data.go.kr/data/15155657/standard.do), [관광숙박업](https://www.data.go.kr/data/15155090/openapi.do) | EPSG:5174. [숙박업 CSV 표본 컬럼](https://data.seoul.go.kr/dataList/OA-17445/S/1/datasetView.do), [관광숙박업 CSV 표본 컬럼](https://data.seoul.go.kr/dataList/OA-16043/S/1/datasetView.do). 관리번호, 사업장명, 영업·상세상태, 주소, 좌표정보(X/Y), 위생업태명·관광숙박업상세명·문화체육업종명을 읽는다. 호텔, 모텔·여관, 펜션, 게스트하우스·호스텔을 업태와 이름의 키워드로 분류한다. |

#### Task 5 · 2026-11-29 · Codex

- 한 일: `collect tago-rail`, `collect tago-bus`로 양방향 노선의 날짜별 원본을 수집한다. `normalize transport`로 역·터미널, 요일 시각표, 관광지당 최대 철도역 2곳·터미널 1곳(각 30km 이내)을 출력한다.
- 계획과 달라진 점과 이유: TAGO 시각표는 요일이 아닌 날짜별 응답이므로 시작일을 고정해 7일치를 합치고 ISO 요일(월=1, 일=7)을 기록한다. 날짜까지 포함한 동일 명령으로 이어받는다. 응답에 출발·도착 ID가 없으므로 키를 제외한 요청 파라미터를 원본 옆 `.request.json`에 기록한다. 버스의 `number`는 운영 차량 번호가 아니라 명세에 있는 노선 ID다.
- 테스트 결과: 최초 `uv run pytest -q` → 모듈 미구현으로 수집 오류 1건. 구현 후 `uv run pytest` → `26 passed`. `uv run ruff check` → `All checks passed!`. 표본에서 요청 32건을 날짜를 넘겨 중복 없이 처리했다.
- 확인 결과와 남은 항목: 서울↔부산 양방향과 열차 등급을 실제 응답으로 확인했다. 그 외 노선, 동명 터미널 ID별 연결, 공휴일 운행 패턴과 전국 좌표 커버리지는 미확인이다.
- 다음 Task에 넘길 것: 양방향 `config/routes.yaml`, `stations.jsonl`의 출처 역 ID, 좌표와 노선 이름 해석 함수, `timetables.jsonl`, `attraction_stations.jsonl`.

| 원천 | 명세 및 좌표 보강 |
|---|---|
| [TAGO 열차정보](https://www.data.go.kr/data/15098552/openapi.do) | `TrainInfo/GetCtyCodeList` → `citycode/cityname`. `GetCtyAcctoTrainSttnList(cityCode)` → `nodeid/nodename`. `GetStrtpntAlocFndTrainInfo(depPlaceId, arrPlaceId, depPlandTime)` → 열차 번호·등급·시각·일반 운임. 좌표는 [국가철도공단 철도역 정보](https://www.data.go.kr/data/15067652/fileData.do)의 역이름·위도좌표·경도좌표를 도시/이름으로 확인 후 TAGO ID에 연결한다. |
| [TAGO 고속버스정보](https://www.data.go.kr/data/15098522/openapi.do) | `ExpBusInfo/GetExpBusTrminlList` → `terminalId/terminalNm`. `GetStrtpntAlocFndExpbusInfo(depTerminalId, arrTerminalId, depPlandTime)` → `routeId`, `gradeNm`, `depPlandTime/arrPlandTime`(가이드 예시 12자리), `charge`. 도시코드 목록은 터미널과 직접 연결되지 않는다. [환승센터 표준데이터](https://www.data.go.kr/data/15034541/standard.do) 또는 지자체 시설 데이터에서 터미널 명칭과 좌표를 확인해 TAGO ID에 매핑한다. |
| 좌표 파일 | `kind,source_id,lat,lng,city_code` CSV는 내부 보강 형식이다. `--coordinates`로 받은 좌표가 없거나 부적합하면 정제 역·터미널과 그 시각표를 제외하고 건수를 보고한다. |

#### Task 6 · 2026-11-29 · Codex

- 한 일: Geofabrik 대한민국 추출본을 스트리밍으로 내려받고, pyosmium과 NetworkX로 영업 철도 선로 그래프를 계산한다. 최근접 선로 노드를 잇는 최단 경로를 30m 허용 오차로 단순화한다. OSRM 초당 1회 제한, 오류 시 직선 대체, 길이가 직선의 3배를 넘는 경로 표시와 집계를 추가했다.
- 계획과 달라진 점과 이유: 전국 파일 다운로드는 `shapes download-osm`에서 별도로 실행한다. `shapes build --osm-file <파일> --offline`이면 철도는 로컬 OSM을 쓰고 버스는 직선으로 만든다. 철도 그래프가 끊겼거나 두 역이 같은 노드에 붙을 때도 `approximate=true` 직선으로 표시한다. 좌표를 확인하지 못한 역은 이름을 보고하고 해당 노선 출력을 건너뛴다. 통합 검증에서 TourAPI 신분류에 도심 테마가 빠진 것을 찾아 공식 분류표의 `VE03/VE04/VE07`을 도심으로 추가했다.
- 테스트 결과: 최초 `uv run pytest -q` → 경로 모듈 미구현으로 수집 오류 1건. 구현 후 `uv run pytest` → `31 passed`. `uv run ruff check` → `All checks passed!`. 키 없는 CLI 통합 실행에서 관광지 11개, 축제 2개, 예측 150행, 숙소 5개, 역·터미널 8개, 연결 33개, 시각표 2개, 경로 4개를 만들었다. 버스 경로 2개는 오프라인 직선이었다.
- 확인 필요: 전국 OSM 그래프의 연결률, 실제 판매 일정과 주요 노선의 좌표 보강 범위, OSRM 도로 경로와 실제 고속버스 운행 경로의 차이. 이번 시험은 작은 OSM 파일과 모의 응답으로 실행했다.
- 다음 Task에 넘길 것: `data/normalized/`의 JSONL과 `route_shapes.geojson`. Task 7 적재는 `(source, source_id)`를 보존하고 연결·경로의 역 ID를 `kind`와 함께 찾는다. `operating_days`는 ISO 요일 정수 목록이다.
- 시연 서버 정책: 합리적인 비상업적 소량 이용에 한하며 초당 1회 이하로 요청한다. 서버 가용성과 데이터 갱신은 보장되지 않는다. [OSRM 시연 서버 정책](https://github.com/Project-OSRM/osrm-backend/wiki/Demo-server), [FOSSGIS 운영 안내](https://routing.openstreetmap.de/about.html), [Geofabrik 대한민국 추출본](https://download.geofabrik.de/asia/south-korea.html)

#### Task 1~6 보완 · 2026-11-29 · 실제 API 소량 확인

| 항목 | 실제 응답 | 코드·표본 반영 |
|---|---|---|
| TourAPI 국문 관광정보 서비스 | 부산 법정동 `26/350` 해운대구, `26/380` 사하구. 관광지·문화시설·레포츠·축제·숙박 유형은 `12/14/28/15/32`였다. 법정동으로 해운대 관광지 41건, 구분류 `6/16`으로 2건이 반환됐다. 둘 다 성공 코드 `0000`이었고, 구분류 값이 채워진 행과 빈 문자열인 행이 섞였다. `detailCommon2` 개요와 이미지의 빈 문자열을 확인했다. | 두 법정동 코드가 있으면 정제에 우선 사용하고 구분류만 있는 원본도 처리한다. 실제 목록·축제·상세·숙박을 표본에 추가했다. [TourAPI 명세](https://www.data.go.kr/data/15101578/openapi.do) |
| 관광지 집중률 방문자 추이 예측 | `TatsCnctrRateService/tatsCnctrRatedList`에 `areaCd=26`, 시군구 `26350/26380`을 보냈다. 날짜 `baseYmd`, 이름 `tAtsNm`, 집중률 `cnctrRate`가 있었고 좌표는 없었다. 2026-11-28~12-27 예측은 해운대 19곳·570행, 사하 15곳·450행이었다. 두 구 TourAPI 전체 표본(유형 `12/14/28`)과 비교해 정규화 이름·시군구로 해운대 14/19, 사하 11/15를 연결했다. | 같은 장소로 확인한 해운대 표기 2건을 시군구 26350에만 연결했다. 반영 후 해운대 16/19, 사하 11/15로 총 27/34곳·810행을 연결했다. [예측 API](https://www.data.go.kr/data/15128555/openapi.do), [부산관광공사 아쿠아리움](https://www.visitbusan.net/archive/dataSearch/view.nm?dataSid=METADATA015841), [부산관광공사 스파랜드](https://visitbusan.net/archive/dataSearch/view.nm?dataSid=METADATA015555) |
| 지역별 방문자수 | `DataLabService`의 광역·기초 조회에서 `startYmd/endYmd`로 2026-08-01을 요청해 각각 총 50행·807행을 확인했다. 광역은 `areaCode/areaNm`, 기초는 `signguCode/signguNm`를 쓰며 둘 다 `touNum`을 제공했다. 2026-11-15는 두 조회 모두 HTTP 200에 0행이었다. | 두 응답 형태와 빈 날짜를 각각 표본으로 보관했다. [방문자수 API](https://www.data.go.kr/data/15101972/openapi.do) |
| 행정안전부 문화 숙박업 조회서비스 | 15155124는 `/1741000/lodgings/info` REST API다. `returnType=json`, HTTP 200, UTF-8 JSON, `resultCode="0"`, `resultMsg="정상"`을 확인했다. 관리번호 `MNG_NO`, EPSG:5174 좌표 `CRD_INFO_X/Y`, 영업상태 `SALS_STTS_CD`는 `01` 영업·`03` 폐업이었다. 기관코드 `3330000/3340000`은 해운대구·사하구다. | `collect license-api --district 3330000`을 추가했다. API 응답은 정제에 쓰는 필드만 캐시에 기록하고 CSV 입력도 지원한다. 두 구만 법정동으로 매핑한다. [인허가 API](https://www.data.go.kr/data/15155124/openapi.do), [기관코드 자료](https://www.hira.or.kr/ebooksc/2026/03/BZ202603163084309.pdf) |
| TAGO 열차·고속버스 | 철도 서울 `NAT010000`, 부산 `NAT014445`, 신해운대 `NAT750189`를 확인했다. 열차 등급 코드 예시는 `00` KTX, `0A` KTX-산천, `17` SRT, `19` KTX-청룡이다. 철도는 14자리 문자열 시각과 앞 0을 보존해야 하는 열차 번호를, 버스는 12자리 숫자 시각과 `NAEK010700` 같은 노선 ID를 제공했다. 11월 30일(월)·12월 1일(화) 서울↔부산 양방향에서 요일 필드는 없었다. 역·터미널 목록 모두 좌표를 제공하지 않았다. | 철도가 요청한 페이지 크기보다 많은 전체 행을 반환하면 추가 요청을 멈추고, 버스의 일반 페이지네이션은 유지한다. 센트럴시티·동서울의 동명 ID는 `NAEK020/NAEK030`을 기본으로 지정했다. 좌표는 철도공단 철도역 정보와 환승센터·지자체 시설 데이터로 보강한다. [열차정보](https://www.data.go.kr/data/15098552/openapi.do), [고속버스정보](https://www.data.go.kr/data/15098522/openapi.do), [철도역 위치](https://www.data.go.kr/data/15067652/fileData.do), [환승센터 위치](https://www.data.go.kr/data/15034541/standard.do) |

- 호출 장부(서울 기준 2026-11-29): TourAPI 18회, 빅데이터 11회(집중률 5회·방문자수 6회), TAGO 17회(철도 10회·고속버스 7회), 인허가 5회(재시도 1회 포함), 합계 51회. 조율 세션의 사전 TourAPI 1회까지 합하면 52회다.
- 인증 및 표본: 확인 대상에서 승인 오류가 발생하지 않았다. 실제 JSON은 `collector/tests/fixtures/<source>/real/`에 필요한 행과 필드만 보관했다. 페이지의 원래 메타데이터는 보존했다. 인허가 행은 객실 단위 항목과 전화번호를 제외한 숙박시설로 제한했다.
- 검증: 실제 표본 회귀 시험에서 변경 전 6개 실패를 확인했다. 변경 후 키를 빈 값으로 덮어쓴 `uv run pytest -q`에서 39개 통과, `uv run ruff check`에서 `All checks passed!`. 표본, 임시 원본, 장부에 키 원문과 URL 인코딩 형태가 없는지 검사했다.
- 남은 항목: 구분류 지원 종료 시점, 방문자수 공개 지연, 관광지 좌표 보강과 전국 일치율, 별도 인허가 CSV 및 나머지 행정코드 대조, 서울·부산 외 TAGO 운행 범위·좌표, 전국 OSM 연결률·OSRM 경로는 추가 확인이 필요하다.

#### Task 1~6 검토 1 반영 · 2026-11-29

Sonnet 검토 1은 With fixes였고 Important 1건과 Minor 7건을 확인했다. 수정 커밋은 `ae42ffc`이다.

| 지적 | 확인 및 반영 결과 |
|---|---|
| Important 1 · 이어받기 입력 | 작업 목록과 빅데이터 관광지 파일 스냅샷의 SHA-256을 체크포인트에 저장한다. 구역, 파일 또는 행사 시작일이 바뀌면 경고하고 새 목록을 만든다. 해시가 없는 이전 체크포인트도 같은 방식으로 처리한다. 변경된 입력의 수집이 끝날 때까지 기존 원본을 재사용한다. |
| Minor 1·2 · 서버 한도와 종료 코드 | HTTP 429 및 API 코드 22에서 실패한 페이지를 장부에 남기고 종료 코드 75로 멈춘다. `tourist-collector collect --help`에 완료 0, 수집 오류 1, 한도 75를 표시한다. |
| Minor 3 · 좌표 기준점 | 해운대역과 부산기상관측소의 공개 WGS84 좌표를 EPSG 5191과 Proj4js로 독립 투영해 고정 입력으로 추가했다. 계산 오차는 각각 0.0047m, 0.0048m로 두 지점 모두 10m 이내였다. [해운대역 좌표](https://www.data.go.kr/data/15041166/fileData.do), [부산기상관측소 좌표](https://data.kma.go.kr/resources/contents/main/201704_member_join_process.pdf) |
| Minor 4 · 인허가 CSV | CSV를 가져올 때 API와 같은 용도의 허용 열만 UTF-8로 보관한다. CSV의 기존 주소·좌표 열 이름과 숙박업 분류 열을 허용하며 대표자명·전화번호는 제외한다. |
| Minor 5 · OSRM | 기존에도 실행을 다시 하면 임시 실패를 재시도했다. 이번에 방향·좌표·OSRM 주소로 구분한 성공 응답 원본을 `data/raw/osrm/`에 저장했다. 직선 대체 결과는 다음 실행에서 다시 시도한다. |
| Minor 6 · Git 무시 범위 | 기존 줄 뒤에 예외와 정확한 경로를 추가했다. `git check-ignore`로 `collector/data/`만 무시되고 구체적인 `frontend/src/data/`와 루트 `data/` 경로는 추적할 수 있음을 확인했다. |
| Minor 7 · 체크포인트 저장 비용 | 목록 전체 저장은 유지했다. |

- 검증 — 수정 전 회귀 시험 7건이 실패했다. 최종 `uv run pytest -q`에서 47개 통과, `uv run ruff check`에서 `All checks passed!`. 수집과 OSRM은 모의 응답으로 검증했다.

#### Task 1~6 재검토 반영 · 2026-11-29

| 지적 | 검증과 반영 |
| --- | --- |
| Important · 다일 수집 | 여러 날에 걸쳐 모의 응답을 수집하니 날짜 변경마다 이어받기가 끊기고 축제 요청이 늘어났다. 축제 시작일을 입력 해시에서 제외하고 실행 첫날 값을 대기 작업에 보관한다. 지역 코드 목록의 다음 페이지에서 발견한 지역도 같은 시작일을 쓴다. 완료 후 새 수집은 새 실행 날짜부터 조회한다. |
| Minor 1 · 새 입력과 캐시 | 입력 변경 후 캐시를 재사용하는 동안 `--refresh`가 무시된다고 경고한다. 같은 작업을 다시 이어받을 때도 `--refresh`를 지정하면 경고한다. |
| Minor 2 · OSRM 손상 캐시 | gzip 본문에서 `zlib.error`가 나면 경로를 재요청하고 성공 응답으로 캐시를 교체한다. |
| Minor 3 · 직접 요청의 한도 | 이어받기 정보 없이 직접 호출하면 로컬 95% 한도와 HTTP 429 모두에서 중단하고 빈 체크포인트를 만들지 않는다. HTTP 429 요청은 장부에 집계한다. |
| Minor 4 · 좌표 기준점 | 선택 항목으로 기존 시험을 유지했다. 부산 기준점 시험은 서비스와 같은 좌표계 가정을 사용하므로 그 가정을 별도로 검증하는 자료는 아니다. |

- 적용 전 저장된 관광지·축제 체크포인트는 날짜를 포함한 이전 해시 형식이므로 업그레이드 뒤 처음 실행할 때 입력 변경 경로를 거쳐 캐시에서 다시 진행한다.
- 검증 — 수정 전 대상 시험 7건이 실패했다. 최종 `uv run pytest -q`에서 `65 passed in 6.95s`, `uv run ruff check`에서 `All checks passed!`를 확인했다. 외부 API는 모의 응답으로 검증했다.

#### Task 7 · 2026-11-29 · Codex

- 한 일 — member V4, lodging V2, transport V2와 스키마별 적재 명령을 구현했다. 적재기는 정제 JSONL과 경로 GeoJSON을 읽고 서비스별 계정으로 트랜잭션을 실행한다. 관광지·축제·숙소·역은 출처 ID로 기존 일련번호를 유지한다.
- 스키마 — 관광지·테마·축제·혼잡도·역 연결·지역 코드, 숙소·객실 유형·요금·재고, 역·시각표·운행편·좌석 배치·호차·좌석 재고·경로를 각각 소유한다. 위도·경도에 B-tree 인덱스를 따로 둬 범위 질의에서 한 축 인덱스나 BitmapAnd를 선택할 수 있게 했다. 교통 연결은 kind와 역 출처 ID를 보관한다. 좌석 인덱스는 `status='available'`의 `(trip_id, class)`만 포함해 등급별 잔여석 계산을 지원한다.
- 계획과 달라진 점과 이유 — 숙소 상세를 위해 시간, 부대시설, 주차, 소개, 객실 정보, 사진 목록을 nullable 컬럼으로 추가했다. 실제 숙박 목록 응답에는 대표사진 URL만 있으며 숙소 상세 응답 표본이 없어 해당 값을 추측하지 않았다. 적재는 스키마별로 커밋한다. 중간 실패 후 같은 파일로 다시 실행할 수 있다. 시각표 키는 방향·운행 종류·번호·출도착 시각·운임을 사용하고 운행 요일을 갱신한다.
- 시험 결과 — 구현 전 Python은 적재 모듈이 없어 수집 단계에서 실패했고 Java Flyway 검증은 마이그레이션 이력을 찾지 못했다. 수정 후 Compose PostgreSQL 적재·멱등·교차 스키마 쓰기 차단·실패 롤백 시험을 포함해 `uv run pytest -q`에서 `53 passed`, `uv run ruff check`에서 `All checks passed!`, Java 21의 `./gradlew test`에서 `BUILD SUCCESSFUL`을 확인했다.
- 다음 Task에 넘길 것 — `DbSettings`의 서버 계정과 `room_type/room_rate/room_inventory`, `trip/seat_layout/car/seat_inventory`. 숙소 리뷰와 예약 홀드는 차기 범위에서 기존 ID에 연결한다.

#### Task 8 · 2026-11-29 · Codex

- 한 일 — `generate`는 서울 날짜 기준으로 오늘부터 60일의 객실 요금·재고와 운행편·좌석을 만든다. `daily roll`은 같은 기간의 빈 날짜를 채우고 지난 가용 재고와 미사용 운행편을 지운다. 판매·홀드 객실과 해당 요금, 보호된 좌석과 그 운행편은 보존하고 건수를 출력한다.
- 요금과 좌석 — 가상 기본가 표는 호텔 13만/10만/9만원, 모텔 6만5천/5만5천/4만5천원, 펜션 11만/9만5천/8만5천원, 게스트하우스 4만5천/3만5천/3만원이다(수도권/광역권/기타). 출처 ID·객실 유형의 SHA-256으로 기본가를 ±15% 흔들고, 날짜를 함께 사용해 5~30실의 재고를 정한다. 금·토 20%, 공휴일 전날과 당일 40% 중 큰 할증을 적용하고 천 원 단위로 반올림한다. KTX 대표 배치는 8호차로 일반실 2-2, 특실 2-1이다. 좌석은 `standard/first`로 보관하며 잔여석은 가용 상태의 부분 인덱스 `(trip_id, class)`로 집계할 수 있다.
- 계획과 달라진 점과 이유 — SRT는 KTX 대표 배치를, TAGO 프리미엄은 가상 우등 28석 배치를 공유한다. 해운대 주소 호텔은 오션뷰, 그 외는 시티뷰 대표 객실을 사용한다. 공휴일 설정은 2026~2027년을 담았다. [2026 월력요항](https://www.kasi.re.kr/kor/publication/post/newsMaterial/32031), [2027 월력요항](https://www.kasa.go.kr/bbs/BBSMSTR_000000000018/view.do?nttId=B000000003234Li6nD2)
- 매일 작업 — `daily festival`은 지난 365일의 시작일을 기준으로 행사 목록을 조회하고 현재 기간에 해당하는 행사만 상세 조회·갱신한다. `daily crowd`는 날짜별 캐시와 공용 사용량 장부를 쓰고 수집이 끝나면 대상 관광지의 30일 예측을 트랜잭션에서 교체한다. 실제 재수집 대상은 법정동 코드가 있는 지역이다. `--from-normalized`로 별도 API 호출 없이 정제 표본을 읽는다. 실제 공급자 응답과 365일보다 오래 진행 중인 행사 범위는 운영 확인이 필요하다.
- 시험 결과 — 구현 전 Python 시험은 생성 모듈이 없어 실패했다. 최종 `uv run pytest -q`에서 Compose PostgreSQL, 60일 굴리기, 판매·홀드 보존, 모의 429와 재실행을 포함해 `61 passed`였다. `uv run ruff check`는 `All checks passed!`였다. `./gradlew test --rerun-tasks`는 `BUILD SUCCESSFUL`이었으며 JUnit 시험 89개에는 모듈 경계 시험 4개와 스키마 시험 5개가 포함됐다. PostgreSQL 외부 데이터 API는 호출하지 않았다.
- Task 9에 넘길 것 — 관광지 기본 ID·지역·테마와 위치 인덱스, `crowd_forecast`, `attraction_station`을 조회한다. 교통과 숙소는 차기 예약 구현에서 생성된 재고의 상태를 사용한다.

#### Task 7~8 검토 2 반영 · 2026-11-29

- 기본 숙소 재적재는 파일에 있는 열만 갱신한다. `collect lodging-details`는 정제 숙소의 TourAPI ID를 정렬해 소개·반복정보·이미지·공통 상세를 수집한다. `normalize lodging-details`가 만든 파일은 `load lodging`이 기본 행의 상세 열만 갱신하는 데 쓴다.
- 해운대 숙소 2곳 실제 호출 장부(2026-11-29) — TourAPI 10회. 소개 2건, 객실 반복정보 2건, 공통 상세 2건, 이미지 4건. 처음 이미지 쿼리의 `subImageYN` 조합은 코드 없는 응답을 받았고 `imageYN=Y`로 두 곳의 응답을 확인했다. 승인 오류는 없었다. 반복정보 최초 페이지는 한 숙소에서 19건 중 10건이었고, 다음 페이지와 한도 재개는 모의 HTTP로 검증했다.
- 소스 목록의 값 보존과 키 마스킹을 시험했다. 소개의 시간·주차·객실 수, 반복정보의 객실명·정원, 공통 상세의 개요·대표사진, 이미지의 원본 URL을 사용한다. 인허가 단독 숙소는 TourAPI 상세 조회 대상에서 제외한다.
- 최초 생성과 굴리기는 서비스별 연결에서 7일 단위로 커밋한다. 커밋 뒤 구간과 건수를 출력하고, 세션 잠금은 해당 서비스의 모든 배치가 끝날 때 해제한다. 시각표에 방향·출발 시각 인덱스를 추가했고 객실 홀드·판매 합계가 총량을 넘는 두 경우를 실제 DB에서 거부했다.
- 달력 — 검토자가 제기한 노동절과 제헌절은 2026년부터 공휴일이다. 2027-05-03, 2027-07-19 대체공휴일도 월력요항과 일치해 유지했다. 생성 범위가 설정 연도를 벗어나면 경고한다. [노동절](https://www.korea.kr/news/policyNewsView.do?newsId=148962192), [제헌절](https://www.korea.kr/news/policyNewsView.do?newsId=148959009), [2027년 월력요항](https://www.kasa.go.kr/prog/bbsArticle/BBSMSTR_000000000018/view.do?nttId=B000000003234Li6nD2)
- 기록으로 남긴 사항 — 매일 작업은 다음 날 새 스냅숏에서 다시 조회한다(Minor 6). 추자도는 위도만으로 배제할 수 없어 제주 지역 코드·주소 확인이 필요하다(Minor 7). 좌석 배치와 원천 삭제의 운영 제한은 실행 안내에 적는다.
- 다음 계획에 넘길 것 — T05·T06은 ADR 0016에 따라 예약을 시작할 때 좌석·객실을 홀드한다. 예약 주체·만료 및 동시 홀드 쿼리는 해당 단계에서 구현한다.
- 시험 결과 — 상세 재적재 보존과 두 상세 CLI의 실패를 먼저 확인했다. 수정 후 `uv run pytest -q`의 `70 passed`, `uv run ruff check`의 `All checks passed!`를 확인했다.

#### Task 9 · 2026-11-29 · Codex

- 한 일 — [관광 조회 계약](../../contracts/tour.yaml)에 이름 검색, 상세, 지도 범위, 추천을 추가했다. 동일 계약의 타입을 생성하고 MSW 목업과 예약 앱 응답을 각각 검증했다. 인증 없이 조회한다.
- 조회 기준 — 부분 일치는 검색어를 문자 그대로 비교한다. 상세는 2km 안에서 거리순 8곳까지 반환하고, 서울 기준으로 오늘부터 30일의 예측이 없으면 `crowdForecast`를 생략한다. 추천은 예측이 있는 관광지만 대상으로 뜨는 곳은 7일 평균 내림차순, 한적한 곳은 30일 평균 오름차순으로 정렬한다.
- 계획과 달라진 점과 이유 — 가까운 역·터미널의 이름을 적재할 때 복사해 교통 스키마를 직접 조회하지 않는다. 기존 데이터는 재적재 후 이름이 생긴다. T02가 연결할 수 있게 목업은 `tourHandlers`로 내보내고 기존 프런트 진입점은 T02에 맡긴다.
- 시험 결과 — 구현 전 Java 관광 시험 3건이 미등록 경로로 실패했고 프런트는 관광 목업 모듈을 찾지 못했다. 최종 `./gradlew test`에서 `BUILD SUCCESSFUL`, 관광 계약 3개 통과, `npm run typecheck`와 `npm run contracts:lint` 통과, `npm test`에서 `50 passed`, 수집기 `70 passed`와 Ruff 통과를 확인했다.

#### Task 10 · 2026-11-29 · Codex

- 한 일 — 부산 해운대·감천 관광지 26곳, 축제 2건, 집중률 5곳·150건, 숙소 34곳(상세 2곳), 역·터미널 7곳, 서울↔부산 시각표 26건, 서울→부산 경로 2건을 표본으로 넣었다. `sample load`는 API 키 없이 전체 적재와 60일 재고를 생성한다. 표본의 집중률 날짜만 실행 시작일에 맞춰 옮긴다. [표본 출처](../../collector/sample/README.md)
- 계획과 달라진 점과 이유 — 해운대·사하의 공식 CP949 인허가 지역 파일을 받아 영업 중인 숙소를 추가했다. 파일 크기는 234,473B와 50,145B였고, 실제 CSV의 `최종수정시점` 열을 최신 행 조회에 사용하도록 추가했다. 철도·버스 경로 표본 두 건은 전국 그래프나 OSRM 없이 시연할 수 있는 직선 대체로 표시했다. TAGO 시각표는 실제 표본의 월·화만 담았다. 관광 목업의 장소·예측률·역 연결은 표본과 맞췄다.
- 안내 — API 신청·수집·재개·적재·매일 갱신을 정리했다. 실제 장부로 전국 최초 수집을 약 24일(소스별 겹쳐 실행) 또는 28일(순차 실행)로 추산했다. 자료 확보와 DB 적재 시간은 별도다. [실행 안내](../guides/data-collection.md)
- 시험 결과 — `sample load` 추가 전 CLI 시험은 미등록 명령으로 실패했다. 수정 후 `uv run pytest -q`에서 `71 passed`, Ruff에서 `All checks passed!`였다. Java `./gradlew test`는 Testcontainers 표본 계약 및 모듈 경계를 포함해 93개 통과(실패·건너뜀 0), 프런트는 타입 검사·계약 lint 통과와 `50 passed`였다.
- 실제 시연 — 빈 Compose PostgreSQL에 HTTP 없는 예약 앱으로 Flyway를 먼저 실행해 member v5, lodging v2, transport v3을 적용했다. 키 없이 표본을 적재해 객실 날짜·요금 4,620건씩, 운행편 378편, 좌석 111,168석을 생성했다. 예약 앱을 HTTP 모드로 다시 열었고 관광지·축제·숙소·역은 제주·좌표 오류 0건이었다.
- 확인 필요 — 전국 좌표 보강, 숙박 인허가 기관코드 전체 매핑, 전국 철도 OSM 연결률과 실제 버스 경로, TAGO 운영 요일 범위, 전국 실측은 후속 확인 사항이다. T02에서 지도 화면과 `tourHandlers`를 연결하면 사용자 확인 시나리오에 함께 넣는다.

```text
GET /tour/attractions?q=해운대 → 200, total=5, 첫 항목 해운대해수욕장
GET /tour/attractions/1 → 200, 해운대해수욕장, 예측 30건, 주변 7곳, 역·터미널 3곳
GET /tour/attractions/2 → 200, 부산 감천문화마을, crowdForecast 생략
GET /tour/attractions/in-bounds → 200, 지도 핀 8개
GET /tour/recommendations?kind=rising → 200, 5곳, 첫 항목 해운대해수욕장
GET /tour/recommendations?kind=quiet → 200, 5곳, 첫 항목 아미산 전망대
```

#### 검토 3 반영 · 2026-11-29

- 공개 검색의 `q`, `area`, `sigungu`, `theme` 및 추천의 `kind`를 요청 경계에서 검사한다. C0·C1 제어 문자와 길이 초과 입력은 `400 VALIDATION_FAILED`(`application/problem+json`)로 응답한다. 필드별 최대 길이와 패턴을 계약에 명시했다.
- 지도 범위의 관광지를 화면 중심에서 가까운 순서로 반환한다. 같은 거리에서만 ID로 순서를 결정한다. 큰 범위도 계속 조회할 수 있고, 화면을 움직이면 요청 범위의 중심에 맞는 결과가 상한 안에 들어온다. 서버와 목업의 정렬 계약과 시험을 맞췄다.
- 최신 Flyway 적용 버전은 member V5, lodging V2, transport V3으로 검증한다. 관광지 개요는 정제 단계와 기존 DB 행 조회에서 마크업을 걷어내고, 계약에 일반 텍스트와 렌더링 시 이스케이프를 명시했다.
- TAGO는 편도 64쌍 × 7일 = 448회를 시작으로 탐색 고정 비용과 페이지·재시도를 더한다. 탐색 18회와 첫 페이지만 가정하면 466회로 TAGO 약 1일, 전국 약 24일(겹쳐 실행) 또는 27일(순차)이다. 세 소스 모두 운영계정 10,000회/일을 승인받는 예시는 약 3일 또는 5일이다. [실행 안내](../guides/data-collection.md#호출-한도와-소요-일수)
- 기록 항목 — 공휴일과 대체공휴일은 검토 2의 근거와 날짜를 유지한다(Minor 5). 관광지 사진 배열은 T02에서 필요할 때 검토한다(Minor 8). `.gitignore`는 추가만 허용하는 규칙에 따라 현재 형태를 유지한다(Minor 9). 관광 목업 등록은 T02 Task 5가 맡는다.
- 시험 — 수정 전 PostgreSQL에 제어 문자가 전달되는 오류, ID 순 정렬, 태그가 남는 개요를 회귀 시험에서 확인했다. 수정 후 `uv run pytest -q`는 `71 passed in 21.09s`, Ruff는 `All checks passed!`, `./gradlew test`는 `BUILD SUCCESSFUL`(94건, 실패·건너뜀 0), 프런트는 `61 passed`와 타입 검사·계약 lint 통과였다.

### 계획 단위 마감

- 시연 방법: [부산 표본 적재 및 조회](../guides/data-collection.md#키-없이-부산-표본-확인).
- 확인 시나리오: 해운대 이름 제안, 해운대 상세의 예측·주변 경관·역, 감천 상세의 예측 생략, 지도 범위, 추천 두 종류.
- 사용자 승인: 2026-11-29 승인(대화 2026-11-29-T017에서 완료 시 승인하기로 함, 병합 확인 대화 2026-11-29). 검토 1~3 반영 완료, 사용자 직접 확인은 보류. 실제 전국 수집은 실행 안내대로 진행한다.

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
| 1 | 디자인 토큰·공통 부품 | Codex gpt-6.2-sol | Claude Sonnet | 검토 1 반영 | `7053e30` | 검토 1: With fixes(Sonnet, ctx_575be2da110a), 반영 커밋 `c28fc43` | 2026-11-29-T001, 2026-11-29-T003 |
| 2 | 서비스 앱 계약·목업 응답 | Codex gpt-6.2-sol | Claude Sonnet | 검토 1 반영 | `9310a2e` | 검토 1: With fixes(Sonnet, ctx_575be2da110a), 반영 커밋 `c28fc43` | 2026-11-29-T001, 2026-11-29-T003 |
| 3 | 명절·상담·관리 계약·목업 응답 | Codex gpt-6.2-sol | Claude Sonnet | 검토 1 반영 | `a4da1be` | 검토 1: With fixes(Sonnet, ctx_575be2da110a), 반영 커밋 `c28fc43` | 2026-11-29-T001, 2026-11-29-T003 |
| 4 | 서비스 앱 셸 | Codex gpt-6.2-sol | Claude Sonnet | 검토 2 반영 | `b31416e` | 검토 2: Yes (ctx_09248ce2a2d7), 반영 커밋 `b036bb4` | 2026-11-29-T002, 2026-11-29-T004 |
| 5 | 지도 화면(T04 병합 뒤) | Codex gpt-6.2-sol | Claude Sonnet | 검토 3 반영 | `c7784e0` | 검토 3: With fixes (ctx_a7ea866df433), 반영 커밋 `b036bb4` | 2026-11-29-T003, 2026-11-29-T004 |
| 6 | 장바구니·내 예약·알림 | Codex gpt-6.2-sol | Claude Sonnet | 검토 2 반영 | `179f2a5` | 검토 2: Yes (ctx_09248ce2a2d7), 반영 커밋 `b036bb4` | 2026-11-29-T002, 2026-11-29-T004 |
| 7 | 상담 위젯 | Codex gpt-6.2-sol | Claude Sonnet | 검토 2 반영 | `2fea3a1` | 검토 2: Yes (ctx_09248ce2a2d7), 반영 커밋 `b036bb4` | 2026-11-29-T002, 2026-11-29-T004 |
| 8 | 관리 앱 | Codex | Claude Sonnet | 검토 4 반영 | `1a7edf4` | 검토 4 With fixes (ctx_1dcce991ce39), 반영 `562f0a0` | 2026-11-29-T008, 2026-11-29-T005 |
| 9 | 명절 앱 | Codex | Claude Sonnet | 검토 4 반영 | `2d79bd9` | 검토 4 With fixes (ctx_1dcce991ce39), 반영 `562f0a0` | 2026-11-29-T008, 2026-11-29-T005 |
| 10 | 마감·캡처·승인 요청 | Codex gpt-6.2-sol | Claude Sonnet | 시연 준비, 사용자 확인 대기 | `docs(t02): 목업 모드 시연 안내와 캡처` | 검토 4 With fixes (ctx_1dcce991ce39), 반영 `562f0a0` | 2026-11-29-T005 |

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

#### Task 5 · 2026-11-29 · Codex

- T04가 들어간 main을 `c8739b0`에서 병합했다. 개발 일지와 진행 기록 양쪽 내용을 보존하고 합쳐진 계약에서 타입을 재생성했다. 타입 검사, 프론트엔드 시험 89개, 빌드, 계약 린트가 통과했다. 검토 1 수정 `c28fc43`에서는 프론트엔드 시험 75개와 예약 Playwright 2개가 통과했다.
- 관광지 선택 후 MapLibre를 불러온다. PC에는 DEM 음영, 모바일에는 평면 지도를 표시한다. 줌 11 미만에서 화면 범위 안 관광지를 T04의 거리순 응답대로 최대 100개 표시한다. 중간 확대에서는 Supercluster 묶음과 역, 가까운 확대에서는 가격과 경관 이름·설명을 표시한다. 한 좌표의 숙소는 선택 팝오버를 공유한다.
- 숙소 목록 필터와 카드·핀 강조, 사진·정보·리뷰·체크인 탭, 교통 조회와 경로 강조를 연결했다. 교통 검색을 닫으면 검색 전 카메라로 돌아간다. 숙소·교통 항목은 실제 장바구니 API를 거쳐 담고 같은 선택을 다시 누르면 뺀다. 움직임 줄이기 설정은 비행·퐁당을 생략한다.
- 목업과의 차이 — 해운대 시점은 승인 목업의 중심·줌·기울기·방향을 기준으로 재현했다. 바탕 지도는 OpenFreeMap과 Mapzen DEM을 쓰므로 해안 수심 띠, 라벨 위치와 음영이 다르다. 관광지 설명·혼잡과 운행 시각은 계약 응답을 쓴다. 해운대·감천 숙소 매핑은 목업 안에서만 보정했다. 관광지 카드에는 계약의 단일 `imageUrl`을 사용한다. 이후 관광지 사진을 넘겨 보는 화면이 필요하면 T04와 사진 목록 필드 추가를 논의한다.
- 검증 결과 — 프론트엔드 시험 92개와 Playwright 서비스 흐름 10개가 통과했다. 타입 검사, 빌드, 계약 린트도 통과했다. Playwright는 줌 범위 요청, 교통 검색 뒤 카메라 복원, 지도에서 두 종류 담기와 중복 제거, 키보드 팝오버, 움직임 줄이기, 실제 리뷰와 새로고침 뒤 유지를 확인했다.
- 지도 전용 JS는 화면 75.04 kB(gzip 27.66 kB), MapLibre 공통 1,088.62 kB(gzip 301.71 kB), Worker 553.25 kB(gzip 162.42 kB). 세 진입점에는 지도 리소스가 선로딩되지 않는다. 큰 MapLibre 청크는 Vite가 빌드 중 경고한다.
- 캡처와 비교 — [A8·A9 화면 비교](../changes/2026-11-29-T003-t02-map.md). 장바구니 대안 시연도 지도에서 담는 절차로 교체했다. 독립 검토와 사용자 직접 확인은 다음 단계다.

#### Task 6 · 2026-11-29 · Codex

- 한 일: 장바구니의 날짜 순서·가격 변동·지난 항목, 예약 시작 결과와 대안 교체, 내 예약 목록·상세·취소, 알림 읽음과 상세 이동을 연결했다. 비교 지도와 예약 위치는 같은 2D MapLibre 부품으로 표시한다.
- 계획과 달라진 점과 이유: 장바구니 경로의 `point`·`routeId`를 원래 항목의 지도 표시에 사용하고, API가 `demoCanFailNext`를 줄 때만 실패 스위치를 표시한다. 초기 시험은 장바구니 준비용 API를 썼다. Task 5 이후에는 지도에서 숙소와 교통편을 담은 뒤 같은 장바구니 흐름을 검증한다. 만료의 [다시 찾기] 링크는 검색어와 항목 ID를 넘기고, Task 5에서 [다시 찾기]로 숙소 상세 또는 교통 경로를 연다. 캡처의 후보와 알림 개수는 목업 데이터 상태에 따라 달라질 수 있다.
- 시험 결과: 구현 전 내 예약 카드를 찾지 못했고 계약 시험에서 원래 항목 좌표가 빠져 실패했다. 구현 후 프론트엔드 시험 68개와 Playwright 두 시나리오, 타입 검사, 빌드, 계약 린트가 통과했다. Vite는 지도를 열 때 내려받는 MapLibre 청크 크기를 경고한다.
- 캡처: [숙소 대안](../assets/captures/2026-11-29/T002/manual/t02-bookings/after/a9-cart-fail-any-lodging.png), [교통 대안](../assets/captures/2026-11-29/T002/manual/t02-bookings/after/a9-cart-fail-any-transport.png), [내 예약](../assets/captures/2026-11-29/T002/manual/t02-bookings/after/a7-reservations-upcoming.png), [예약 상세](../assets/captures/2026-11-29/T002/manual/t02-bookings/after/a7-reservation-detail.png), [취소 확인](../assets/captures/2026-11-29/T002/manual/t02-bookings/after/a7-cancel-modal.png), [알림](../assets/captures/2026-11-29/T002/manual/t02-bookings/after/a7-notifications.png). 같은 폴더에 실패 스위치, 지난 예약과 취소 완료를 남겼다.

#### Task 7 · 2026-11-29 · Codex

- 한 일: 상담 홈과 목록, 진행 중 상담 이어 보기, 대화·근거 조항·반응, 예약 카드에서 여는 취소 모달, 인계 맥락과 상태, 해결 후 만족도를 구현했다.
- 계획과 달라진 점과 이유: 위젯은 상담 REST를 열려 있는 동안 2초마다 조회한다. 서비스 앱 안에서 상담원 답장을 지어내는 목업 버튼 대신 같은 출처의 관리 API에서 배정·답장·해결을 받는다. 시험은 관리 탭에서 API를 호출하고 관리 앱 상담함 UI는 Task 8에서 연결한다. 챗봇 답변 반응은 API에 기록하고 해결 후 만족도는 현재 탭 세션에 둔다.
- 시험 결과: 구현 전 상담 버튼이 없어 Playwright가 실패했다. 프론트엔드 시험 68개, 타입 검사, 빌드, 계약 린트와 Playwright 두 시나리오가 통과했다. #1042의 상담원 왕복과 모바일에서 체험 로그인 후 문의 재개를 확인했다. 계약 시험에서 MSW 응답의 복제본과 원본을 연속으로 읽을 때 간헐 실패가 재현됐다. 시험 헬퍼가 본문을 한 번만 읽고 같은 내용을 상태 진단과 계약 검증에 사용하도록 정리했다.
- 캡처: [상담 홈](../assets/captures/2026-11-29/T002/manual/t02-support/after/a7-chat-home.png), [챗봇 답변](../assets/captures/2026-11-29/T002/manual/t02-support/after/a7-chat-bot-answer.png), [인계](../assets/captures/2026-11-29/T002/manual/t02-support/after/a7-chat-handoff.png), [상담원 답장](../assets/captures/2026-11-29/T002/manual/t02-support/after/a7-chat-agent.png), [해결·만족도](../assets/captures/2026-11-29/T002/manual/t02-support/after/a7-chat-resolved.png).
- 재현: 저장소 루트에서 `node --test --test-concurrency=1 frontend/e2e/service-*.pw.mjs`로 2단계 Playwright 흐름을 실행한다. 캡처를 다시 찍으려면 `TOURIST_E2E_CAPTURES`에 출력 폴더를 지정한다.


#### 검토 2·3 반영 · 2026-11-29 · Codex

- 키보드로 패널에 진입하면 제목이 포커스를 받는다. 목록과 상세는 하나의 패널 안에서 바뀐다. 상세에서 [목록]을 누르면 카드를, Esc나 닫기 버튼으로 패널을 닫으면 연 손잡이·핀·카드를 다시 포커스한다. 지도 확대·축소로 핀이 사라졌을 때는 남아 있는 숙소 목록 또는 교통편 검색 버튼으로 돌아간다. 닫힘 중에는 패널 조작을 막고 움직임 줄이기에서는 전환을 즉시 끝낸다.
- 지도 색은 기본 모래 레이어부터 바꾸고, 공원 채움의 불투명도를 높였다. 승인 목업의 연안 도형은 지도에서만 읽는 정적 파일로 두었다. 가까이 확대하면 관광지 이름 아래 경관 설명을 표시한다. 확대 조작 버튼을 위로 옮기고 전국 경로에서는 선택한 관광지와 두 역의 라벨을 배치한다. 장바구니는 하단 가운데 원형 버튼과 개수 배지를 쓴다.
- 스타일 JSON은 구조 확인 뒤 재사용하고, 타일이나 DEM 요청 오류는 지도에서 한 번 안내한다. 출발지·도착지 검색과 관광 계약에서 받은 가까운 역 이름만 정류장 조회에 쓴다. 표시 후보는 최대 8개다. 게스트의 리뷰 쓰기는 로그인으로 이어진다.
- 체험 계정 전환 시 기록 이전 안내, 결제 확인 중 취소 안내, 장바구니·예약 오류 코드별 문구, 알림 읽음 실패 표시, 숨긴 탭의 상담 조회 일시 정지, 명절 카드의 이벤트 계약 연결, 데모 실패 쿼리 처리를 반영했다.
- 보고서 정정 — 기존 정류장 조회 타이밍은 지도의 줌 수준에 묶여 있었다. 현재 교통 계약에서 검색어는 선택 필드다. 기존 모바일 상담 시험도 기본 움직임 설정을 썼다. 움직임을 명시적으로 켠 새 지도 시험에서 패널 진입·닫기·복귀를 확인했다.
- 시험과 캡처 — 타입 검사, Vitest 96개, 빌드, 계약 린트 경고 0건. Playwright 12개가 통과했고 캡처 7장을 직접 열어 확인했다. 화면 비교는 [검토 반영 화면 비교](../changes/2026-11-29-T004-t02-review.md)에 남겼다. Vite의 지연 로드 MapLibre 크기 경고는 계속 표시된다.

#### Task 8·9 병합과 검토 4 반영 · 2026-11-29 · Codex

- 관리·명절 앱을 `aeefbeb`로 병합하고 개발 일지 양쪽 항목을 유지했다. 명절에서 줄을 선 브라우저는 관제에서 같은 브라우저의 표식으로 식별된다. 두 앱은 `src/common/holiday-queue-presence.ts`를 공유하고 입장권 원문 대신 해시를 전달한다(검토 4 Minor 4).
- 관리 계약과 목업은 입장권 발급·가상 투입 누적 수치와 좌석 선택·홀드·결제 완료 인원을 제공한다. 관제에서 점이 게이트를 지나고 결제 완료에 쌓이며 만료는 아래로 떨어진다. 실제 방문자의 좌석 선택과 홀드를 반영한다. 결제 완료 수치는 T05 연결 전까지 가상 표본을 쓴다. 화면 배율을 Canvas에 적용했고, 움직임 줄이기에서 점은 고정된다.
- 트래픽 실행의 남은 시간과 관제·지표·결제 등의 2초 갱신 표시를 붙였다. 관리자 로그인은 같은 탭의 새로고침에서 유지한다. 행사 등록 버튼은 공개 계정의 권한 제한과 등록 기능의 제공 범위를 따로 표시한다.
- 명절 데모 9개 목적지 중 입장·좌석·버스 배치도는 차례가 올 때까지 기다려 API로 이동한다. 배치도 시연에는 새 체험 계정을 사용한다. 화면 전환 때 화면 제목, 입장 로그인에서는 이메일 입력에 포커스를 둔다. 좌석은 방향키로 이동한다. 대기열에 다시 들어가면 맨 뒤라는 안내를 표시한다. 이벤트 주소 전환은 페이지를 새로 여는 기존 링크 경로를 유지한다(검토 4 Minor 6(c)).
- 명절 첫 로드 JS는 production HTML의 진입점과 선로딩 청크를 gzip으로 합산했다. 병합 직후 79,597바이트, 검토 반영 뒤 79,924바이트로 80,000바이트 상한을 통과했다. 장식 아이콘의 경로를 간소화해 76바이트를 남겼다.

#### Task 10 마감 · 2026-11-29 · Codex

- `npm run typecheck`, Vitest 97개, `npm run build`, `npm run contracts:lint`가 병합·검토 반영·마감에서 통과했다. Playwright는 병합 19개, 검토 반영과 마감 각각 20개가 통과했다. 빌드에는 지연 로드 MapLibre 청크의 기존 크기 경고가 있다.
- Tab, Enter, Space, 방향키와 Esc로 서비스 지도에서 숙소를 담아 장바구니까지 이동하고, 명절 입장과 좌석 확보, 관리자 로그인과 트래픽 프리셋·관제 이동을 확인했다. `d0b80c9`에서 지도 담기 요청 중에도 버튼에 포커스가 유지되도록 고쳤다. 서비스 전환과 관리 관제의 움직임 줄이기도 확인했다. [탐색 목업 장면 비교와 최종 캡처 60장](../changes/2026-11-29-T005-t02-final.md)

### 계획 단위 마감

- 시연 방법 — `cd frontend && npm ci && VITE_USE_MOCK=true npm run dev`로 띄운다. 같은 호스트의 서비스 `/`, 명절 `/holiday`, 관리 `/admin`을 연다. 공개 관리 계정과 마감 항목, 실패 토글, 명절 데모 패널의 동작은 [목업 모드 시연 안내](../../frontend/README.md)에 적었다.
- 확인 시나리오 — 서비스에서 체험 로그인과 해운대 지도, 숙소·교통편 담기, 실패 대안, 예약 취소 및 상담 연결을 확인한다. 명절에서 대기·입장·좌석 홀드와 예외를 확인한다. 관리에서 프리셋을 실행하고 관제의 발급·만료·게이트 이후 흐름을 확인한다. 같은 출처의 서비스 탭에서 올린 상담을 관리에서 배정·답장·해결하고, 명절 탭에서 줄을 서 관제에 **나** 표식이 표시되는지 확인한다.
- 사용자 승인 — 2026-11-29 목업 모드 본 화면(서비스·명절·관리 앱) 목업 승인. 검토 1~5(Sonnet) 반영 완료. 실제 API 연결과 직접 사용 승인은 각 기능 계획(T04~T10)에서 한다. 체험 계정은 "가입 없이 동작을 확인하는 방문자 계정"이므로 정식 회원 전환 기능은 두지 않는다(전환 메뉴와 안내는 다음 프런트 작업에서 뺀다).

## T05 숙소 예약·결제

### Task 진행

| Task | 내용 | 구현 워커 | 검토 워커 | 상태 | 커밋 | 검토 보고서 | 대화 번호 |
|---|---|---|---|---|---|---|---|
| 1 | 결제 단계 화면 목업·계약(목업 승인 지점) | Codex gpt-6.2-sol | Claude Sonnet | 목업 승인 2026-11-29 | `c3a3058` | 검토 A With fixes (`ctx_2bf413d04207`), 반영 `8149626` | 2026-11-29-T077 |
| 2 | 숙소 검색·상세·대안 | Codex gpt-6.2-sol | – | 검토 반영 | `70ef9ee` | 검토 B With fixes (`ctx_495a8ea546cb`), 반영 `de1a4c8` | 2026-11-29-T001 |
| 3 | 리뷰·생성 리뷰 | Codex gpt-6.2-sol | – | 검토 반영 | `c2554e8` | 검토 B With fixes (`ctx_495a8ea546cb`), 반영 `de1a4c8` | 2026-11-29-T001 |
| 4 | 장바구니·예약 홀드·만료 | Codex gpt-6.2-sol | Codex Astra, Claude Sonnet | 재검토 반영 | `04fc860` | 검토 C: No(Astra, ctx_bf5b5bd05c1a), 반영 `7997162`. 재검토: With fixes(Sonnet, ctx_8b8b18d5b585), 반영 `c1ec74d` | 2026-11-29-T078 |
| 5 | 토스 결제·결제 확인 중·대사 | Codex gpt-6.2-sol | Codex Astra, Claude Sonnet | 재검토 반영 | `9427fa1` | 검토 C: No(Astra, ctx_bf5b5bd05c1a), 반영 `7997162`. 재검토: With fixes(Sonnet, ctx_8b8b18d5b585), 반영 `c1ec74d` | 2026-11-29-T078 |
| 6 | 취소·환불·내 예약 | Codex gpt-6.2-sol | Codex Astra, Claude Sonnet | 재검토 반영 | `4b4dd2b` | 검토 C: No(Astra, ctx_bf5b5bd05c1a), 반영 `7997162`. 재검토: With fixes(Sonnet, ctx_8b8b18d5b585), 반영 `c1ec74d` | 2026-11-29-T078 |
| 7 | 과부하 보호 | Codex gpt-6.2-sol | Codex Astra, Claude Sonnet | 재검토 반영 | `206a779` | 검토 C: No(Astra, ctx_bf5b5bd05c1a), 반영 `7997162`. 재검토: With fixes(Sonnet, ctx_8b8b18d5b585), 반영 `c1ec74d` | 2026-11-29-T078 |
| 8 | 화면 연결(목업 승인 뒤) | Codex | – | 검토 대기 | `7191353` | – | 2026-11-29-T080 |
| 9 | 직접 사용 준비 | Codex | – | 직접 사용 승인 대기 | `3e74fa6` | – | 2026-11-29-T082 |
| 브랜치 | 전체 검토와 main 통합 준비 | Codex | Claude Sonnet | 검토 반영, 직접 사용 승인 대기 | `fe48404` | With fixes(Sonnet, ctx_3e2c3b800e87), 반영 커밋 `fe48404` | 2026-11-29-T084 |

### 구현 메모

#### Task 1 · 2026-11-29 · Codex gpt-6.2-sol

- 한 일 — 기존 장바구니의 숙소 예약을 객실 확정, 결제, 결제 확인 중, 완료로 이었다. 홀드 만료와 429의 남은 초·자동 재시도를 표시한다. 체험 계정의 정식 회원 전환 메뉴와 안내를 제거했다.
- 결정과 이유 — 장바구니 성공 응답에는 예약 번호와 홀드 만료를 선택 필드로 추가했다. T02의 마감 응답과 대안 화면은 유지하고, 숙소 장바구니 마감은 새 문제 응답으로 받아도 같은 대안을 보여 준다. 목업 결과 불명은 7초 뒤 확정할 수 있게 설정하고 2초 간격으로 상태를 조회해 승인 화면에서 전체 전이를 확인할 수 있다.
- 계약 — 결제 준비에서 투숙자 이름을 저장하고 서버가 주문 번호·금액·주문명·고객 키를 돌려준다. 프런트는 `VITE_TOSS_CLIENT_KEY`로 결제창 SDK를 필요할 때 가져오고, 돌아온 주문 번호와 금액을 확인한 뒤 승인 요청을 보낸다. 결제 상태 웹훅에는 토스 서명·전송 시각 헤더를 정의하고 수신에 HTTP 200을 반환한다. [토스 JavaScript SDK](https://docs.tosspayments.com/sdk/v2/js/payment), [토스 웹훅 연결](https://docs.tosspayments.com/guides/v2/webhook)
- 시험 결과 — 브라우저 4개와 계약 시나리오 2개가 기능 구현 전에 실패하는 것을 확인했다. 구현 뒤 Node.js 22에서 타입 검사, Vitest 99개, 프런트 빌드, 계약 린트가 통과했다. Chromium Playwright 24개가 통과했다. 명절 첫 로드 JavaScript는 11개 청크에서 gzip 79,925바이트로 80,000바이트 한도를 지켰다.
- 검토·승인 — 독립 검토와 사용자 목업 승인이 남았다. 실제 토스 테스트 결제는 Task 8의 연결 검증 시나리오에 포함된다. [목업 실행 안내](../../frontend/README.md#숙소-예약결제-목업-승인), [전후 캡처](../changes/2026-11-29-T077-t05-checkout.md)

#### 검토 A 반영 · 2026-11-29

- 예약 시작의 마감 응답을 HTTP 409 `SOLD_OUT`과 대안으로 통일했다. 200은 예약 번호와 홀드 만료 시각만 반환한다. 교통 마감도 목업에서 같은 409 형태로 시연한다.
- 토스 이벤트 레퍼런스와 연동 가이드는 현재 서명 헤더를 모든 웹훅에 설명한다. 이벤트 레퍼런스의 일반 결제 이벤트 절은 이벤트 본문을 별도로 설명한다. 수신 호환성을 위해 계약의 서명과 전송 시각은 선택이다. 예약 변경은 토스 API에서 다시 읽은 주문 번호·금액·상태를 기준으로 한다. [토스 웹훅 이벤트](https://docs.tosspayments.com/reference/using-api/webhook-events), [토스 웹훅 연결](https://docs.tosspayments.com/guides/v2/webhook)
- 계정별 무작위 고객 키를 정의하고 승인 요청의 형식 오류 코드를 추가했다. 숙소 예약 시작 성공 필드를 필수로 바꾸고 경로 들여쓰기를 정리했다.
- 서명 없는 웹훅과 장바구니 409 계약 시험을 먼저 실패시켰다. 수정 뒤 프런트 타입 검사, Vitest 99개, 빌드, 계약 린트가 통과했고 Chromium에서 두 종류의 마감 대안과 결제 흐름을 확인했다.
- 결제 확인 조회 재시도와 간격, 5xx 복구, 리다이렉트 복원, 결제·만료·429·포커스 브라우저 시험은 실제 연결을 검증하는 Task 8에서 다룬다. 명절 첫 로드 상한 시험은 그대로 실행한다.

#### Task 2·3 · 2026-11-29

- Task 2에서 관광지·지도 기준 직선거리, 숙박 기간 전체의 날짜별 요금과 재고, 숙소 상세와 세 종류의 마감 대안을 구현했다. Task 3에서 실제 리뷰 작성 자격과 중복을 검사하고 공개 정보 기반 생성 리뷰를 집계에서 뺐다. Task 2 Java 100개와 Task 3 Java 105개, 수집기 71개와 Ruff 검사가 통과했다.
- 검토 B에서 상세 조회에 선택 `attractionId`를 추가하고 기준이 없으면 거리를 생략했다. 지도 축별 2° 상한, 관광지 검색 후보 선필터, 주변 대안 가격 ±30%, 생성 별점 4, 개행·탭 정리를 반영했다. 계약 응답 15조합을 포함한 Java 111개, 수집기 71개와 Ruff 검사가 통과했다.
- `5a323b1`에서 Task 2·3을, `cb88835`에서 검토 B를 병합했다. 계약 타입을 다시 생성하고 상세 화면이 거리 생략을 처리하도록 했다. Task 8에서 관광지 ID 전달, 지도 상한, 목업 대안 가격, 빈 체크인·객실 표시, 리뷰 기간과 목록 상한을 연결한다. [Task 2·3 일지](../devlog/2026-11-29.md#2026-11-29-t001), [검토 B 일지](../devlog/2026-11-29.md#2026-11-29-t002)

#### Task 4 · 2026-11-29

- 장바구니는 `member` V6에 저장한다. 담을 때 가격과 조회 시 가격을 제공하고 같은 숙소·객실·숙박 기간의 중복을 막는다. 숙소 예약 시작은 booking-app에서 장바구니가 숙소 공개 API를 임시로 동기 호출한다. T07에서 이벤트로 바꾼다.
- `lodging` V4는 예약과 리뷰의 예약 외래 키를 추가했다. 재고 행을 날짜 순서로 조건부 갱신하고 하루라도 실패하면 전체를 되돌린 뒤 대안을 계산한다. 만료는 예약 상태와 재고를 같은 트랜잭션에서 갱신하고 장바구니에서 만료된 예약 연결을 해제한다.
- PostgreSQL에서 마지막 1실에 대한 50요청 중 한 건만 성공했고 두 숙박일 모두 홀드 1을 확인했다. 둘째 날 마감일 때 첫날 갱신 롤백, 만료 후 재예약, 현재·담을 때 가격, 계정 격리, 실제 저장 예약으로 작성한 리뷰를 확인했다. 결제 승인과 만료의 경합 시험은 실제 승인 경로가 생기는 Task 5에서 실행한다.

#### Task 5 · 2026-11-29

- 토스 승인 `POST /v1/payments/confirm`과 주문 조회 `GET /v1/payments/orders/{orderId}`, 취소 `POST /v1/payments/{paymentKey}/cancel`을 Basic 인증으로 호출한다. 승인에는 서버 금액과 예약 번호·결제 시도에 고정된 멱등 키를 사용한다. 분명한 카드 거절은 다시 결제할 수 있게 한다. [토스 코어 API](https://docs.tosspayments.com/reference), [토스 오류 코드](https://docs.tosspayments.com/reference/error-codes)
- 외부 승인 요청 전에 `CONFIRMING`을 커밋하므로 응답 유실과 홀드 만료가 겹쳐도 재고가 풀리지 않는다. 대사는 토스 조회에서 주문·결제 키·금액과 상태를 확인한 뒤 확정 또는 만료한다. `NOT_FOUND_PAYMENT`는 토스 인증 승인 가능 시간 10분이 지난 뒤 만료 근거로 사용한다. 30분이 넘은 확인 중 건은 관리자용 공개 모듈 조회에 포함한다. [토스 웹훅 이벤트](https://docs.tosspayments.com/reference/using-api/webhook-events)
- 테스트 환경에서 `TOURIST_LODGING_FAULT_CONTROLS_ENABLED=true`와 별도 관리 포트의 `MANAGEMENT_ENDPOINTS_WEB_EXPOSURE_INCLUDE=health,lodgingfaults`를 지정하면 `POST /actuator/lodgingfaults`의 `approvalDelaySeconds`, `dropApprovalResponse`를 바꿀 수 있다. 기본 노출은 헬스뿐이다. 응답 유실 스위치는 토스 호출의 결과를 버려 확인 중 전이를 재현한다.
- 제공자 실기 시험은 테스트 클라이언트 키로 가상계좌 결제창을 열고 인증에 성공한 뒤, 반환된 주문 번호·금액을 대조하고 시험 시크릿 키를 읽어 승인 API를 한 번 호출한다. 결과는 HTTP 200 `WAITING_FOR_DEPOSIT`이었다. WireMock은 카드 `DONE` 확정, 거절, 시간 초과·끊김, 중복 승인, 금액 위조, 만료 경계, 웹훅 본문과 조회 불일치, 대사 확정·만료와 수동 목록을 재현했다. Gradle 120개가 통과했다. [토스 테스트 환경](https://docs.tosspayments.com/guides/v2/get-started/environment)

#### 검토 C 반영 · 2026-11-29

- 대사와 홀드 만료를 서로 다른 스케줄러에서 실행한다. 대사는 스케줄러 한 스레드에서 한 건씩 조회하며, 회차 시작부터 10초 안에서 새 조회를 시작하고 남은 시간을 그 요청의 상한으로 사용한다. 30분 이상 확인 중인 운영 목록은 전체를 반환한다.
- 장바구니 교체는 항목 잠금 중 원래 항목의 이용 시각과 연결된 예약 상태를 확인한다. 결제 진행과 객실 선택을 보존하기 위해 활성 미결제 홀드와 결제 확인 중에는 교체를 거절한다. 이미 시작 시각이 지난 항목은 삭제만 가능하다.
- 환불은 토스 요청을 구성할 수 있을 때만 전송 전에 견적을 저장한다. 요청을 구성할 수 없는 경우 다음 서울 날짜의 견적을 사용하고, 전송한 뒤 결과가 불명확하면 기존 금액·멱등 키를 재사용한다.
- 봇에는 가장 낮은 일반 경로보다 낮은 공통 상한을 적용한다. 상한 해제 중 처리한 요청도 계속 계수한다. 마이그레이션 추가 없이 기존 열과 제약을 사용한다.
- PostgreSQL, WireMock, 실제 HTTP 요청을 사용해 만료·승인의 두 선점 순서, 느린 대사 중 별개 홀드 만료, 101건 수동 목록, 양쪽 환불 기한 경계, 50건 마감 형식·재고 및 혼합 요청의 상한을 검증했다. [작업 일지](../devlog/2026-11-29.md#2026-11-29-T079)

#### 검토 C 재검토 · 2026-11-29

- 결제 승인이 예약 행을 잠근 채 만료 작업이 다른 연결에서 기다리는 상태를 만들고, 승인 한 번과 두 숙박일의 재고 전환을 확인했다. 만료 선점은 승인 호출 0회와 날짜별 재고 해제를 확인한다. 승인 경로의 행 잠금을 임시로 빼면 새 시험이 실패했고, 복원 뒤 통과했다.
- 일반 조회가 쓸 수 있는 슬롯이 하나뿐이면 봇을 먼저 거절한다. 상한 1의 이 동작을 시험으로 고정했다. 장바구니 검사는 미결제나 확인 중이면 교체를 모두 거절하므로 두 상태 사이 전이로 예약 연결이 끊기지 않는다.
- Docker 복구 뒤 Gradle 133개를 실행했다. [작업 일지](../devlog/2026-11-29.md#2026-11-29-T081)

#### Task 6 · 2026-11-29

- 서울 날짜로 체크인까지 남은 일수를 계산하고 1,000원 미만을 버린 환불액과 규정 2.3을 응답한다. 토스가 환불을 확인한 뒤 예약 취소와 판매 재고 차감을 한 트랜잭션에서 처리한다. 제공자 응답 유실 뒤에도 같은 금액과 멱등 키로 재시도할 수 있게 첫 취소 시각을 기록한다.
- 내 예약의 숙소 항목은 booking-app의 숙소 공개 API를 임시로 동기 조회한다. T07에서 예약 표시 행으로 전환한다. 알림은 빈 목록을 반환하며 열람 API는 빈 목록 기준으로 응답한다.
- Gradle 123개가 통과했다. 환불 경계 7·6·3·2·1·0일, 확인 중 취소 거절, 토스 오류 후 예약·판매 재고 보존, 두 번째 취소 차단을 검증했다. 프런트 타입 검사, Vitest 99개, 빌드, 계약 린트도 통과했다.

#### Task 7 · 2026-11-29

- booking-app 프로세스가 처리 중인 숙소 요청을 한 카운터로 센다. 결제와 확인은 N, 예약 시작과 취소는 `max(1, floor(0.8N))`, 검색과 목록은 `max(1, floor(0.6N))`까지 받는다. `X-Tourist-Actor: bot` 요청은 그 경로 상한에서 1을 뺀 기준을 적용한다. 제한된 응답에는 `429 TOO_MANY_REQUESTS`와 `Retry-After`를 보낸다.
- 기본 N은 10, 대기는 5초다. `TOURIST_LODGING_CONCURRENCY_LIMIT`와 `TOURIST_LODGING_RETRY_AFTER_SECONDS`를 설정할 수 있다. 테스트용 관리 엔드포인트의 `disableAdmissionLimit`으로 실행 중 상한을 끄고 켠다. Micrometer에는 `tourist.lodging.requests.inflight`와 `tourist.lodging.requests.rejected`를 등록했다. T11에서 관측을 연결한다.
- 실제 HTTP 시험에서 N=2일 때 검색 1건, 결제 2건, 봇 우선 거절, 상한 해제를 검증했다. 429 본문 및 대기 헤더를 장바구니·숙소 OpenAPI 계약과 대조했다. 전체 Gradle 125개와 프런트 타입 검사, Vitest 99개, 빌드, 계약 린트가 통과했다. 명절 첫 로드 JS는 gzip 79,925바이트였다.
- Task 8에서 계약의 선택 숙소 거리, 취소 실패, 429 대기·재시도를 실제 API에 연결한다. 장바구니의 예약 시작과 내 예약의 동기 조회는 T07에서 교체한다. 결제 왕복과 실물 카드 테스트 흐름은 실제 연결 검증에 포함한다.

#### Task 8 · 2026-11-29

- 개발 서버의 연결 모드는 회원·관광지·숙소·장바구니·결제·내 예약에 실제 API를 사용한다. 교통 조회, 알림, 상담, 명절, 관리는 목업을 제공한다. 연결 모드의 보호된 목업 요청은 실제 회원 API로 계정을 확인한다.
- 숙소 상세에 기준 관광지를 전달하고, 지도 연결은 중심 기준 축별 2°까지 조회한다. 빈 체크인 정보와 선택 가능한 객실이 없는 경우를 표시한다. 리뷰는 서울 날짜로 체크아웃 다음 날부터 쓰고, 목록은 최신 100개와 전체 이용자 집계를 표시한다. 목업 주변 대안에도 총액 ±30% 조건을 적용했다.
- 토스 리다이렉트에서 읽은 주문 번호와 금액을 서버에서 조회한 예약과 대조한다. 승인 5xx나 응답 유실이면 예약 상태를 다시 읽는다. 확인 중 조회가 끊겨도 최대 10초 간격으로 다시 확인하며, 429는 응답의 `Retry-After`를 사용한다.
- Compose의 부산 표본과 WireMock 프로필을 연결한 Chromium에서 객실·결제 새로고침, 실패 콜백, 새 탭 성공 콜백, 확정·취소, 승인 응답 유실·502 재조회와 429 대응을 확인했다. 명절 첫 로드 JavaScript는 gzip 79,925바이트다. 실제 토스 테스트 카드 왕복은 Task 9의 사용자 확인 항목이다. [작업 일지](../devlog/2026-11-29.md#2026-11-29-T080)

#### Task 9 · 2026-11-29

- 실제 토스 테스트 키를 주입한 booking-app과 5191 프런트를 띄우고, 실제 연결 프런트에서 부산 표본 숙소 조회와 관리 포트의 헬스를 확인했다. 5185의 목업 서버를 유지했고, 카드 결제는 사용자 확인 시나리오에 담았다.
- PostgreSQL 마이그레이션·부산 표본·생성 리뷰, 장애 주입, 마지막 1실, 서울 체크아웃 경계와 WireMock 실행을 문서화했다. 마지막 1실 SQL로 표본 행의 재고를 1로 바꿀 수 있음을 확인한 뒤 롤백했다. 리뷰 시드에서 어제 체크아웃은 201, 오늘 체크아웃은 403을 확인했다.
- 목업과 연결 캡처를 비교하고 직접 열어 확인했다. 사용자 직접 승인과 브랜치 전체 검토가 남았다. [실행·직접 확인 안내와 캡처](../changes/2026-11-29-T082-t05-connected.md)

#### 지도 브라우저 시험 후속 · 2026-11-29

- 전체 브라우저 묶음에서 14.90 준비 대기 실패를 재현했다. `main`에서도 고도 타일 응답을 지연시키면 줌 14.90에서 준비 신호가 10초를 넘겼다. 자동 지도 시험에 로컬 타일을 공급하고 실제 지도 캡처 경로는 유지한다. 연결 시험을 포함해 전체 Chromium 26개가 통과했다. [재현 조건과 작업 일지](../devlog/2026-11-29.md#2026-11-29-t083)

#### 브랜치 전체 검토 반영 · 2026-11-29

- 결제 준비 응답 예시를 `demo-customer`로 바꾸고 계약 타입을 다시 생성했다. CI는 Git 전체 이력을 검사한다. 기존 예시 탐지 두 건에는 발생 커밋·경로·값이 모두 일치하는 허용 규칙을 추가했다.
- 장바구니의 프로세스 내부 이벤트와 동기 조회에 T07 전환 위치를 표시했다. 예약 가능한 날짜는 재고와 선행 요금 행을 함께 적재하며 DB의 외래 키가 둘의 일치를 보장한다.
- 환불 토스 호출은 재시도 금액을 보존하고 중복 환불을 막는 현재 잠금 정책을 적용한다. 토스 조회 결과가 저장한 결제와 불일치하면 재고를 보존하고 30분 수동 확인 목록에 남긴다. 자동 경보와 운영 웹훅 출처 검증은 운영 연결 때 다룬다.
- T05를 먼저 반영한 뒤 후속 브랜치에서 T05 최종본 위에 각 변경을 적용한다. T06은 체크아웃 화면, T07은 연결 브라우저 시험, T10은 목업 등록 코드의 충돌을 정리한다. [작업 일지](../devlog/2026-11-29.md#2026-11-29-t084)

## T10 상담 서버

### Task 1 평가 기획과 기준값

- 구현 메모 — 기준값, 120문항, 채점·지표 정의를 작성했다. 장바구니 묶음 10문항은 [평가 기획](../specs/2026-11-29-support-eval.md) 사용자 확인 대기다.
- 계획과의 차이 — 명절 승차권 당일 출발 전은 T02 상담과 장바구니 대본에 맞춰 10%, 출발 시각부터 20%로 기록했다.
- 2026-11-29 사용자 확인 — 장바구니는 규정 질문만 포함한다. 규정 7.1·7.2와 평가 10문항을 활성화해 전체 120문항을 실행한다.

### Task 2~4 규정·RAG·상담 상태

- Task 2 `3b3ffa5` — 기준값 검증을 통과한 조항 15개를 PostgreSQL에 적재했다. Vertex 규정 생성 1건, 임베딩 15건을 요청했다. 같은 버전을 다시 적재할 때 Vertex 호출은 0건이었다.
- Task 3 `09b0e85` — 검색 근거를 검증하고 본인 숙소 예약은 원래 회원 토큰으로 읽는다. 취소·변경 확인 화면은 예약 카드에서 연다. 교통 예약 조회는 T06 연동 뒤에 진행한다.
- Task 4 `75b53cf` — 기존 상담 REST 계약, T03 키 검증, PostgreSQL 행 잠금을 적용했다. 직접 인계 요청, 연속 근거 없음 2회, 직전 질문 반복, 서로 다른 답변의 싫어요 2회로 인계한다. 같은 답변에서 반응을 반복 전송해도 한 건으로 센다.

### Task 3b LLM 추적과 질의 실험실

- 구현 메모 — 실험실과 상담 턴에 일곱 단계, 호출 수·토큰·지연, 검색 순위를 연결했다. 공개 관리자에게 원문을 가린다. 운영자는 원문을 볼 수 있다. 로컬 실험실은 실행·비교·평가 초안 저장을 지원한다.
- 시험 — Python 21개와 프런트 Vitest 98개 통과. 목업 Playwright에서 실행·비교·초안 저장을 확인했다. 실제 Vertex Playwright에서 명절표 수수료, 규정 밖 날씨, 장바구니 홀드 3질문을 확인했다. 수정 전 확인을 포함해 생성 12건·임베딩 12건을 요청했고, 최종 세 질문은 각 2건이었다. 최신 캡처는 `/tmp/t10-support-captures/`.
- 계획과의 차이 — Gemini 3.5 Flash에 맞춰 생각 예산을 낮음·중간·높음으로 설정한다. 시험한 기본 설정 응답에서는 모델이 생각 요약을 보내지 않았다. 브라우저에서 사용자 확인 대기.

### Task 5 상담 WebSocket

- 구현 메모 — 회원이나 배정 상담원이 30초 연결표를 발급받고, Origin을 확인하는 WebSocket에서 조작 순서대로 메시지와 상태를 받는다. PostgreSQL에 연결표 해시와 이벤트를 저장한다. 재연결은 새 연결표와 마지막 리비전을 사용한다.
- 계약 — 기존 REST와 `SupportSocketEvent`의 형식을 사용한다. 연결표와 소켓 경로는 [상담 서버 실행 안내](../../support/README.md#상담-websocket)에 기록했다.
- 시험 — 토큰 없음, 타인 상담, 허용 목록 밖 Origin, 사용·만료된 표의 거절과 회원·상담원 동시 전달, 재연결 순서를 실제 로컬 WebSocket으로 확인했다. Python 22개와 Ruff 통과.

### Task 6 평가와 챗봇 지표

- 구현 메모 — 평가 실행과 각 문항 추적을 PostgreSQL에 저장한다. `/admin/bot-metrics`는 최근 7일 상담·반응과 최신 평가 오답을 제공한다. 자동 해결은 기간 내 마지막 메시지가 근거 있는 챗봇 답변이고 인계가 없는 상담으로 집계한다.
- 이벤트 루프 — `/internal/metrics`에 지연을 노출한다. 동기 호출 장애 주입과 서버당 동시 상담 50건 비교 명령을 작성했다. 대역 시험에서 동기 모델 호출 중 실제 루프 지연을 확인했다. 정식 L7 비교는 T13에서 실행한다.
- 실제 평가 1회 — 규정 버전 `007b2f60e`, 질문 파일 해시 `047ee968`, 전체 120문항, 검색 상위 5개. 검색 95/95(100%), 답변 90/120(75%), 오답 30/120(25%). 규정 밖·조건 확인·인계 25문항은 검색 분모에서 제외했다. Gemini 생성 107건, 임베딩 113건. PostgreSQL 평가 ID `a938e6e7-c52b-48ec-a961-1d4e7a6887a8`에 연결된 추적 120개를 확인했다. JSON은 `/tmp/t10-support-evaluation.json`에 저장했다.
- 결과 해석 — 추적에서 검색 적중 후 답변 검증·판정이 실패한 사례를 확인했다. 예를 들어 Q-111의 답은 홀드 시점을 안내했지만 정규식은 조사 “을”이 들어간 표현을 잡지 못했다. 평가 뒤에는 장바구니 가격 질문의 예약 조회 오분기, 조건 확인 문장 처리, 조항 제목·일수 범위 검증을 회귀 시험으로 수정했다. 기록한 점수는 이 수정 전 첫 실측값이다.
- Vertex 누계 — 규정 생성·적재 16건, 질의 실험실 24건, 평가 220건으로 총 260건(생성 120건·임베딩 140건). 자동 시험은 Vertex 대역을 사용했다.
- 다음 작업 — Task 7 관리자 인증·상담함, Task 8 화면 연결, Task 9 직접 사용 준비. Task 3b 질의 실험실은 사용자 확인 대기다.
- 최종 시험 — 별도 PostgreSQL에서 Python 33개와 Ruff가 통과했다. 예약 번호 뒤에 조사가 붙어도 지정한 예약을 조회하는 회귀 시험을 추가했다. 풀 상한보다 많은 대화가 동시에 검색해도 교착하지 않는지 확인했다.

### Task 6 후속 평가 개선

검색은 동일 규정 버전에서 세 번 모두 상위 5개 기준 95/95였다. 이번 후속 작업은 실제 평가 2회와 기존 추적 재처리를 수행했다.

| 실행 | 답변 정확도 | Vertex 생성 | Vertex 임베딩 |
|---|---:|---:|---:|
| 최초 평가 | 90/120 (75.0%) | 107 | 113 |
| 기존 회귀 수정 후 `0a1b0ce` | 107/120 (89.2%) | 107 | 113 |
| 이번 보정 후 | 110/120 (91.7%) | 134 | 113 |

- 구현 메모 — 두 번째 실행의 오답 13건은 채점기 7건, 근거 검증 3건, 되묻기 판단 3건이었다. 한국어 숫자 표기, 근거로 계산할 수 있는 금액·요율 차이와 인용 문장 검증을 고쳤다. 기대 답과 정답 조항을 유지한 채 동등한 문구를 채점하고, 되묻는 내용이 부족하거나 환불 구간과 요율을 뒤바꾸면 오답으로 처리한다.
- 최종 오답 — 10건 중 모델 응답 실패 6건, 되묻기 2건, 시간 환산 검증 1건, 채점기 오채점 1건. 이번 후속 실제 요청은 467건이며 오늘 평가 3회 누계는 687건이다. [평가 결과와 추적 ID](../specs/2026-11-29-support-eval.md#2026-11-29-vertex-평가-결과)
- 확인 — PostgreSQL 포함 pytest 51개와 Ruff 통과. 5197·8197의 질의 실험실을 재시작했고, Vertex 호출 없이 인계 SSE 응답을 확인했다. 8297에서는 별도 Benchmark 앱의 HTTP 200을 확인했다.

### Task 7 관리자 인증과 상담함

- 구현 `9787812` — 회원 V30에 공개 관리자와 운영자를 등록한다. JWT의 `support-admin` 대상과 역할을 회원 토큰과 구분한다. 동일 배정자만 답장·해결할 수 있고, 공개 관리자의 행사 삭제는 이유를 포함해 403이다.

### 검토 1 — No(Astra, `ctx_a21670bedd7e`)

- 반영 `f589dd0` — 공개 관리자 상담함·지표·추적·WebSocket에 공통 가림을 적용했다. 숙소 취소 기간과 환불률이 뒤바뀐 모델 응답은 본문으로 보내기 전에 거절한다. HTTPX와 HTTPX2의 전송 오류를 재시도한 뒤 표준 모델 오류로 처리해 안내와 추적을 저장한다.
- 부수 항목 — 연결표는 기존에 계약에 추가돼 있어 WebSocket 이벤트 설명을 현재 동작과 일치시켰다. 부하 비교에서는 실행 시작 이후의 루프 지연 표본만 집계한다.
- Vertex 실측 1회 — 검색 95/95, 답변 115/120(95.8%), 생성 110건·임베딩 113건. 평가 ID `49572998-efbd-40b8-ab5f-b4b85f89a224`. 기존 질문·기대 답·정답 조항은 유지했다. 채점 규칙은 이전 비교 시점 이후 보정됐다.
- 로컬 복구 — 이전 임시 PostgreSQL이 사라져 저장본의 평가 3건과 추적 360건을 복구했다. 조항 15개를 같은 버전으로 벡터화하는 데 임베딩 15건을 요청했다.
- 시험 — PostgreSQL 통합 시험 포함 Python 189개와 Ruff 통과. 최종 오답은 Q-032 시간 환산, Q-049·079·081 되묻기, Q-080 모델 응답 실패였다.

### Task 8 화면 연결

- 구현 메모 — Vite 프록시가 상담 REST·WebSocket과 예약 서버 인증을 나눠 보낸다. 위젯은 WebSocket 알림 뒤에 대화와 이력을 갱신하며, 연결이 끊겼거나 HTTP 조회가 일시 실패하면 REST 재조회로 복구한다. 관리 앱은 실제 로그인, 상담함, 챗봇 지표, LLM 추적을 같은 프록시로 연결한다.
- 시험 — 실제 예약·상담 서버와 PostgreSQL을 띄우고 Vertex 대역으로 대화 #1042 대본을 확인했다. Chromium에서 근거 답변·싫어요·인계·상담원 배정·답장 수신·해결과 공개 추적을 확인했다. 답장 이벤트 직후의 HTTP 실패에서 자동으로 복구하는 경우도 재현했다. PostgreSQL 통합 시험 189개, Ruff, T05 검토 C 병합 후 Gradle 131개, 타입 검사, Vitest 101개, 빌드, 계약 린트가 통과했다.
- 실행 — 화면 5197, 상담 8197, 예약 8188. [연결 모드 실행 안내](../../support/README.md#서비스관리-앱-연결)와 Task 9에서 사용할 로컬 주소를 기록했다. 독립 검토와 사용자의 직접 확인이 남았다.

### 재검토 — With fixes (`650c421..9e3220c`)

- Flyway — member V6·V30, lodging V6, transport V3의 적용 여부와 실패 이력 부재를 확인한다. 스키마별 적용 버전의 최댓값이 달라져도 숙소·교통·회원 모듈 브랜치를 병합할 수 있다.
- 공개 응답과 규정 검증 — 계약상 공개할 필드만 남기며, 기준값에 없는 인계 사유와 새 추적 필드는 숨긴다. 숙소 환불은 요율을 먼저 쓴 문장과 구간별 “각각” 표현에서도 요율이 해당 기간과 맞아야 한다. 저장된 숙소 평가 출력 13건을 재처리해 채점 결과가 유지되는지 확인했다. Vertex 추가 호출은 0건이다.
- 관리자 인증 — 접속 주소별 60초 8회 이후 429와 `Retry-After`를 응답한다. 토큰 예시와 목업의 수명을 실제 900초에 맞췄다. 공개 계정은 명시한 상담 처리·트래픽 경로만 수정할 수 있다. 운영자 비밀번호의 환경 변수와 미설정 시 동작을 실행 안내에 추가했다.
- 재검증 — Gradle 132개, PostgreSQL을 포함한 pytest 193개, Ruff, Node 22 타입 검사·Vitest 102개·빌드·계약 린트가 통과했다. 연결 모드 Chromium을 다시 실행했고, 실제 5197에서 운영자 실험실의 추적 표시, 공개 계정의 실험실·비허용 쓰기 403, 지표의 115/120을 확인했다.

### Task 9 직접 사용 준비

- [로컬 실행과 직접 확인](../guides/2026-11-29-t10-support-local.md)에서 서버 기동·종료, 운영자 설정, 위젯과 질의 실험실 확인 절차, 공개 계정 403을 확인할 수 있다.
- [전후 캡처](../changes/2026-11-29-T081-t10-support-inbox.md)에서 같은 상담함 요청이 연결 전 404, 연결 후 200으로 응답하는 화면을 비교했다. 실제 실험실에서 명절 승차권·장바구니·규정 밖 질문을 한 번씩 실행해 Vertex 생성 3건과 임베딩 3건을 기록했다.
- 프런트 5197, 상담 API 8197, 예약 API 8188을 켜 두었다. 사용자 직접 확인과 승인이 남았다.

### T05 최종본 병합

- T05 `1fb1fc0`과 그에 포함된 main `e965175`의 이력을 유지했다. T05 단독 개발 시연은 상담 목업을 쓴다. T10 시연은 `VITE_SUPPORT_PROXY_TARGET`을 지정해 실제 로그인·상담함·지표·추적을 연결한다.
- 연결 모드 브라우저 시험은 서비스 워커가 전달하는 상담 이력에 일시적인 HTTP 실패를 넣고, WebSocket 수신 후 이력이 다시 표시되는지 확인한다.
- Flyway는 member V1~V6·V30, lodging V1~V6, transport V1~V3을 각각 적용했다. 버전 충돌과 실패 이력은 없었다. 5197·8197·8188을 같은 포트로 재시작했다. [병합 일지](../devlog/2026-11-29.md#2026-11-29-t082)

### 재검토 C

- Yes(Sonnet, ctx_ec13492a4056), Minor 반영 커밋 `f879d54`.
- 예약 서버는 `TOURIST_ADMIN_TRUSTED_PROXIES`에 지정한 프록시에서 받은 단일 전달 헤더만 사용한다. 주소 표는 4,096개로 제한하고 만료된 항목부터 정리한다. 모두 사용 중이면 가장 오래된 항목을 비우고 새 주소를 받는다.
- 429 안내의 고정 대기 시간을 없앴다. 상담 목업은 REST로 주기 조회하고 연결표를 요청하지 않는다. 공개 응답 키의 출처와 역할별 응답을 함께 검증하도록 개발 지침을 갱신했다. 장바구니의 중복 import는 T05 최종본에서 이미 정리됐다.
- Gradle 139개, Vitest 108개, 타입 검사, 빌드, 계약 린트, Playwright 5개가 통과했다. 별도 예약 서버의 HTTP 요청으로 신뢰 프록시 설정과 클라이언트별 버킷을 확인했다. T12 배포의 프록시 주소 설정은 배포 때 적용한다. [작업 일지](../devlog/2026-11-29.md#2026-11-29-t083)

## T06 교통 일반 예매

| Task | 내용 | 구현 워커 | 검토 워커 | 상태 | 커밋 | 검토 보고서 | 대화 번호 |
|---|---|---|---|---|---|---|---|
| 1 | 교통 조회·대안 | Codex gpt-6.2-sol | Claude Sonnet | 검토 1 반영 | `b314039` | With fixes. Important 1건 반영. [반영 기록](2026-11-29-t06-transport.md#검토-1-반영--2026-11-29-t003) | 2026-11-29-T001, 2026-11-29-T003 |
| 2 | 좌석 배치·상태 조회 | Codex gpt-6.2-sol | – | 후속 검토 대기 | `8a643b9` | 검토 1 반영과 함께 후속 검토 | 2026-11-29-T002 |
| 3 | 좌석 홀드·결제·대사·취소 | Codex gpt-6.2-sol | – | 구현·검증 | `d0ce4ce`, T05 검토 C 병합 `25a8020` | 대기 | 2026-11-29-T004 |
| 4 | 교통 예매 화면 연결 | Codex gpt-6.2-sol | Claude Sonnet | 재검토 완료 | `c33070f` | With fixes(Sonnet, ctx_650f5a749e54), 반영 커밋 [`ef4efad`](2026-11-29-t06-transport.md#검토-2-반영--2026-11-29-t005). 재검토 Yes(Sonnet, ctx_a7721f823843) | 2026-11-29-T004, 2026-11-29-T005, 2026-11-29-T006 |
| 5 | 로컬 실행 안내와 전후 캡처 | Codex gpt-6.2-sol | Claude Sonnet | 직접 확인 대기 | `20fc6fb` | With fixes(Sonnet, ctx_650f5a749e54), 반영 커밋 [`ef4efad`](2026-11-29-t06-transport.md#검토-2-반영--2026-11-29-t005). 재검토 Yes(Sonnet, ctx_a7721f823843) | 2026-11-29-T004, 2026-11-29-T005, 2026-11-29-T006 |

2026-11-29 독립 재검토 Yes. 범위는 T06 검토 2 반영 커밋 `ef4efad`다. 조율 세션은 Gitleaks의 커밋별 허용 규칙이 적용되도록 해시를 보존하는 병합을 사용한다.

T05 최종본 `1fb1fc0`을 T06 브랜치에 병합했다. 숙소와 교통의 연결 결제 복귀를 각각 확인했으며, 시연은 5199·8199에서 계속한다. [병합 작업 일지](../devlog/2026-11-29.md#2026-11-29-t007)

[T06 2단계 구현 기록](2026-11-29-t06-transport.md#task-3-좌석-홀드결제취소-2단계) · [전후 화면 비교](../changes/2026-11-29-T004-t06-checkout.md)

## T07 장바구니·이벤트·알림

### 구현 메모 (1단계, 2026-11-29)

- Task 1 `1a2705e`에서 아웃박스 JDBC 쓰기, 전달 주기와 재시도, Kafka 발행·소비 UUID 중복 방지를 추가했다. 라이브러리는 JDBC 연결과 Kafka 클라이언트를 직접 사용한다. 각 서버가 같은 예약의 상태 변경을 원본 행 잠금으로 직렬화하고 변경 트랜잭션의 연결로 이벤트를 기록한다.
- Task 2 `e734a77`에서 회원 V20의 `reservation_view`, `notification`, `processed_event`를 설치했다. 발생 시각이 더 오래되면 표시 행과 알림 생성을 건너뛴다. 발생 시각이 정확히 같으면 예약 상태 순서를 사용한다. 취소 행은 보존한다.
- 스키마 시험은 기대한 마이그레이션의 성공 기록과 실패 기록 0건을 확인한다. T05·T06·T08·T10도 각 스키마에 버전을 추가하므로 마지막 버전을 고정하면 마이그레이션 추가 때마다 시험이 실패할 수 있다. 회원 V20과 소비 정책은 승인된 별도 통합 시험에서 확인한다.
- Task 3에서 Kafka 토픽 `tourist.lodging.reservation.v1`(로컬 3파티션, 복제 계수 1), `reservation-events` 프로필, 회원 그룹 `tourist-member-reservation-view-v1`을 연결했다. UUID, 이벤트 종류, 예약 번호, 계정 UUID, 발생 시각, 버전, 표시 데이터를 JSON으로 보낸다. Kafka 위치는 회원 DB 적용 뒤 기록한다. [토픽과 실행 안내](../../deploy/local/reservation-events.md)
- 전체 Gradle 시험 105건이 통과했다. 격리한 Compose에서 토픽 생성 스크립트를 두 번 실행해 같은 3파티션 토픽을 확인했다. 예약 앱의 상태가 `UP`이고 같은 이벤트 두 건을 보낸 뒤 표시 상태 `CONFIRMED`, 알림 1건, 처리 기록 1건, Kafka 위치 2와 지연 0을 확인했다.
- 2단계는 T05 Task 4~6을 통합한 뒤 다룬다. 숙소 예약 상태 변경에 공통 아웃박스를 붙이고, 임시 동기 조회를 회원 표시 행으로 바꾼다. 내 예약·알림 계약 연결과 이벤트 따라잡기, 화면 시연 및 직접 사용 승인이 남았다. 기존 DB 적용 시 낮은 버전 마이그레이션을 포함한 통합본에서 V20을 설치한다.

### 구현 메모 (2단계, 2026-11-29)

- Task 4 `c5913b2`에서 숙소 V7이 같은 예약 트랜잭션에 아웃박스 이벤트를 기록하고 기존 예약 표시 데이터를 보낸다. 회원 V21은 예약별 원본 변경 번호를 비교한다. 같은 시각에 결제 확인 중에서 결제 대기로 돌아가도 마지막 상태를 적용한다.
- 시작 명령은 예약 번호·홀드 만료를 즉시 반환한다. 장바구니 행의 연결 ID는 시작 응답과 이벤트를 연결한다. 확정·만료에 따른 장바구니 갱신, 내 예약 목록·상세, 알림은 회원 표시 행과 처리 기록을 사용한다.
- Task 5 `0d89fcd`에서 소비 지연·미커밋 건수, 내 예약과 알림의 30초 갱신을 추가했다. 이후 병합 `7fb4b41`에서 T05 검토 C의 과부하 계수, 대사·만료 분리, 장바구니 교체·지난 항목 보호를 받았다. 항목 교체는 숙소의 원본 예약 행을 잠그는 명령으로 보호해 Kafka 반영이 지연된 동안에도 진행 중 예약이 바뀌지 않게 한다.
- 검토 C 병합본에서 Gradle 142건, Vitest 100건, 타입 검사, 계약 린트와 빌드가 통과했다. F2 시험에서 소비자를 재시작한 뒤 만료 예약과 알림 각각 10건, 미커밋 0건을 확인했다. 연결 모드의 Chromium에서 만료 표시, 알림 읽음, 다시 찾기까지 확인했다. 독립 검토와 사용자 로컬 승인이 남았다.
- 기존 V20 로컬 DB의 V6 적용은 회원 스키마에 한정한 순서 외 마이그레이션 설정을 사용한다. [직접 사용 안내](../../deploy/local/reservation-events.md), [만료 알림 전후](../changes/2026-11-29-T004-t07-reservation-events.md)

### 브랜치 검토 반영 (2026-11-29, T005)

- 2026-11-29 독립 검토 With fixes. 범위는 T07 브랜치의 숙소 예약 이벤트·회원 표시 행 연결이며 반영 커밋은 `98f31b6`이다.
- 잘못된 봉투와 미지원 버전·종류는 즉시 격리한다. 회원 V22에 원본 바이트를 저장한 뒤 Kafka 위치를 커밋한다. 같은 파티션의 정상 후속 이벤트와 원래 UUID를 사용한 재생을 시험했다. 격리 경고·지표, 재처리 방법과 보존 기준은 [실행 안내](../../deploy/local/reservation-events.md#격리-알림과-재처리)에 있다.
- 이전 숙소 DB의 V7 백필은 예약 상태 5종, 원본 변경 번호, 알림 0건을 검증한다. 이전 회원 DB의 V20·V21 뒤에 V6을 적용하고 순서 외 설정을 해제해도 다시 시작할 수 있음을 확인한다. 새 DB에서는 기대 버전과 실패 이력 0건을 모두 단언한다.
- 숙소 V8에 W3C 추적 상태를 저장하고 발행·소비에서 복원한다. 브로커 발행 실패 시 현재 전달 배치를 끝낸다. T05 화면 연결을 포함한 병합 `cc6a431`에서는 429 대기, 30초 갱신, 회원 알림 API 연결을 유지했다.
- Gradle 147개, Vitest 103개, 타입 검사, 계약 린트, 빌드가 통과했다. Playwright 목업 6개와 연결 2개도 통과했다. 연결 시험에서 결제와 환불이 내 예약에 반영됐고, 취소 알림 읽기가 HTTP 204를 반환했다.
- 알림 목록 상한은 오래된 알림에 접근할 수 있는 페이지 분할과 함께 검토한다. Kafka 배치 소비와 자동 정리 주기는 T13에서 확인한다. 운영 경보 등록과 `reservation-events` 프로필 설정은 배포 시 적용한다. 사용자 직접 사용 승인이 남았다.

### 재검토 Minor 반영과 시연 (2026-11-29, T006)

- 2026-11-29 독립 재검토 Yes. 범위는 T07 검토 반영부터 `a039ae9`까지다. Minor 반영 커밋은 `a6780cb`다.
- 회원 DB가 거부한 레코드 값은 트랜잭션 롤백 뒤 격리한다. 연결 실패 등은 재시도한다. 알림은 최근 50건을 반환하며 읽지 않은 수와 모두 읽음은 계정 전체를 대상으로 한다. T11 Java 에이전트가 만드는 요청 스팬이 추적의 출처다. 자동 보존 정리는 T13 후속으로 명시했다.
- Gradle 148건, Vitest 104건, 타입 검사, 계약 린트와 빌드가 통과했다. 연결 Chromium에서 소비자를 끈 동안 Kafka로 발행한 두 이벤트가 회원 표시 행을 바꾸지 않는 것을 확인했다. 재개 뒤 만료와 알림 배지, 읽음 HTTP 204, 다시 찾기를 확인했다.
- 시연은 `http://127.0.0.1:5207/`에 두었다. 실제 토스 테스트 왕복과 예약·취소의 사용자 직접 확인이 남았다. 429 중 화면 깜박임과 새 회원 DB의 과거 알림 재생은 후속 관찰 항목이다. [시연 시나리오와 소비자 제어](../../deploy/local/reservation-events.md#승인-시연과-회원-소비자-제어)

## T08 명절 대기열·예매

- 검토 1: No(Astra, ctx_b736dd3cc6fb), 반영 커밋 `c609323`. [독립 검토 보고서](/tmp/t08-review-59a2cec-report/REVIEW.md)
- 발급 대기 스냅샷이 마감 이전이면 503으로 다시 조회하게 했다. 처리기는 Redis의 최신 정원·입장 속도를 사용한다. 행사 삭제는 다른 JVM에서도 감지하며 미입장 표와 집계를 정리하고 활성 입장 상태를 만료 시 지운다. 회귀 3건은 수정 전 모두 실패했고 수정 뒤 Java 116개가 통과했다.
- 검토: T08 With fixes·T09 Yes(Sonnet, ctx_c8bcc3bb6fd2), 반영 커밋 `2c475cb`. [검토 보고서](/tmp/t08-review-ec47e09.md). 루트 설치와 카운트다운 재설정 안내를 추가하고 Compose PostgreSQL·Redis와 두 서버, Vite에서 연결 Playwright 1개를 다시 통과시켰다. 입장 전 직접 주소는 행사 안내를 표시한다. 예매 API의 입장권 검증은 Task 6에서 확인한다.
- [재검토](/tmp/t08-t09-rereview/REVIEW.md)는 Yes로 판정했다. `45836af`에서 빈 카탈로그의 일괄 삭제를 막고 삭제된 행사의 lifecycle을 마지막 입장권에 맞춰 만료시켰다.
- Task 7 대기열 부분은 `25cb12f`에 있다. 실제 행사·카운트다운·대기·입장 후 회원 로그인과 관제·행사 조회를 연결했다. 관제 응답의 SHA-256 지문과 브라우저 지문을 직접 비교한다. 실제 연결 Playwright 1개, 기존 목업 Playwright 8개, 프런트엔드 97개, 백엔드 116개가 통과했다. 첫 로드 gzip 76,108바이트로 80,000바이트까지 3,892바이트 여유가 있다.
- [실행과 직접 확인](../../backend/queue-app/README.md#연결-모드-직접-사용), [변경 전후 캡처](../changes/2026-11-29-T003-t08-connected.md). 행사는 로컬 관제 토큰으로 조회하며 변경은 기존 DB 절차를 사용한다. 좌석 이후 연결과 사용자 승인이 남았다.

### Task 진행

  | Task | 내용 | 구현 워커 | 검토 워커 | 상태 | 커밋 | 검토 보고서 | 대화 번호 |
  |---|---|---|---|---|---|---|---|
| 1 | 대기열 서버, 대기 신청, 순번 조회 | Codex GPT-6.2 Sol | – | 검토 대기 | `2777188` | – | 2026-11-29-T001 |
| 2 | 입장 처리기와 입장 요청 | Codex GPT-6.2 Sol | – | 검토 대기 | `72779eb` | – | 2026-11-29-T001 |
| 3 | ES256 입장권과 공개 키 목록 | Codex GPT-6.2 Sol | – | 검토 대기 | `24660dd` | – | 2026-11-29-T001 |
| 4 | 관제 API | Codex GPT-6.2 Sol | – | 검토 대기 | `50c1e04` | – | 2026-11-29-T001 |
| 5 | 행사 정의, 날짜 갱신, 장애 실험 | Codex GPT-6.2 Sol | – | 검토 대기 | `2ce4eac` | – | 2026-11-29-T001 |
| 6 | 교통 특별 예매 | – | – | T06·T07 대기 | – | – | – |
| 7 | 실제 API 연결과 사용자 직접 확인 | Codex GPT-6.2 Sol | – | 대기열 연결, Task 6 좌석 및 직접 사용 승인 대기 | `25cb12f` | – | 2026-11-29-T003 |

### 1단계 구현 메모

- Task 1~4는 단계별 실패·통과 시험 후 커밋했다. Testcontainers Redis에서 세 처리기 경합, 정원·속도 제한, 잠금 만료 후 이어받기, 10초·10분 만료를 확인했다. Redis 컨테이너가 멈춘 동안 순번 조회가 200을 반환했다. 입장권 검증기는 만료 시각, 다른 행사·대상 서버, 위조 서명을 거절했다.
- 초기 구현에서 교통 모듈과 대기열 서버를 별도 JVM에서 띄웠다. `seollal` 공개 조회와 대기 신청 201, `ADMITTABLE`, 입장권 발급, 재사용 410, 공개 키와 관제 집계가 동작했다. 이벤트 루프·처리기 지연 타이머와 폴링 카운터에서 표본을 확인했다.
- `SchemaIsolationTest`는 필수 마이그레이션 버전이 각 스키마의 성공 이력에 포함됐는지 확인하고 실패 이력이 있으면 실패한다. 행사 표와 노선 표도 조회한다. T05·T06·T07·T10이 마이그레이션을 병렬로 추가하므로 마지막 버전을 고정하면 새 마이그레이션을 올릴 때마다 시험이 깨진다.
- `./gradlew test --rerun-tasks`에서 booking-app 61개, queue-app 17개, shared 30개, transport 1개가 모두 통과했다. ArchUnit과 BlockHound를 포함한다. 의도적으로 이벤트 루프를 막는 시험에서는 BlockHound가 `Thread.sleep`을 탐지했다.
- [대기열 실행과 수치 정의](../../backend/queue-app/README.md)에 Redis 키, 로컬 관리자 인증, 내부 행사 설정 경로, 실험 토글을 기록했다. Task 6에서 `AdmissionPassVerifier.verify(token, eventId)`로 입장권을 확인하고 출처와 원천 역 ID로 행사 노선을 찾는다. 실제 좌석 재고와 결제 완료 뒤 입장 종료를 관제에 연결한다. Task 7에서 행사와 대기열 프록시를 붙이고 관제 식별자를 브라우저가 만든 해시와 직접 비교한다.

## T12 인프라와 배포

### Task 진행

| Task | 내용 | 구현 워커 | 검토 워커 | 상태 | 커밋 | 검토 보고서 | 대화 번호 |
|---|---|---|---|---|---|---|---|
| 1 | Azure Terraform | Codex gpt-6.2-sol | Claude Sonnet | 검토 1 반영 | `35af7be`, `7a8ee34`, `be0af56` | 검토 1: With fixes(ctx_a28694fc0f67), 반영 커밋 `be0af56` | 2026-11-29-T001 |
| 2 | 쿠버네티스 매니페스트 | Codex gpt-6.2-sol | 독립 검토 | 검토 2 반영 | `9d1ba10`, `b50fc11`, `28ad381` | 경로·수집·보안·Alloy 기동 수정 | 2026-11-29-T001 |
| 3 | 이미지 빌드와 Argo CD | Codex gpt-6.2-sol | 독립 검토 | 검토 3 반영 | `b59ab72` | 검토 3: With fixes, `fix(t12): 검토 3 반영 — Python 계측, 태그 갱신 재시도` | 2026-11-29-T001 |
| 4 | Vercel·Supabase 설정과 배포 안내 | Codex gpt-6.2-sol | – | 구현 완료, 검토 대기 | `ad450cd` | – | 2026-11-29-T001 |
| 5 | 실제 배포 | – | – | 2단계 사용자 확인 대기 | – | – | – |
### 검토 반영

| 커밋 | 반영한 지적 | 검토 보고서 |
|---|---|---|
| `521d5cb` | 마감 시 미입장 표와 관제 대기 정리, 첫 카탈로그 조회 전 503, 서명 실패 시 자리 보존, 같은 순번 재발급의 식별, HTTP 순번 경계 시험. | [최초 검토](/tmp/tourist-t08-review.U6nxrN/REVIEW.md) |
| `7ff5b97` | 입장 처리기와 독립적인 마감 확정, 새 JVM의 스냅샷 준비, 응답 유실 시 같은 입장권 재전송, 카탈로그 첫 조회의 블로킹·진단 개선. | [재검토](/tmp/t08-second-review.iReQwm/REVIEW.md) |
| `59a2cec` | 재개장 직후 마감 스냅샷만 가진 JVM에 새 번호표가 도착하면 503 뒤 다음 조회에서 순번을 반환한다. | [교차 JVM 지적](/tmp/t08-third-review.CzAiat/REVIEW.md), [해소 확인](/tmp/t08-fourth-review.QfJIjd/REVIEW.md) |

두 버전의 JVM을 섞어 배포할 때의 번호표 형식 호환은 초기 재검토에서 별도로 기록했다. 코드 검토 뒤 교통 특별 예매와 화면 연결, 사용자 직접 사용 승인이 남아 있다.

### 상담 없는 배포 리허설 (2026-11-30)

- `8dba295` 기준 전용 작업 트리에서 Argo CD가 읽는 릴리스, GHCR 빌드·태그, Vercel 빌드를 연결했다. booking-app·queue-app·collector·crowd와 공통 관측을 배포한다. 조율·독립 검토 및 사용자 직접 확인이 남았다.
- 운영 빌드에서 상담 UI·라우트를 제외했다. Project RAG는 같은 FastAPI 이미지에 있어 이번 배포에서 함께 제외하며 로컬 개발 경로와 별도 색인 워크플로는 유지했다. 공유 관리 JWT와 예약 이벤트, 대기열, 트래픽 생성은 기존 계약을 사용한다.
- 기존 숙소 결제 대사 조회를 관리자용 `GET /admin/payments`에 연결했다. [실행 명령과 운영 계정 확인표](../guides/deploy.md#상담-런타임-없는-릴리스-검사) · [리허설 증거](/tmp/tourist-release-task_461d07af559d/report.md) · [직접 확인 절차](/tmp/tourist-release-task_461d07af559d/approval.md)

## T09 트래픽 생성기

- 검토 1: No(Astra, ctx_1f81e2e5be91), 반영 커밋 `e2c1ee5`. [독립 검토 보고서](/tmp/t09-review.Ct2ClT/report.md)
- 목표는 실제·가상 대기 합계다. 조회 뒤 실제 방문자가 들어와도 Redis가 묶음 신청을 부족분으로 제한한다. 같은 호스트의 동일 대기열 포트는 작업 디렉터리, 관리 API 포트, 이전 상태 파일 설정에 관계없이 하나의 실행 잠금과 공개 계정 대기 기록을 공유한다.
- 기존 관제 시험의 가상 사용자 준비를 Redis로 바꾼 범위는 테스트 데이터 설정 한 곳이다. 공개 헤더를 신뢰하던 시험 요청을 제거하고 기존 수치 단언은 유지했다. 묶음 입장 시험에는 실제 발급 토큰을 공용 ES256 검증기로 확인하는 단언을 추가했다.
- 수정 전 Python에서 실제 대기 충족·혼합 대기·중복 프로세스 재현이 실패했고, Java에서 조회 뒤 실제 방문자가 늘면 목표를 넘기는 문제가 재현됐다. T08 병합 뒤 `./gradlew test` 122개, `uv run pytest -q` 29개와 하위 단언 29개, Ruff가 통과했다. 실제 Redis 연동에서 혼잡 목표 800명, 실제 순번 803→801, 중지 전후 누적 유입 835명 유지, 공개 계정 대기 300초를 확인했다.
- [재검토](/tmp/t08-t09-rereview/REVIEW.md)는 Yes로 판정했다. Minor 세 건을 반영했다. 상태 디렉터리는 실행 사용자 소유의 실제 디렉터리이며 권한은 `0700`이어야 한다. 같은 Redis에 서로 다른 포트로 접속하면 잠금이 나뉘므로 로컬 Redis 하나에 queue-app 하나를 쓰는 전제를 실행 안내에 넣었다. 기존 관제 계약 시험의 데이터 준비 예외를 [계획서](2026-11-29-t09-traffic.md#global-constraints)에 기록했다.
- T08 화면 연결과 카탈로그 수정을 `74cff02`에서 병합했다. 삭제 상태가 만료된 행사는 이전 목록을 가진 가상 대기 묶음도 거부한다. Java 122개, pytest 32개와 하위 단언 29개, Ruff, 타입 검사와 프런트엔드 97개·빌드가 통과했다. 로컬 Redis 점검에서 BUSY 800명, 중지 전후 누적 유입 836명 유지, 공개 계정 대기 300초를 확인했다. Task 5에서 가상 사용자 생성기 화면과 전체 대기 기준 목표를 연결한다.


### Task 진행

| Task | 내용 | 상태 | 커밋 | 검토 보고서 |
|---|---|---|---|---|
| 1 | 가상 대기 목표 유지, 내부 경로, 묶음 입장과 이탈 | 검토 통과 | `ba48334`, `4b7fc1b`, `ef222b6` | [Task 1 수정 재검토](/tmp/t09follow.axpqCn/review.md), [오픈 프리셋 재검토](/tmp/t09task2.vHMV3a/review.md) |
| 2 | 프리셋·세부 설정, 실행 관리, 5분 대기, 상태 복구 | 검토 통과 | `5c62bf6`, `5b84993`, `8dd1a17` | [최초 검토](/tmp/t09task2.vHMV3a/review.md), [상태 파일 소유권 지적](/tmp/t09state.2gdeAD/review.md), [소유권 재검토](/tmp/t09lock.QypqS6/review.md) |
| 3 | 실제 Redis와 생성기 연동 및 로컬 실행 안내 | 검토 통과 | `bd675c1`, `601d21c` | [로컬 실행·토큰 안내](/tmp/t09task3.4FHaYZ/review.md) |
| 4 | 좌석 구매·가상 결제·종료 후 취소 | T08 Task 6·T06 2단계 대기 | – | – |
| 5 | 관리 앱 연결과 사용자 직접 확인 | 대기 | – | – |

- Task 1에서 공개 요청의 봇 표시를 제거하고 내부 경로에 별도 인증을 적용했다. 오픈 프리셋은 0명 수락 뒤 다음 주기에 재시도한다. Task 2에서 운영 상한, 실행과 공개 계정 대기의 재시작 복구, 상태 파일의 프로세스 소유권을 적용했다. Task 3에서 수동 실행에 쓰는 세 토큰을 서로 다른 값으로 지정한다고 명시했다.
- 통합의 Important 2건은 묶음 서명 실패 시 Redis 발급 확정과 같은 순번을 재발급할 때 옛 번호표 수락이었다. `62a1ae6`에서 서명 성공 후 Redis를 갱신하고 대기 신청 때 받은 식별자로 교환을 검증했다. `b2c4db2`는 T08 마감과 교환 응답 유실 복구를 봇 경로에 연결했고, `d98ce93`은 묶음 관제 시험에 전용 Redis 행사를 사용한다. [통합 지적](/tmp/t09integ.FTcXge/REVIEW.md), [묶음 교환 재검토](/tmp/t09claims.0PVdLX/REVIEW.md)
- 최종 통합 독립 검토에서 Critical·Important·Minor는 각 0건이다. 로컬 실행에서 가상 대기 800명, 실제 대기 1명, 실제 순번 801→797, 중지 뒤 추가 유입 없음, 공개 계정 300초 대기와 1초 세부 설정 자동 종료를 확인했다. [최종 통합 검토](/tmp/t09final.jw7OaG/REVIEW.md), [로컬 실행 안내](../../crowd/README.md)

### 1단계 브랜치와 시험

통합 실행의 기준은 `feat/t09-traffic`이다. T08 대기열 화면과 재검토 반영은 `feat/t08-holiday-queue`의 `ec47e09`에서 가져왔다. 아래 표는 이전 1단계 통합 당시의 시험 기록이다. 확인용 `integ/t08-t09`는 당시 검토한 `228ba35`를 가리킨다.

| 확인한 브랜치와 커밋 | 포함 범위와 검토 | `./gradlew test` | `crowd uv run pytest -q` | `crowd uv run ruff check` |
|---|---|---|---|---|
| `feat/t08-holiday-queue` `59a2cec` | T08 Task 1~5와 마감·재개장·입장 재시도 반영. [최종 T08 재검토](/tmp/t08-fourth-review.QfJIjd/REVIEW.md) | 113개 통과, 캐시 결과 재확인 | 5개 통과 | 통과 |
| `feat/t09-traffic` 이동 전 `bd675c1` | T09 Task 1~3과 상태 파일 소유권. [Task 3 독립 검토](/tmp/t09task3.4FHaYZ/review.md)에서 확인한 세 토큰 설명 보완은 다음 통합 커밋에 반영됐다. | 111개 통과 | 25개와 하위 단언 27개 통과 | 통과 |
| `integ/t08-t09` `228ba35` | T08 `59a2cec`와 T09 묶음 서명·식별·마감·재시도·Redis 회귀 격리. [최종 통합 독립 검토](/tmp/t09final.jw7OaG/REVIEW.md) | 118개 통과 | 27개와 하위 단언 27개 통과 | 통과 |

시험은 JDK 21과 잠금 파일의 Python 의존성으로 실행했다. 화면 연결 뒤 사용자 직접 사용 승인을 받는다.
