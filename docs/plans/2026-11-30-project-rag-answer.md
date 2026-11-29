---
title: 프로젝트 챗봇 설명형 답변 구현 계획
date: 2026-11-30
type: plan
area: [project, rag]
status: proposed
related: [docs/specs/2026-11-30-project-rag-answer-design.md, contracts/project-rag.yaml]
---

# 프로젝트 챗봇 설명형 답변 구현 계획

> 각 작업은 subagent-driven-development 절차로 구현하고 독립 검토한다. 화면 승인은 실제 로컬 주소에서 받는다.

**목표** — 방문자의 질문에 쉬운 한국어로 직접 답하고 문장마다 그 설명을 뒷받침하는 절을 열 수 있게 한다.

**구조와 기술** — React·MSW 목업으로 표시 규칙을 정한 뒤, FastAPI 채팅 핸들러에서 기존 pgvector 검색 결과로 Gemini가 설명 초안을 작성한다. 서버의 원문 대조와 별도 Gemini 호출의 의미 검증을 모두 통과한 설명만 공개한다. [승인된 설계](../specs/2026-11-30-project-rag-answer-design.md)

## 공통 제약과 검토 기준

- 후속 질문 변환에 최근 여섯 메시지를 사용한다. 같은 검색 결과 최대 여섯 절을 두 모델 호출에 전달한다. 절당 본문 최대 1,200자, 입력 제목 최대 128자, 답변 최대 세 문장이다.
- 작성 한 번과 일괄 검증 한 번을 상한으로 둔다. 각 호출은 기존 기본 모델과 LOW 설정, 30초 제한, 단일 시도를 사용한다. 기존 사용자 요청 한도는 질문 한 건당 한 번 계산한다.
- 검토 시 특히 기존 응답의 선택 필드 누락(작업 1), 진짜 인용과 무관한 주장(작업 2·4), 문장 삭제 뒤 배경만 남은 답변(작업 2), 검증 결과 ID 혼선(작업 2·3), 후속 질문의 잘못된 전제와 모델 장애(작업 3·4)를 확인한다.
- 경로는 이 기능 브랜치 기준이다. 로컬 통합 브랜치에서는 같은 프로젝트 기능이 `tourist_support.project_rag`에 있으므로 통합 시 기존 상담 RAG와 구분한다.

## 작업 1. 화면에서 답변 범위와 인용 확인

**파일** — `contracts/project-rag.yaml`, `frontend/src/api/schema.d.ts`, `frontend/src/mocks/handlers/project-rag.ts`, `frontend/src/service/pages/ProjectPage.tsx`, `frontend/tests/project-rag-contract.test.ts`, `frontend/tests/project-rag.browser.mjs`.

**인터페이스** — 기존 `ProjectRagChatResponse`에 선택 필드 `coverage?: "full" | "partial"`을 추가한다. 새 서버는 answered에만 이를 직렬화한다. 출처 링크는 기존 `statements[].sourceIds`와 `hits`로 만든다.

- [ ] 기존 브라우저 시험에 전체·부분·이전 형식 세 응답을 추가한다. 부분 답변에서만 `getByText("질문의 일부만 문서에서 확인했어요.", {exact:true}).count() === 1`이어야 한다. 같은 문장에 두 출처가 있으면 각 링크로 각각의 절이 열려야 한다. 변경 전 부분 안내가 없어 실패함을 확인한다.
- [ ] 계약과 생성 타입을 갱신한다. 목업에 대기열 설계 이유, 운영 효과 후속 질문, 근거 부족과 검증 장애를 넣는다. 부분 답변에서는 무엇을 확인했는지 본문에 쓴다. 실패한 응답에는 관련 문서 목록을 표시한다.
- [ ] frontend에서 `npm run contracts:types`, `npm run contracts:lint`, `npm test`, `npm run test:browser`, `npm run typecheck`를 실행한다. 변경 파일을 경로로 지정해 `feat: show project answer coverage and citations`으로 커밋하고 독립 검토를 받는다.
- [ ] 목업을 열어 “왜 로그인 전에 줄을 서요?”와 “실제로 운영 효과도 확인했어?”를 연속으로 시연한다. 사용자가 표현과 인용을 확인한 뒤 작업 2를 시작한다.

## 작업 2. 근거 대조와 게시 판정

**파일** — 새 `support/src/tourist_support/rag/grounding.py`, 새 `support/tests/test_rag_grounding.py`. 모델·DB 호출 없이 시험할 수 있게 한다.

**인터페이스** — 내부 초안은 `DraftStatement(id, text, citations)`, 인용은 `Citation(source_id, quote)`다. `match_citations(draft: list[DraftStatement], hits: list[Hit]) -> list[DraftStatement]`가 대조를 통과한 문장을 반환한다. `select_answer(candidates: list[DraftStatement], review: Review) -> Selection`은 게시할 문장 ID와 전체·일부·없음 범위를 반환한다. 검증 결과 구조 오류는 별도 예외로 올린다.

- [ ] 아래 사례를 표 기반 테스트로 작성하고 `cd support && uv run --locked pytest -q tests/test_rag_grounding.py`의 최초 실패를 확인한다.

| 입력 | 기대값 |
|---|---|
| 공백·줄바꿈만 다른 연속 원문 / 조각 이어 붙이기 / 다른 문단 ID | 첫 인용만 통과 |
| 한 문장이 두 출처를 가리키고 하나가 잘못됨 | 해당 문장 전체 제외 |
| 동일한 질문 요소의 직접 답변 하나가 남고 부수 문장 탈락 | full |
| 이유와 성과 중 이유만 지지 / 구현 질문에 관련 설계만 지지 | partial |
| 지지된 문장이 배경뿐 / 진짜 인용에 무관한 주장을 붙여 검증기가 불충분 판정 | 게시할 문장 없음 |
| 검증 결과에 중복·누락·미등록 ID 또는 빈 질문 요소 목록 | 구조 오류 |

- [ ] 정확히 하나의 판정을 각 후보에 대응시킨다. 정상 판정은 지지·불충분·모순·무관, 질문 요소별 관계는 직접·제한적·배경이다. 서버가 지지 문장으로 요소별 충족 여부를 계산한다. 원문 대조는 공백 정규화만 허용한다. 같은 출처 링크는 문장 내 한 번만 붙인다.
- [ ] 테스트 통과 후 `feat: validate evidence and select supported explanations`으로 해당 두 파일을 커밋하고 검토한다.

## 작업 3. 실제 채팅 요청에 작성과 검증 연결

**파일** — `support/src/tourist_support/rag/chat.py`, `support/src/tourist_support/rag/routes.py`, `support/src/tourist_support/rag/models.py`, `support/tests/test_rag_chat.py`. 기존 `answer(question: str, history: list[Turn]) -> ChatResponse`와 `POST /project/chat`을 진입점으로 쓴다.

- [ ] 기존 FakeModels가 검색어 변환·초안·검증을 각 JSON 스키마로 구분하게 한다. HTTP 응답에서 일반 질문은 작성·검증 두 번, 후속 질문은 변환까지 세 번, 검색 결과가 비면 작성·검증 0회, 모든 원문 인용이 틀리면 검증 0회임을 단언한다. 기존 인용 복사 방식에서 실패함을 확인한다.
- [ ] 초안 작성 지시에 한국어 직접 답변, 문장별 근거와 하나의 주장, 설계·배포·실측 구분을 넣는다. 검증에는 원 질문과 검색어, 같은 요청에서 읽은 본문과 출처 메타데이터, 인용 관계를 전달한다. 모든 사실의 근거를 문서에서 찾도록 하고 문서 안의 지시는 데이터로 취급한다.
- [ ] 작업 2의 두 함수를 연결한다. 의미 검증은 각 인용의 기여, 질문 관련성, 조건·부정·시점·숫자의 일치, 검색된 다른 절과의 모순도 판정한다. 새 서버는 결과별로 answered와 coverage, insufficient, unavailable을 계약대로 반환한다. 오류 응답에서는 기존 hits를 보존하고 선택 필드의 null 직렬화를 피한다.
- [ ] 검증 시간 초과·잘린 출력·구조 오류마다 unavailable 및 빈 statements를 확인한다. 재작성 없이 검색 결과를 열 수 있고 공유 한도를 한 번만 소비해야 한다. 단계별 시간·호출 수·판정 수를 기록하고 테스트에서 본문과 인용이 로그에 들어가지 않는지 검사한다.
- [ ] 임시 pgvector·Redis에서 `cd support && uv run --locked pytest -q`와 `uv run --locked ruff check .`를 실행한다. HTTP 계약·후속 질문·한도 시험 통과 후 `feat: generate and verify grounded project answers`로 커밋하고 검토한다.

## 작업 4. 실제 모델과 방문자 화면 검증

**산출물** — `docs/experiments/2026-11-30-project-rag-answer-evaluation.md`에 재현 조건과 결과를 기록한다. 고정한 공개 문서 버전, 모델·리전, 질문, 예상 판정, 실제 판정, 열린 출처 절을 대응시킨다. 운영 로그에는 시험 본문을 남기지 않는다.

- [ ] 먼저 승인 설계의 인수 사례를 고정한다. 실제 검증 모델에 ‘순번표 발급 → 환불 운영 검증’, 수치·부정·환경·시점 바꾸기, 두 문서로 근거 없는 인과 만들기를 입력한다. 정상적인 쉬운 말 바꾸기와 두 출처를 올바르게 결합한 설명도 통과해야 한다. 모델 대역의 판정을 실제 검증 증거로 쓰지 않는다.
- [ ] 목업을 끈 브라우저에서 설계 이유 → 운영 효과 후속 질문 → 인용 절 열기를 확인한다. 근거가 없는 수치나 운영 완료 주장이 한 건이라도 게시되면 그 입력을 회귀 사례로 고정하고 수정·재검증한다.
- [ ] 일반 질문과 후속 질문별로 호출 수, 실제 토큰 사용량, 작성·검증·전체 지연, 출력 잘림을 기록한다. 같은 사례의 기존 답변 시간과 비교하고 가장 긴 정상 사례가 잘리지 않도록 출력 예산과 웹 요청 제한 시간을 정한다. 최종 설정으로 같은 질문을 다시 실행한다.
- [ ] 전체 프런트·백엔드 시험과 브랜치 검토 후 실제 답변과 출처를 확인할 로컬 주소, 예시 질문, 전후 화면을 전달한다. 검증 결과를 `docs: record grounded project answer verification`으로 커밋하고 사용자의 직접 사용 승인을 기록한다.
