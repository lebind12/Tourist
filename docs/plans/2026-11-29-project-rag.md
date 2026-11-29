---
title: Tourist 프로젝트 문서 검색과 웹 챗봇 구현 계획
date: 2026-11-29
updated: 2026-11-30
type: plan
area: [project, rag]
status: active
related: [docs/specs/2026-11-29-project-rag-design.md, docs/guides/development.md, docs/adr/0011-support-llm.md]
---

# Tourist 프로젝트 문서 검색과 웹 챗봇 구현 계획

> 구현 워커는 subagent-driven-development 절차와 아래 작업별 체크박스를 사용한다. 각 작업을 독립 검토한 뒤 다음 작업을 시작한다.

**목표** — 누구나 웹에서 프로젝트 문서를 검색하거나 자연어로 질문하고, 답변을 뒷받침하는 구절까지 읽을 수 있다.

**구조** — 기존 서비스 웹 앱의 `/project`에서 기존 FastAPI 앱에 추가할 `/project/*` API를 호출한다. 웹 요청과 GitHub Actions 색인 명령은 별도 프로세스로 실행하며, 같은 PostgreSQL의 전용 스키마를 사용한다. 출처는 DB에 저장한 현재 공개 문서에서만 제공한다.

**기술** — React, OpenAPI, MSW, FastAPI, Python 3.12, asyncpg, pgvector, Vertex AI. 모델 시작값은 저장소의 [ADR 0011](../adr/0011-support-llm.md)에 기록된 임베딩 모델과 생성 모델을 재사용한다. 실제 프로젝트에서의 호출 가능 여부는 통합 단계에서 확인한다.

**설계 근거** — [승인된 설계안](../specs/2026-11-29-project-rag-design.md) · [개발 절차](../guides/development.md)

## 목업 승인 이후 개발 순서

2026-11-30에 검색·채팅·출처 목업이 승인됐다. 기준 커밋은 `123df6b`이고 공개 API 형식은 [프로젝트 RAG 계약](../../contracts/project-rag.yaml)에 있다. 기존 React 화면, FastAPI 앱, 로컬 PostgreSQL을 사용한다. 임베딩과 색인 갱신은 같은 Python 패키지의 명령으로 실행한다.

| 순서 | 구현 후 확인할 결과 | 다음 작업이 사용하는 산출물 |
|---|---|---|
| 2. 문서 읽기 | 한 커밋의 ADR에서 결정 문단과 원본 버전을 뽑고 같은 커밋의 개발 일지를 대화별로 나눈다. | 공개 문서와 인용 가능한 절 목록 |
| 3. 색인 | 문서 하나를 수정하면 그 파일만 임베딩한다. 실패한 뒤 재실행하면 누락분이 반영된다. | PostgreSQL의 문단·벡터·마지막 성공 커밋 |
| 4. 검색 | 실제 검색 API로 문서를 찾고, 결과의 출처 URL로 같은 구절을 읽는다. | 검색 결과와 인용 링크 |
| 5. 답변 | 검색한 구절로 후속 질문에 답하고, 기록이 부족하면 확인 가능한 범위를 밝힌다. | 목업과 같은 형식의 채팅 응답 |
| 6. 연결 | 기본 브랜치 병합으로 색인을 갱신하고, 승인된 화면에서 실제 문서의 답변과 출처를 연다. | 직접 확인할 로컬 페이지와 실행 안내 |

작업 2부터 5까지는 외부 모델 키 없이 반복 검증한다. 문서와 DB는 실제 형식을 사용하고 모델 호출만 시험용 응답으로 대체한다. 작업 6에서 실제 모델과 문서로 검색 순위·인용을 검증한다.

## 공통 조건

- 공개 자료는 `docs/{planning,adr,specs,plans,guides,devlog,changes,experiments,troubleshooting}/`의 일반 Markdown 파일이다. 파일 목록·본문은 대상 커밋의 Git 트리에서 읽는다. 작업 폴더의 미커밋 파일, 심볼릭 링크, 대화 원문, 캡처는 수집하지 않는다.
- 검색과 채팅은 익명으로 이용한다. 대화는 탭 메모리에 두고 서버 로그에는 원문과 인증 정보를 남기지 않는다.
- 최초 적재 후에는 마지막 성공 커밋 기준으로 갱신한다. 변경 없는 문서의 버전과 인용 링크를 유지한다. 실행에 실패하면 이전 색인 전체를 계속 제공한다.
- 아래 숫자는 첫 버전의 설정 기본값이다. 검색 품질과 호출 수는 마지막 작업에서 실제 질문으로 확인한다.

## 검토 초점

| 사용자가 만나는 상황 | 동작을 증명할 작업 |
|---|---|
| 변경 기록 안에 상대 경로 이미지나 대화 링크가 있음 | 2·4. 설명만 남고 비공개 본문·이미지를 요청할 수 없다. |
| 색인 실패 후 여러 병합과 오래된 작업 재실행이 겹침 | 3·6. 최신 기본 브랜치에 수렴하고 검색 결과가 이전 버전으로 돌아가지 않는다. |
| 같은 제목이 반복되거나 예전 답변의 출처가 수정·삭제됨 | 2·4. 정확한 절, 변경 안내, 공개 종료 안내를 구분한다. |
| “그게 구현됐어?”라고 후속 질문하거나 설계 문서만 검색됨 | 5. 앞선 주제로 다시 검색하고 확인되지 않은 구현을 단정하지 않는다. |
| 생성 모델 오류, 근거 없는 출처 번호 또는 호출 한도 도달 | 1·5. 찾은 문서는 보존하고 잘못된 인용을 표시하지 않는다. |

## 작업 순서와 파일

각 작업에 적힌 파일이 변경 범위다. 테스트부터 작성해 명시한 명령에서 예상한 이유로 실패하는지 확인한 뒤 구현하고 같은 명령을 다시 실행한다. 커밋에는 해당 작업에서 변경한 파일만 경로로 지정한다. Python 명령은 `support/`, npm 명령은 `frontend/`에서 실행한다.

### 1. 검색·채팅·출처 계약과 목업 화면

**파일** — 생성 `contracts/project-rag.yaml`, `frontend/src/service/pages/ProjectPage.tsx`, `frontend/src/service/pages/ProjectSourcePage.tsx`, `frontend/src/mocks/handlers/project-rag.ts`, `frontend/tests/project-rag-contract.test.ts`. 수정 `frontend/src/service/routes.tsx`, `frontend/src/mocks/browser.ts`, `frontend/src/api/schema.d.ts`(자동 생성). 홈에서 프로젝트 페이지로 가는 링크도 등록한다.

**인터페이스** — 기존 클라이언트의 기본 경로는 `/api`다. 계약에는 다음 세 경로를 선언한다.

| 메서드와 경로 | 입력 | 응답 |
|---|---|---|
| POST /project/search | query | hits 배열. 각 항목은 id, title, heading, excerpt, url, kind, status |
| POST /project/chat | question, history 배열(role, text) | state(answered, insufficient, unavailable), statements 배열(text, sourceIds), hits. 생성 장애에도 검색이 성공했으면 hits를 담아 200 |
| GET /project/source | path, version, section | 200이면 title, sections 배열(id, heading, text). 버전 변경은 409와 latestUrl, 현재 공개 경로가 없으면 404 |

공통 오류는 잘못된 입력 422, 호출 한도 429(Retry-After), 검색 자체가 불가능한 경우 503이다. 빈 질문은 보내지 않는다. 채팅 답변의 sourceIds는 같은 응답의 hits에 있는 id를 가리킨다.

- [x] 목업 계약 시험을 쓴다. 검색 결과의 url을 열면 같은 절이 있고, 질문 두 번 후 두 번째 요청에 직전 대화가 있다. 빈 결과, 409, 404, 429, 생성 실패 시의 hits를 목업 사례로 둔다. `npm test -- project-rag-contract`에서 미등록 계약·핸들러로 실패를 확인한다.
- [x] 계약을 작성하고 `npm run contracts:types`로 타입을 생성한다. 핸들러를 등록하고 `/project`와 `/project/source?path=…&version=…&section=…`를 구현한다. 검색어 수정, 로딩, 인용 클릭, 새 탭에서 대화 초기화, 뒤늦게 도착한 응답 무시를 확인한다.
- [x] `npm run contracts:lint`, `npm test -- project-rag-contract`, `npm run typecheck` 통과 후 `VITE_USE_MOCK=true npm run dev`로 화면을 연다.
- [x] 2026-11-30 사용자 목업 승인. 서버 구현은 작업 2에서 시작한다.
- [x] 커밋 `feat: add project search and chat contract with mock pages`.

### 2. 공개 문서 읽기와 문단 분할

**파일** — `support/src/tourist_support/rag/documents.py`, `support/tests/test_rag_documents.py`, `support/pyproject.toml`, `support/uv.lock`. Markdown 구문 분석과 YAML 머리말 처리는 라이브러리를 사용한다.

**인터페이스** — `read_documents(repo: Path, commit: str, paths: list[str]) -> list[Document]`. Document는 path, version(해당 본문의 Git blob ID), source_commit, title, kind, status, sections를 가진다. Section은 id, heading, text다. 동일 제목은 발생 순서를 붙여 구분한다.

- [x] 임시 Git 저장소에 중복 제목, 번호 있는 일지, 코드 블록 속 제목, 누락된 머리말, 비공개 링크·이미지·심볼릭 링크를 넣는다. `uv run pytest -q tests/test_rag_documents.py`로 함수 부재를 확인한다.
- [x] 본문 제목 또는 파일명으로 제목을 보완한다. 일반 절과 일지의 대화 번호 경계를 유지하고 한 절이 1,200자를 넘으면 문단 경계, 단일 장문은 문자 경계에서 분할한다. 인용 가능한 조각마다 고유 section id를 부여한다. 링크·이미지는 설명 텍스트로, HTML은 실행되지 않는 평문으로 바꿔 색인과 뷰어가 같은 텍스트를 쓴다.
- [x] 위 시험에서 미커밋 변경이 섞이지 않고 동일 입력의 id가 일정하며, 제외 대상이 0건이고 모든 조각이 상한 이내인지 확인한다.
- [x] 커밋 `feat: read and section public project documents`.

### 3. 최초 적재와 원자적 증분 갱신

**파일** — 생성 `support/sql/project_rag.sql`, `support/src/tourist_support/rag/index.py`, `support/src/tourist_support/rag/models.py`, `support/tests/test_rag_index.py`. 의존성·잠금 파일에 asyncpg와 google-genai를 반영한다.

**인터페이스** — `python -m tourist_support.rag.index --repo PATH --ref REF [--full]`. 입력은 Git 저장소, 색인용 DB URL, Vertex 설정이다. `embed(texts: list[str], purpose: Literal["document","query"]) -> list[list[float]]`는 비동기로 실행한다. 임베딩은 gemini-embedding-001, asia-northeast3, 768차원으로 시작한다. 목적만 다르게 지정하고 모델·차원은 검색 측과 일치시킨다.

- [x] 실제 pgvector DB와 임시 Git 이력, 호출 입력을 기록하는 가짜 임베더로 전체 적재 → 한 파일 수정 → 이동·삭제 → 변경 없는 실행을 시험한다. `uv run pytest -q tests/test_rag_index.py`에서 미구현 실패를 확인한다.
- [x] 재실행 가능한 SQL에 project_rag.documents, chunks(vector(768)), index_state(성공 SHA, 모델·차원·분할 버전)를 정의한다. 경로와 (경로, section id)에 고유 제약을 둔다. 관리자 계정으로 스키마를 준비하고 웹 계정에는 읽기, 색인 계정에는 필요한 쓰기만 부여한다. 기존 로컬 DB 볼륨에도 같은 SQL을 직접 적용할 수 있게 한다.
- [x] DB 세션 advisory lock을 얻은 뒤 대상 ref를 확정한다. 기준이 없거나 조상이 아니거나 지문이 바뀌면 전체 적재한다. 그 외에는 두 트리의 경로 차이를 처리한다. 새 임베딩을 준비한 뒤 삭제·교체·체크포인트를 단일 트랜잭션에서 반영한다. 실패나 종료 시 연결이 닫히면 잠금도 풀린다. 조회 요청 하나는 같은 DB 스냅숏을 읽는다.
- [x] 같은 시험 명령으로 변경 없는 실행의 임베딩 호출 0회, 중간 실패 후 이전 SHA·검색 데이터 유지, 다음 성공 시 누락분 반영, 중복 0개를 확인한다. 전체 재생성 실패와 동시 실행도 시험한다.
- [x] 커밋 `feat: index project documents incrementally in pgvector`.

### 4. 하이브리드 검색과 현재 출처 열람

**파일** — 생성 `support/src/tourist_support/rag/search.py`, `support/src/tourist_support/rag/routes.py`, `support/tests/test_rag_search.py`. 수정 `support/src/tourist_support/app.py`.

**인터페이스** — `retrieve(query: str) -> list[Hit]`는 비동기 함수이며 작업 1의 Hit 계약을 반환한다. 출처 엔드포인트는 요청 경로를 DB 키로 조회한다. 파일 시스템은 열지 않는다.

- [x] 고정 임베딩과 실제 DB로 대기열 의역 질문, `ADR 0011`, 파일명, 중복 결과, 출처 버전 세 사례를 시험한다. `uv run pytest -q tests/test_rag_search.py`의 초기 실패를 확인한다.
- [x] 코사인 거리 상위 20개와 키워드 상위 20개를 구한다. 키워드는 한국어·점·숫자를 보존해 제목·절·본문·경로에서 대소문자 무관 부분 일치로 찾고, 파일명·ADR 번호의 정확 일치를 우선한다. ADR 번호는 파일명 접두부도 대조한다. 두 목록은 순위의 역수 합(각 목록에서 1/(60+순위))으로 결합하고 동일 조각을 합쳐 상위 6개를 반환한다. 정확한 문서 식별자 질의는 해당 문서의 첫 결과를 선두에 둔다.
- [x] 서버가 인코딩한 출처 URL을 만들고 작업 1의 버전별 응답을 구현한다. 같은 시험에서 ADR 0011이 첫 결과, 대기열 ADR이 상위 6개, 제외 경로가 404, 수정 전 링크가 409, 무관한 문서만 바뀐 경우 링크가 200인지 확인한다.
- [x] 실제 FastAPI 앱을 HTTP 시험 클라이언트로 호출한다. 작업 1의 OpenAPI 응답 스키마에 검색 200, 출처 200·404·409, 빈 검색어 422를 대조한다. 검색 결과 URL의 매개변수를 그대로 사용해 연 구절에서 응답의 발췌를 찾을 수 있어야 한다.
- [x] 커밋 `feat: serve hybrid document search and versioned citations`.

### 5. 후속 질문·인용·공개 호출 한도

**파일** — `support/src/tourist_support/rag/chat.py`, `support/src/tourist_support/rag/limits.py`, `support/tests/test_rag_chat.py` 생성. routes.py와 models.py에 계약과 모델 호출을 연결한다.

**인터페이스** — `answer(question: str, history: list[Turn]) -> ChatResponse`는 비동기 함수다. 입력의 이전 대화는 주제 파악에만 사용하고 현재 검색 결과로 각 주장의 출처를 다시 확인한다.

- [x] 가짜 모델로 후속 질문, 근거 없음, 구현 여부 질문에 설계만 있는 경우, 가짜 출처 번호, 모델 타임아웃, 문서 안의 지시문을 시험한다. `uv run pytest -q tests/test_rag_chat.py`의 초기 실패를 확인한다.
- [x] 단독 질문은 바로 검색하고, 후속 질문은 최근 대화로 독립된 검색문을 생성한 뒤 retrieve를 호출한다. 생성 기본값은 ADR 0011의 gemini-3.5-flash/global이다. 출처가 붙은 구조화된 주장만 렌더링한다. 번호가 범위 밖이거나 근거가 부족한 주장은 제외하고 남은 근거가 없으면 insufficient를 반환한다. 생성 장애는 unavailable과 이미 찾은 문서 목록을 반환한다.
- [x] 익명 검색·채팅 합산 분당 20회/IP, 질문 1~1,000자, 이전 발화 최대 6개·각 1,000자, 답변 출력 800토큰을 기본값으로 둔다. 생성은 질문당 최대 2회(후속 질문 재작성 1회 포함), 질의 임베딩 최대 1회다. 공유 Redis의 원자적 카운터로 모델 호출 전에 한도를 확인한다. 신뢰하는 프록시에서만 전달 IP를 채택한다. 작업 1의 422·429·503을 구현하고 한도 초과에는 Retry-After를 돌려준다.
- [x] 같은 시험에서 동시 21번째 요청의 429, 초과 입력의 422와 모델 호출 0회, 유효한 출처만 반환, 후속 질문에서 실제 검색한 주제를 검증한다. Redis 의존성과 uv.lock을 갱신한다.
- [x] 같은 HTTP 계약 시험을 채팅에 적용한다. 두 번째 질문의 history로 주제가 이어지고 모든 sourceIds가 같은 응답의 hits에 있어야 한다. 답변 생성만 실패하면 200·unavailable과 찾은 문서를 유지하고, 검색 자체가 실패하면 계약의 503 오류 본문을 반환한다.
- [x] 커밋 `feat: answer project questions with verified citations`.

### 6. 자동 갱신·실제 페이지 연결·사용자 확인

**파일** — 생성 `.github/workflows/project-rag-index.yml`, `docs/guides/project-rag.md`, `support/tests/test_rag_sync.py`. 수정 `.github/workflows/python.yml`, `frontend/vite.config.ts`, `frontend/vercel.json`, `frontend/tests/dev-routes.test.ts`, `frontend/tests/vercel-rewrites.test.ts`.

- [x] 임시 Git 원격에서 기본 브랜치 A → B(색인 실패) → C를 만들고 이전 이벤트를 재실행한다. `uv run pytest -q tests/test_rag_sync.py`에 최종 SHA=C와 변경 문서 집합을 단언한다. 프런트 라우팅 테스트에는 RAG→FastAPI, 기존 API→기존 서버를 추가해 초기 실패를 확인한다.
- [x] 기본 브랜치 push(현재 main)와 workflow_dispatch에 워크플로를 연결한다. docs 경로 필터 없이 누락된 변경을 따라잡는다. 전체 Git 이력을 받고 DB 잠금 획득 후 원격 기본 브랜치를 다시 fetch해 SHA를 고정한다. 이벤트의 오래된 SHA를 그대로 게시하지 않는다. 고정 concurrency 그룹, 실행 중 취소 끔, 수동 전체 재생성 입력을 둔다. 테스트 CI에서는 pgvector와 Redis 서비스를 붙이고 가짜 모델로 시험한다.
- [x] 실행 안내에 로컬 DB·Redis 시작과 스키마 적용, DB URL·Vertex 서버 인증, GitHub Actions에서 접근 가능한 DB와 색인 전용 비밀 설정, 초기 적재·재시도·전체 복구 명령을 기록한다. 브라우저 번들에 DB·모델 키를 넣지 않는다. 외부 배포 대상으로 실제 계정을 변경하는 작업은 배포 단계에서 수행한다.
- [x] Vite와 Vercel에서 /api/project 경로를 기존 포괄 API 규칙보다 앞에 둔다. 로컬은 FastAPI 8000번, 배포 설정은 프로젝트 API 호스트를 사용한다. API에는 /api 접두사를 제거한다. `uv run pytest -q`, `uv run ruff check .`, `npm run contracts:lint`, `npm test`, `npm run typecheck`, `npm run build` 전부 통과를 확인한다.
- [x] 실제 Vertex 자격 증명으로 최초 적재 후 `uv run uvicorn tourist_support.app:app --port 8000`와 `VITE_USE_MOCK=false npm run dev`를 실행한다. http://localhost:5173/project 에서 대기열 의역 검색, ADR 0011, 후속 질문, 근거 없는 질문, 출처 열람을 확인한다. 질문·기대 문서·실제 순위·인용 정확성·모델 호출 수를 남긴다. 명절 과부하 질문은 ADR 0008이 상위 6개에 있는지, 번호 검색은 ADR 0011이 첫 결과인지 확인한다. 각 답변의 주요 주장을 인용 절에서 직접 확인하고, 설계만 있는 사례에서 구현 완료를 단정하면 실패로 기록한다. 실제 모델 확인과 가짜 모델 CI 결과를 구별해 보고한다.
- [x] 로컬 실행 주소, 확인할 질문과 [실제 모델 검증 기록](../changes/2026-11-30-T012-project-rag.md)을 제공한다.
- [x] 2026-11-30 사용자가 실제 페이지를 확인하고 기본 브랜치 병합을 요청했다.
- [x] 커밋 `feat: connect project chatbot and automate index updates`.
