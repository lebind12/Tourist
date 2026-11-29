---
title: T10 상담 로컬 실행과 직접 확인
date: 2026-11-29
type: guide
area: [support, admin]
status: active
related: [2026-11-29-T081, docs/plans/2026-11-29-t10-support.md, docs/specs/2026-11-29-support-eval.md]
---

# T10 상담 로컬 실행과 직접 확인

이미 서버가 켜져 있으면 [직접 확인](#직접-확인)으로 이동한다.

| 열기 | 주소 |
| --- | --- |
| 서비스 상담 위젯 | [서비스 앱](http://127.0.0.1:5197/) 오른쪽 아래 **상담 챗봇** |
| 관리자 상담함·챗봇 지표·LLM 추적 | [관리 앱](http://127.0.0.1:5197/admin) |
| 질의 실험실 | [질의 실험실](http://127.0.0.1:5197/admin/support-lab) |
| 서버 상태 | [상담 8197](http://127.0.0.1:8197/health), [예약 8188](http://127.0.0.1:8188/actuator/health) |

## 로컬 서버 기동

JDK 21, Node.js 22, Python 3.12, uv와 pgvector가 있는 PostgreSQL을 준비한다. 각 서버에 필요한 환경 변수는 해당 터미널에서 내보낸다. 명령은 각각 별도 터미널에서 저장소 루트부터 실행한다.

1. 기존 로컬 인스턴스의 PostgreSQL을 다시 시작할 때는 `docker start tourist-t10-local-pg`를 실행한다. 호스트 포트는 `docker port tourist-t10-local-pg 5432/tcp`로 확인한다. 새 환경에서는 `deploy/local/.env.example`을 `deploy/local/.env`로 복사하고 PostgreSQL과 역할별 비밀번호 항목을 채운다. 아래 명령은 Compose의 `tourist` DB에 상담 스키마를 적용한다.

   ```sh
   docker compose --env-file deploy/local/.env -f deploy/local/compose.yaml up -d --wait postgres
   docker compose --env-file deploy/local/.env -f deploy/local/compose.yaml run --rm support-migrate
   ```

2. 예약 서버 터미널에 아래 환경 변수를 준비한다. 개발 서명 키가 없으면 `deploy/local/gen-jwt-key.sh t10-local`로 만든다. 운영자 계정 `admin-owner`를 사용하려면 예약 서버를 시작하기 전에 `TOURIST_ADMIN_OWNER_PASSWORD`를 현재 셸에 설정하고 내보낸다. Bash에서 값을 화면에 표시하지 않고 읽으려면 `IFS= read -rs TOURIST_ADMIN_OWNER_PASSWORD`를 실행한 뒤 `export TOURIST_ADMIN_OWNER_PASSWORD`를 실행한다. 값이 비어 있으면 운영자 로그인이 비활성화된다.

   | 환경 변수 | 용도 |
   | --- | --- |
   | `TOURIST_PG_PORT` | 예약 DB의 로컬 PostgreSQL 포트 |
   | `BOOKING_APP_PASSWORD`, `TOURIST_MIGRATOR_PASSWORD` | PostgreSQL 초기화 시 지정한 예약 앱·마이그레이션 비밀번호 |
   | `TOURIST_JWT_KID`, `TOURIST_JWT_PRIVATE_KEY_PATH` | 발급할 키 ID와 생성한 서명 키의 절대 경로 |
   | `TOURIST_AUTH_COOKIE_SECURE` | 로컬 HTTP에서는 `false`를 지정 |
   | `TOURIST_ADMIN_OWNER_PASSWORD` | 운영자 비밀번호 |
   | `TOURIST_ADMIN_TRUSTED_PROXIES` | 배포에서 실제 프록시 IP 또는 CIDR을 쉼표로 구분한 목록. 로컬 기본값은 빈 목록이다. |

   ```sh
   cd backend
   ./gradlew :booking-app:bootJar
   java -jar booking-app/build/libs/booking-app.jar --server.address=127.0.0.1 --server.port=8188
   ```

3. 상담 서버 터미널에 환경 변수를 준비한다. `GOOGLE_APPLICATION_CREDENTIALS`에는 로컬 Vertex 서비스 계정 파일 경로를, `SUPPORT_DATABASE_URL`에는 마이그레이션을 적용한 Compose DB의 `support_app` 접속 정보를 지정한다. 이전에 만들었던 별도 `tourist_support` DB를 계속 쓰면 기존 테이블 소유 계정의 접속 문자열을 `SUPPORT_DATABASE_URL`과 `SUPPORT_MIGRATION_DATABASE_URL` 양쪽에 설정한다. 이 DB의 pgvector가 `public`에 있으면 `SUPPORT_VECTOR_SCHEMA=public uv run python -m tourist_support.migrate`를 먼저 실행한다. 새 DB에는 `load`로 기준 규정을 적재한다. 같은 버전을 다시 적재하면 임베딩 요청을 건너뛴다. [상담 서버 배포 계약](../../support/README.md#배포-계약)

   | 환경 변수 | 용도 |
   | --- | --- |
   | `GOOGLE_APPLICATION_CREDENTIALS`, `SUPPORT_DATABASE_URL` | Vertex 키 파일 경로와 상담 DB 접속 정보 |
   | `SUPPORT_BOOKING_URL` | 예약 서버 주소와 토큰 서명 공개 키 조회 |
   | `SUPPORT_SOCKET_ORIGINS` | 위젯 WebSocket의 허용 브라우저 출처 |
   | `SUPPORT_LOCAL_LAB`, `SUPPORT_TRACE_ORIGINS` | 로그아웃한 상태에서 로컬 실험실을 열 때 사용하는 플래그와 허용 출처 |

   ```sh
   cd support
   uv sync
   uv run python -m tourist_support.regulation_cli load
   SUPPORT_BOOKING_URL=http://127.0.0.1:8188 \
     SUPPORT_SOCKET_ORIGINS=http://127.0.0.1:5197 \
     SUPPORT_LOCAL_LAB=1 SUPPORT_TRACE_ORIGINS=http://127.0.0.1:5197 \
     uv run uvicorn tourist_support.app:app --host 127.0.0.1 --port 8197 --no-access-log
   ```

4. 프런트 터미널에서 `VITE_USE_MOCK`으로 실제 연결 모드를 선택한다. `VITE_API_PROXY_TARGET`과 `VITE_SUPPORT_PROXY_TARGET`에 예약 서버와 상담 서버를 각각 연결한다. `VITE_SUPPORT_LOCAL_LAB`은 개발 중 로그아웃 상태에서도 로컬 실험실을 여는 옵션이다.

   ```sh
   cd frontend
   npm ci
   VITE_USE_MOCK=false VITE_API_PROXY_TARGET=http://127.0.0.1:8188 \
     VITE_SUPPORT_PROXY_TARGET=http://127.0.0.1:8197 VITE_SUPPORT_LOCAL_LAB=true \
     npm run dev -- --host 127.0.0.1 --port 5197 --strictPort
   ```

정상 기동 후 각 주소를 연다. `8197/health`의 `status`는 `ok`이고, `8188/actuator/health`는 `UP`이다. 직접 띄운 서버를 종료할 때는 프런트 5197, 상담 8197, 예약 8188 터미널에서 차례로 `Ctrl+C`를 누른다. PostgreSQL도 종료하려면 해당 환경에 맞는 명령을 사용한다. 이 명령은 저장된 평가와 추적을 보존한다.

```sh
# 기존 T10 전용 인스턴스
docker stop tourist-t10-local-pg

# Compose로 별도 기동한 인스턴스
docker compose --env-file deploy/local/.env -f deploy/local/compose.yaml stop postgres
```

## 직접 확인

### 서비스 상담 위젯에서 질문하기

[서비스 앱](http://127.0.0.1:5197/)에서 **상담 챗봇**과 **문의하기**를 누르고 체험 계정으로 로그인한다.

| 입력할 질문 | 확인할 결과 |
| --- | --- |
| 설 열차표 취소하면 수수료 있어요? | 규정 4.2가 붙는다. 출발 2일 전 23:59까지 무료, 출발 1일 전부터 출발 직전까지 10%, 출발 시각부터 20%다. |
| 장바구니에 객실을 담으면 객실이 확정되나요? | 규정 7.1이 붙는다. 장바구니에 담을 때는 객실과 좌석을 잡지 않으며 예약 시작 때 홀드한다. |
| 장바구니에 담은 뒤 가격이 변하면 어떻게 보여요? | 규정 7.2가 붙는다. 담았을 때 가격과 현재 가격을 함께 표시한다고 안내한다. |
| 서울 오늘 밤 날씨 알려 주세요. | 상담 규정에서 답을 찾지 못했다는 안내를 확인한다. **상담원 연결**을 누르면 상담원에게 인계된다. |

본인 계정에 확정된 숙소 예약이 있으면 **내 예약 조회**를 누른다. 예약 카드를 연 뒤 **취소 확인 화면으로**에서 예약 번호가 같은지 확인한다. 확인 화면에 들어가면 이 시나리오는 끝난다.

관리 앱에서 공개 계정으로 로그인한다. 로그인 화면에 채워진 공개 아이디와 비밀번호로 로그인할 수 있다. 상담함에서 인계된 번호를 열고 **배정받기**, **답장 보내기**, **해결로 표시**를 차례로 누른다. 위젯에서 답장과 해결 상태가 도착하는지 확인한다.

### 질의 실험실에서 답변 추적하기

[관리 앱](http://127.0.0.1:5197/admin)에 `admin-owner`로 로그인하고 **질의 실험실**을 연다. 로컬 실험실을 켠 환경에서는 로그아웃한 상태로 [실험실 주소](http://127.0.0.1:5197/admin/support-lab)를 열어도 된다.

1. 설 열차표 수수료 질문을 넣고 **질문 실행**을 누른다. 결과의 추적 ID를 확인한다.
2. **조항 검색**을 펼쳐 규정 번호와 검색 순위를 확인한다. **프롬프트 조립**에서 검색 조항이 포함된 `finalPrompt`를 연다.
3. **모델 호출**에서 모델명, 토큰 수, 종료 사유를 확인한다. 모델이 생각 요약을 제공하면 **모델이 제공한 생각 요약**을 펼칠 수 있다. 제공하지 않은 실행에는 빈 상태 안내가 나온다.
4. 단계별 지연 막대와 각 단계의 시간을 확인한다. **근거 검증**과 **최종 답변**에서 어떤 인용을 사용했는지 확인한다.

### 공개 계정의 권한 확인

공개 계정으로 로그인하면 **질의 실험실** 메뉴가 사라지고 실험실 주소를 열면 상담함으로 이동한다. 서버 응답까지 확인하려면 로그인한 관리 앱 탭의 브라우저 개발자 도구 콘솔에서 아래 요청을 한 번 실행한다. 콘솔에는 상태 코드와 오류 코드만 표시된다.

```js
const { session } = JSON.parse(sessionStorage.getItem("tourist-admin-session"));
const response = await fetch("/api/admin/support-lab/runs", {
  method: "POST",
  headers: { Authorization: `Bearer ${session.accessToken}`, "Content-Type": "application/json" },
  body: JSON.stringify({ question: "상담원 연결해 주세요." }),
});
console.log(response.status, (await response.json()).code);
```

기대 결과는 `403 LAB_ACCESS_REQUIRED`다. 공개 계정은 상담함·지표·LLM 추적에서 가려진 정보와 단계 요약을 볼 수 있다.

## 평가 결과 확인과 재실행

챗봇 지표에서 저장된 120문항 평가와 실사용 싫어요 비율을 확인한다. 현재 저장한 평가의 검색은 95/95, 답변은 115/120이다. 규정 적재나 코드가 달라져 새 평가가 필요하면 상담 서버와 같은 DB 및 Vertex 환경을 준비하고 실행한다. 120문항 실행에는 실제 Vertex 호출이 발생한다. 결과는 DB에 저장되며 JSON의 `vertexCalls`에서 생성 및 임베딩 요청 수를 확인할 수 있다.

```sh
cd support
uv run python -m tourist_support.evaluation --output /tmp/tourist-support-evaluation.json
```

[전후 비교와 실험실 캡처](../changes/2026-11-29-T081-t10-support-inbox.md) · [평가 결과와 추적 ID](../specs/2026-11-29-support-eval.md)
