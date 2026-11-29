# Tourist 상담 서버

[T10 로컬 기동과 사용자 확인 절차](../docs/guides/2026-11-29-t10-support-local.md)

Python 3.12와 uv, pgvector가 활성화된 PostgreSQL을 사용한다. Vertex 자격 증명은 서비스 계정 파일의 경로로 설정한다. `SUPPORT_MIGRATION_DATABASE_URL`에는 스키마 소유 계정, `SUPPORT_DATABASE_URL`에는 앱 계정의 접속 문자열을 지정한다.

```sh
cd support
export GOOGLE_APPLICATION_CREDENTIALS=/path/to/.service_account.json
uv sync
SUPPORT_VECTOR_SCHEMA=public uv run python -m tourist_support.migrate
uv run python -m tourist_support.regulation_cli load
SUPPORT_LOCAL_LAB=1 SUPPORT_TRACE_ORIGINS=http://127.0.0.1:5173 \
  uv run uvicorn tourist_support.app:app --host 127.0.0.1 --port 8082 --no-access-log
```

`migrate`에는 `SUPPORT_MIGRATION_DATABASE_URL` 또는 `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER` 네 값을 지정한다. 암호 인증이 필요한 경우 `PGPASSWORD` 등 PostgreSQL 인증 설정을 사용한다. 접속 설정이 빠지면 DB 연결을 시도하기 전에 종료한다. `regulation_cli generate`는 Vertex에서 기준 규정을 문서로 다시 생성한다. `load`는 기준값과 문서를 대조하고, 이미 적재한 버전이면 임베딩을 다시 요청하지 않는다.

## 배포 계약

1. Supabase 관리자가 pgvector를 `extensions`에 설치한 뒤 [bootstrap.sql](../deploy/supabase/bootstrap.sql)을 적용한다. 이 스크립트로 `tourist_migrator` 소유의 `support` 스키마와 데이터 접근 권한만 있는 `support_app`을 준비한다.
2. 스키마 적용 작업에서 `SUPPORT_MIGRATION_DATABASE_URL`을 `tourist_migrator` 접속 문자열로 설정하고 `python -m tourist_support.migrate`를 실행한다. 지원 이미지의 실행 명령으로 지정하면 기본 Uvicorn 진입점을 대체할 수 있다. 세션 풀러를 쓰면 사용자명은 `tourist_migrator.<project-ref>`이며 SSL 검증과 마운트한 CA를 사용한다. pgvector 스키마 기본값은 `extensions`다. 잠금을 얻는 데 2초를 넘기면 트랜잭션을 되돌리고 실패를 알린다. 실행 중인 트랜잭션이 끝난 뒤 명령을 다시 실행할 수 있다.
3. 마이그레이션 성공 뒤 지원 이미지에서 `python -m tourist_support.regulation_cli load`를 실행한다. `SUPPORT_DATABASE_URL`은 `support_app.<project-ref>`로 설정하고, `GOOGLE_APPLICATION_CREDENTIALS`에는 Vertex 서비스 계정 파일을 마운트한다. 같은 규정을 반복 적재하면 활성 버전과 행을 재사용한다. 규정을 변경할 때 다시 실행한다.
4. 앱에는 `support_app`의 `SUPPORT_DATABASE_URL`, `SUPPORT_DB_POOL_MAX=4`, `SUPPORT_BOOKING_URL=http://booking-app:8080`, 브라우저 출처를 쉼표로 구분한 `SUPPORT_SOCKET_ORIGINS`, `GOOGLE_APPLICATION_CREDENTIALS`를 전달한다. 등록된 값과 같은 SSL 검증·CA 설정을 쓴다. 운영에서는 `SUPPORT_LOCAL_LAB`과 `SUPPORT_BLOCKING_LLM`을 끈다.

`GET /health`는 프로세스 생존 확인으로 `200 {"status":"ok"}`를 반환한다. `GET /ready`는 전용 DB 연결에서 동의 테이블을 확인해 2초 안에 `200 {"status":"ready"}` 또는 `503 SUPPORT_UNAVAILABLE`을 반환한다. 동시에 들어온 요청은 확인 한 건을 공유한다. PostgreSQL은 조회가 잠금을 기다리는 시간까지 포함해 SQL을 1초로 제한한다. 응답을 잃은 연결은 공유 확인의 2.5초 기한에 폐기하고, 다음 요청이 새 연결을 연다.

앱 프로세스는 `SUPPORT_DB_POOL_MAX` 외에 준비 확인용 연결 한 개를 사용한다. Pod당 프로세스가 하나이고 `SUPPORT_DB_POOL_MAX=4`이면 Pod당 앱 연결 예산은 5개다. 롤링 배포의 전체 예산에는 동시에 실행되는 Pod를 모두 포함한다.

현재 [Kubernetes 매니페스트](../deploy/k8s/apps.yaml)는 두 프로브에 `/health`를 쓴다. T12에서 readiness를 `/ready`로 전환할 때는 `timeoutSeconds: 3`으로 시작해 kubelet에서 실제 HTTP 상태와 왕복 시간을 확인한다. Liveness는 `/health`를 사용한다. 선택한 Supavisor 세션 접속 경로에서 앱의 연결 수와 실제 PostgreSQL PID를 함께 확인한다. [T12 검증 조건](../docs/troubleshooting/2026-11-29-support-readiness-restart.md#t12-검증-조건)

로컬 Compose의 PostgreSQL healthcheck는 `pg_isready`로 DB 기동을 확인한다.

로컬 Compose의 기본 `tourist` DB는 PostgreSQL 초기화에서 스키마와 역할을 만든다. 저장소 루트에서 아래 명령으로 상담 서버 시작 전에 같은 마이그레이션 명령을 한 번 실행한다. 이후 `support_app` 접속 문자열을 사용해 규정을 적재하고 앱을 띄운다.

```sh
docker compose --env-file deploy/local/.env -f deploy/local/compose.yaml run --rm support-migrate
```

로컬 Compose는 `SUPPORT_VECTOR_SCHEMA=public`을 지정한다. 이전 안내로 만든 별도 `tourist_support` DB를 계속 쓰려면 `SUPPORT_MIGRATION_DATABASE_URL`과 `SUPPORT_DATABASE_URL`에 기존 테이블 소유 계정의 접속 문자열을 사용한다. pgvector가 `public`에 있는 기존 DB에서는 마이그레이션 명령에 `SUPPORT_VECTOR_SCHEMA=public`도 지정한다.

## 서비스·관리 앱 연결

예약 서버는 회원·관리자 로그인을 처리한다. `SUPPORT_BOOKING_URL`에 예약 서버 주소를 넣으면 상담 서버가 같은 서버에서 토큰 검증용 공개 키를 읽고 본인 예약을 조회한다.

`admin-owner`의 비밀번호는 예약 서버에 환경 변수 `TOURIST_ADMIN_OWNER_PASSWORD`로 전달한다. 값이 비어 있으면 운영자 로그인은 꺼진다. 관리자 로그인은 예약 서버 인스턴스마다 클라이언트 주소별로 60초에 8번까지 받는다. 한도를 넘으면 `429`와 `Retry-After`를 돌려준다.

프록시를 쓰는 배포에서는 `TOURIST_ADMIN_TRUSTED_PROXIES`에 실제 프록시의 IP 또는 CIDR을 쉼표로 구분해 지정한다. 기본값은 빈 목록이다. 예약 서버는 신뢰한 접속 주소에서 받은 단일 `X-Forwarded-For`를 오른쪽부터 읽고, 신뢰 범위 밖의 첫 주소를 클라이언트로 사용한다. 프록시가 실제 직전 주소를 헤더 끝에 추가하도록 유지하고, 신뢰 범위는 프록시가 사용하는 주소로만 제한한다. 예약 서버의 Spring 전달 헤더 자동 처리는 비활성화 상태로 둔다. [Envoy Gateway 클라이언트 IP 설정](https://gateway.envoyproxy.io/docs/tasks/traffic/client-traffic-policy/)

상담 서버를 8197 포트로 실행할 때 `SUPPORT_SOCKET_ORIGINS`에 프런트 주소 `http://127.0.0.1:5197`을 추가한다. 로컬 무로그인 실험실도 사용하려면 `SUPPORT_LOCAL_LAB=1`과 같은 주소의 `SUPPORT_TRACE_ORIGINS`를 함께 설정한다. 별도 터미널에서 작업 트리 루트 기준으로 프런트를 실행한다.

```sh
cd frontend
npm ci
VITE_USE_MOCK=false VITE_API_PROXY_TARGET=http://127.0.0.1:8188 \
  VITE_SUPPORT_PROXY_TARGET=http://127.0.0.1:8197 VITE_SUPPORT_LOCAL_LAB=true \
  npm run dev -- --host 127.0.0.1 --port 5197
```

서비스 앱 `http://127.0.0.1:5197/`에서 상담 위젯을 연다. 관리 앱 `/admin`에서 공개 계정 `admin-demo` / `tourist-demo`로 상담함·챗봇 지표·LLM 추적을 볼 수 있다. Vite는 상담 HTTP와 WebSocket을 상담 서버로 보내고, 로그인 등의 요청은 예약 서버로 보낸다. 배포 시에는 프록시에 같은 경로 라우팅을 구성한다.

질의 실험실은 `/admin/support-lab`에서 운영자 계정으로 사용한다. 개발 모드에서는 로그아웃한 상태에서 로컬 실험실에 바로 들어갈 수 있다. 서버는 루프백 접속과 허용된 출처를 확인한다. 질문을 실행하면 일곱 단계가 표시된다. 모델 호출 상자에서 응답의 생각 요약, 토큰 수와 종료 사유를 보고, 두 실행을 비교하거나 평가 문항 초안을 저장할 수 있다.

- 공개 관리자에게는 상담 추적의 질문·답변·프롬프트·도구 원문을 가린다.
- `OTEL_EXPORTER_OTLP_ENDPOINT` 또는 `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`를 설정하면 추적 ID와 단계 메타데이터를 내보낸다. 프로토콜 기본값은 `http/protobuf`다.
- 테스트는 별도 PostgreSQL 인스턴스에서 실행한다. `SUPPORT_TEST_DATABASE_URL`을 설정하면 통합 시험이 활성화된다. 배포 통합 시험은 임시 DB와 역할을 만들고 지우며, 규정 적재 시험은 시험 데이터베이스의 활성 규정을 바꾼다.

```sh
uv run pytest -q
uv run ruff check
```

### 연결 모드 브라우저 시험

예약 서버는 그대로 둔다. 별도의 pgvector 시험 데이터베이스를 `SUPPORT_DATABASE_URL`에 지정한 다음 상담 서버를 아래 프로필로 실행한다. 이 프로필은 규정 4.2를 반환하는 Vertex 대역을 쓰며, 시작할 때 시험 데이터베이스에 규정을 적재한다.

```sh
cd support
SUPPORT_VECTOR_SCHEMA=public uv run python -m tourist_support.migrate
SUPPORT_BOOKING_URL=http://127.0.0.1:8188 SUPPORT_SOCKET_ORIGINS=http://127.0.0.1:5298 \
  uv run uvicorn connected_support_app:app --app-dir tests --host 127.0.0.1 --port 8198
```

프런트의 상담 프록시를 8198로 바꾸고 5298에서 실행한다. 별도 터미널에서 `frontend`로 이동해 시험한다.

```sh
TOURIST_SUPPORT_CONNECTED_URL=http://127.0.0.1:5298 node --test e2e/connected-support.pw.mjs
```

### 숙소 예약 조회 동의 시연

상담에서 실제 숙소 예약을 요청하면 A2UI 1.0 Basic Catalog가 조회 목적과 항목을 표시한다. 동의 화면은 회원·상담·요청에 묶이며 5분 동안 유효하다. 새 질문을 보내거나 동의 화면을 닫거나 거절하면 이전 동의 화면에서 조회할 수 없다. 승인한 뒤에 예약 서버가 회원 본인의 예약번호·종류·상태·숙소명을 반환한다. 예약 취소·변경은 서비스의 예약 화면에서 처리한다.

로컬 시연에는 비어 있는 pgvector 데이터베이스를 쓴다. 예약·로그인 대역과 실제 상담 앱을 각각 실행한다. 상담 앱은 카운터를 제공하는 모델 대역으로 규정을 적재한다.

```sh
# support/에서 첫 번째 터미널
uv run uvicorn consent_demo:booking --app-dir tests --host 127.0.0.1 --port 8298 --no-access-log

# support/에서 두 번째 터미널. 두 DB URL은 같은 시연용 DB를 가리킨다.
SUPPORT_VECTOR_SCHEMA=public uv run python -m tourist_support.migrate
SUPPORT_BOOKING_URL=http://127.0.0.1:8298 SUPPORT_SOCKET_ORIGINS=http://127.0.0.1:5299 \
  uv run uvicorn consent_demo:support_app --app-dir tests --host 127.0.0.1 --port 8299 --no-access-log

# frontend/에서 세 번째 터미널
VITE_USE_MOCK=false VITE_API_PROXY_TARGET=http://127.0.0.1:8298 \
  VITE_SUPPORT_PROXY_TARGET=http://127.0.0.1:8299 npm run dev -- --host 127.0.0.1 --port 5299

# frontend/에서 브라우저 시험 및 캡처
TOURIST_CONSENT_CONNECTED_URL=http://127.0.0.1:5299 TOURIST_E2E_CAPTURES=/tmp/t10-a2ui-captures \
  node --test e2e/connected-consent.pw.mjs
```

로컬 서비스에서 상담 챗봇 → 문의하기 → 체험 계정으로 시작하기 → 내 예약 조회를 누른다. 일반 규정 질문은 같은 대화에서 이어서 할 수 있다.

## 상담 WebSocket

회원 또는 대화를 배정받은 상담원은 `POST /support/conversations/{id}/socket-ticket`에 접근 토큰을 보내 연결표를 발급받는다. 응답에는 `ticket`과 `expiresIn: 30`이 있다. 브라우저는 다음과 같이 연결표를 서브프로토콜로 전달한다.

```js
new WebSocket(
  "ws://127.0.0.1:8082/support/conversations/1042/socket?after=3",
  ["tourist.support.v1", ticket],
);
```

`SUPPORT_SOCKET_ORIGINS`에는 브라우저 출처를 쉼표로 구분해 지정한다. 서버는 `tourist.support.v1`만 선택하고, 사용한 연결표는 즉시 삭제한다. 새로 연결할 때는 먼저 REST로 상담 상태와 이력을 읽는다. 재연결할 때는 새 표와 마지막으로 받은 `revision`을 `after`에 넣어 빠진 이벤트를 이어 받는다. `after`를 생략하면 연결 이후 이벤트만 받는다. 메시지 전송은 기존 REST 요청을 사용한다.

## 평가와 이벤트 루프 지연

Vertex 평가 실행은 현재 적재된 규정 버전에 대해 기본 120문항을 채점한다. 예약 조회에는 고정된 본인 예약 대역을 쓴다. 답변 정확도와 검색 정확도의 분모는 다르다. 평가 결과와 각 문항의 추적은 PostgreSQL에 저장한다.

```sh
uv run python -m tourist_support.evaluation --output /tmp/tourist-support-evaluation.json
```

`GET /internal/metrics`에서 최근 1,200개 이벤트 루프 지연 표본의 최신값, p95, 최대값을 읽을 수 있다. T13 비교에서는 두 지원 서버를 시작한다. 동기 호출을 넣을 서버에만 `SUPPORT_ALLOW_BLOCKING_LLM=1`과 `SUPPORT_BLOCKING_LLM=1`을 적용한다. 두 서버의 `SUPPORT_DB_POOL_MAX`는 같은 값으로 두고, 50건의 요청이 모두 모델 호출을 대기할 수 있게 준비한다.

회원 접근 토큰을 `TOURIST_SUPPORT_LOAD_TOKEN` 환경 변수로 전달한 뒤 다음을 실행한다. 비교는 서버마다 새 상담 50건에 질문을 보내므로 실제 Vertex 프로필에서는 요금이 발생한다.

```sh
uv run python -m tourist_support.compare_loop \
  --async-url http://127.0.0.1:8082 --blocking-url http://127.0.0.1:8083
```
