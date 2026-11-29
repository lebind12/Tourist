---
title: 프로젝트 문서 검색·채팅 실행 안내
date: 2026-11-30
type: guide
area: [project-rag]
status: accepted
related: [contracts/project-rag.yaml, support/sql/project_rag.sql]
---

# 프로젝트 문서 검색·채팅 실행 안내

## 로컬 실행

저장소 루트에서 `deploy/local/.env.example`을 참고해 `deploy/local/.env`를 준비한다. PostgreSQL과 Redis를 띄우고 관리 계정으로 스키마를 적용한다.

```sh
docker compose --env-file deploy/local/.env -f deploy/local/compose.yaml up -d --wait postgres redis
docker compose --env-file deploy/local/.env -f deploy/local/compose.yaml exec -T postgres \
  psql -v ON_ERROR_STOP=1 -U postgres -d tourist < support/sql/project_rag.sql
```

관리자는 두 로그인 계정을 만들어 같은 DB에 접속하도록 설정한다. 이미 있는 계정에는 해당 역할만 부여한다. 로컬에서 새 계정을 만들 때는 관리자의 대화형 `psql`에서 다음을 실행한다.

```sql
CREATE ROLE project_rag_index_login LOGIN;
CREATE ROLE project_rag_web_login LOGIN;
GRANT tourist_project_rag_index TO project_rag_index_login;
GRANT tourist_project_rag_web TO project_rag_web_login;
\password project_rag_index_login
\password project_rag_web_login
```

| 서버 환경 변수 | 로그인에 부여할 역할 |
|---|---|
| `PROJECT_RAG_INDEX_DATABASE_URL` | `tourist_project_rag_index` |
| `PROJECT_RAG_WEB_DATABASE_URL` | `tourist_project_rag_web` |

색인 연결에는 PostgreSQL 직접 연결이나 세션 풀을 사용한다. 색인기는 문서를 읽고 임베딩을 생성하는 동안 같은 DB 세션에서 잠금을 유지한다. 웹 서버에는 `PROJECT_RAG_REDIS_URL`도 설정한다. 로컬 기본값으로 실행한 Redis의 주소는 `redis://127.0.0.1:6379/0`이다.

색인과 웹 서버에 `GOOGLE_CLOUD_PROJECT` 및 Vertex AI API를 호출할 수 있는 서버 인증을 설정한다. 로컬에서는 `gcloud auth application-default login`으로 인증하거나 `GOOGLE_APPLICATION_CREDENTIALS`에 ADC 파일 경로를 지정한다. 두 프로세스에서 같은 임베딩 모델을 사용한다. 기본값은 `gemini-embedding-001`과 `asia-northeast3`이며 `PROJECT_RAG_EMBEDDING_MODEL`, `PROJECT_RAG_EMBEDDING_LOCATION`으로 설정할 수 있다. [Vertex 권한 안내](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/access-control)

루트에서 초기 적재와 API 시작을 순서대로 실행한다. 색인은 지정한 커밋에서 문서를 읽는다. 로컬 수정도 검색하려면 해당 문서가 커밋에 포함되어 있어야 한다.

```sh
cd support
uv run --locked python -m tourist_support.project_rag.index --repo .. --ref HEAD
uv run --locked uvicorn tourist_support.app:app --host 127.0.0.1 --port 8197
```

별도 터미널에서 저장소 루트 기준으로 화면을 실행한다.

```sh
cd frontend
npm ci
VITE_USE_MOCK=false npm run dev
```

[localhost:5173/project](http://localhost:5173/project)에서 `ADR 0011` 검색, `연휴에 사람이 몰리면 어떻게 처리해?`와 후속 질문, 검색 결과의 출처 열기를 확인한다. Vite는 `/api/project` 아래 요청의 `/api`를 떼고 `VITE_SUPPORT_PROXY_TARGET`으로 보낸다. 기본 상담 서버 주소는 `http://127.0.0.1:8197`이다. 프로젝트 API에만 다른 주소를 쓰려면 `VITE_PROJECT_RAG_PROXY_TARGET`을 설정한다. 프록시 주소나 목업 설정이 바뀌면 Vite를 다시 시작한다. DB·Redis·Vertex 설정이 바뀌면 FastAPI를 다시 시작한다. DB URL과 Vertex 인증은 서버 환경에만 둔다.

## 기본 브랜치 자동 갱신

색인 작업은 GitHub Actions의 `project-rag-main` 환경을 사용한다. 이 환경의 배포 규칙에는 `main` 브랜치 한 개만 허용한다. 스키마를 먼저 적용하고, 러너에서 색인 DB에 접속할 수 있도록 네트워크와 TLS를 설정한다. [GitHub 환경 설정](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)

| 구분 | 이름 | 값 |
|---|---|---|
| Actions secret | `PROJECT_RAG_INDEX_DATABASE_URL` | 색인 전용 로그인으로 연결하는 DB URL |
| Actions variable | `GOOGLE_CLOUD_PROJECT` | Vertex AI API가 활성화된 프로젝트 ID |
| `project-rag-main` 환경 secret | `PROJECT_RAG_VERTEX_CREDENTIALS_JSON` | Google Cloud 서비스 계정 키 JSON 전체 |
| 선택 Actions variables | `PROJECT_RAG_EMBEDDING_MODEL`, `PROJECT_RAG_EMBEDDING_LOCATION` | 웹 서버와 일치하는 임베딩 설정 |

색인용 서비스 계정에는 대상 Google Cloud 프로젝트에서 Vertex 임베딩 호출에 필요한 권한(`aiplatform.endpoints.predict`)만 부여한다. JSON 키는 이 서비스 계정의 모든 권한으로 인증할 수 있는 장기 자격 증명이다. GitHub에서는 `project-rag-main` 환경 secret으로만 보관하고, 키 내용을 저장소·로그·아티팩트에 남기지 않는다. 인증 액션이 러너에 임시 자격 증명 파일을 만들고 작업이 끝날 때 삭제한다. 비공개 저장소를 가져오는 데는 GitHub의 읽기 토큰을 사용한다. [인증 액션 설정](https://github.com/google-github-actions/auth#service-account-key-json)

Google Cloud는 키를 90일마다 교체하고 유출이 의심되면 즉시 교체할 것을 권장한다. 정기 교체 시 같은 서비스 계정의 새 키로 환경 secret을 갱신한 뒤 `main`에서 `full`을 켜고 수동 색인을 실행한다. Vertex 임베딩이 실제로 호출되고 색인이 성공했는지 확인한 다음 이전 키를 비활성화한다. 다른 사용처까지 정상 동작을 확인한 뒤 이전 키를 삭제한다. 유출이 의심되는 키는 즉시 비활성화한다. [서비스 계정 키 교체](https://docs.cloud.google.com/iam/docs/key-rotation)

기본 브랜치 push마다 색인하며 기본 브랜치에서 수동 실행할 수도 있다. 워크플로는 실행 시작 시 원격 기본 브랜치에서 색인 코드를 체크아웃한다. 색인기는 DB 잠금을 얻은 뒤 기본 브랜치를 다시 가져와 대상 커밋을 확정하고, 마지막 성공 커밋에서 바뀐 문서를 반영한다.

체크아웃한 커밋과 대상 커밋 사이에 색인기·문서 파서·모델 코드, Python 의존성 또는 DB 스키마가 바뀌면 임베딩이나 DB 갱신 전에 `Index runtime changed` 오류로 종료한다. 문서만 바뀐 경우에는 바로 이어서 처리한다. 이 비교는 `--remote`로 갱신할 때 적용한다. 로컬에서는 `--ref <SHA>`로 원하는 커밋을 색인할 수 있다.

- **실패 재시도** — 실패한 실행을 다시 실행하거나 Actions의 `project-rag-index`에서 기본 브랜치를 골라 `full`을 끈 채 실행한다. `Index runtime changed` 오류가 있거나 이전 워크플로 정의로 만들어진 실행이라면 기본 브랜치에서 새 수동 실행을 시작한다. 스키마가 바뀌었다면 대상 DB에 먼저 적용한다.
- **전체 복구** — 기본 브랜치에서 `full`을 켜고 실행한다. 로컬에서는 `support/`에서 `uv run --locked python -m tourist_support.project_rag.index --repo .. --ref HEAD --full`을 실행한다.
- **배포 시 프록시** — `frontend/vercel.mjs`는 기존 `TOURIST_API_HOST`로 요청을 보낸다. API Gateway의 `/project` 경로는 상담 FastAPI 서비스에 연결된다. 해당 서비스에 프로젝트 검색용 DB·Redis·Vertex 환경을 설정한다.

Python CI는 pgvector와 Redis에서 모델 대역으로 시험한다. 로컬에서도 테스트용 DB의 관리자 URL과 Redis URL을 `PROJECT_RAG_TEST_DATABASE_URL`, `PROJECT_RAG_TEST_REDIS_URL`에 지정한 뒤 `support/`에서 `uv run --locked pytest -q`를 실행할 수 있다.
