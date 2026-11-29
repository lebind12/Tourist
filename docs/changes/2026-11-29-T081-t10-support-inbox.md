---
title: T10 상담함 연결 전후와 질의 실험실
date: 2026-11-29
type: change
area: [support, admin]
status: active
related: [2026-11-29-T081, docs/plans/2026-11-29-t10-support.md, docs/guides/2026-11-29-t10-support-local.md]
---

# T10 상담함 연결 전후와 질의 실험실

[2026-11-29-T081](../devlog/2026-11-29.md#2026-11-29-t081)에서 실제 서버에 연결된 상담함과 운영자 질의 실험실을 사용자 확인용으로 기록했다.

## 전후 캡처

Chromium 1,440×1,000에서 같은 공개 계정으로 로그인했다. 두 화면은 같은 예약 API 8188과 상담 API 8197을 사용하도록 설정한 Vite 5299에서 열었다. 연결 전은 `9e3220c`, 연결 후는 `48009ab`의 프런트다. 각 회차에 새 브라우저 세션을 사용했다.

| 연결 전 | 연결 후 |
| --- | --- |
| ![연결 전 상담함 목록 조회 오류](../assets/captures/2026-11-29/T081/manual/t10-support-inbox/before/inbox.png) | ![연결 후 실제 상담함과 빈 목록 안내](../assets/captures/2026-11-29/T081/manual/t10-support-inbox/after/inbox.png) |
| [실행 기록](../assets/captures/2026-11-29/T081/manual/t10-support-inbox/before/t10-support-inbox.txt) · [메타데이터](../assets/captures/2026-11-29/T081/manual/t10-support-inbox/before/meta.json) | [실행 기록](../assets/captures/2026-11-29/T081/manual/t10-support-inbox/after/t10-support-inbox.txt) · [메타데이터](../assets/captures/2026-11-29/T081/manual/t10-support-inbox/after/meta.json) |

캡처 메타데이터의 `commit`은 명령을 실행한 작업 트리를 가리킨다. 각 프런트 소스의 커밋은 실행 기록에 적었다.

## 달라진 점

- 연결 전 Vite는 상담함 목록 요청을 예약 API에 보냈다. 브라우저에서 `GET /api/admin/support/conversations`가 404로 응답했고 상담함에 재시도 안내가 표시됐다.
- 연결 후 Vite는 목록 요청을 상담 API에 보냈다. 같은 요청이 200으로 응답했고 실제 목록 건수와 빈 목록 안내가 표시됐다. 캡처 당시 접수된 대화는 0건이었다.

## 질의 실험실 추가 캡처

연결 후 브라우저에서 5197의 로컬 질의 실험실을 열고 질문을 하나씩 실행했다. 각 질문에 임베딩 1회와 생성 1회가 발생했다. 아래 화면은 답변별로 다른 단계를 펼친 상태다.

| 확인한 장면 | 결과 | 추적 ID |
| --- | --- | --- |
| [명절 열차표 수수료와 모델 호출](../assets/captures/2026-11-29/T081/manual/t10-support-inbox/after/support-lab-live-model.png) | 규정 4.2와 구간별 수수료가 표시됐다. 입력·출력 토큰과 호출 시간이 표시됐고 모델이 제공한 생각 요약은 없었다. | `090db634-a72e-437e-ac3e-567e6a6966b4` |
| [날씨 질문과 근거 검증](../assets/captures/2026-11-29/T081/manual/t10-support-inbox/after/support-lab-live-grounding.png) | 규정에서 찾지 못했다는 답변과 상담원 연결 제안이 표시됐다. | `4ada49e6-c85a-45d7-9a8e-9762d9a3f028` |
| [장바구니 질문과 조항 검색](../assets/captures/2026-11-29/T081/manual/t10-support-inbox/after/support-lab-live-search.png) | 규정 7.1이 검색 1위였고 답변의 근거로 표시됐다. | `ba073a72-d829-46a9-8b7f-a702770ed572` |

운영자 계정으로 저장된 명절 질문 추적을 열었다. **프롬프트 조립**에 `finalPrompt`와 규정 4.2가 표시됐다. 공개 계정으로 같은 실험실 API에 요청했을 때 `403 LAB_ACCESS_REQUIRED`가 반환됐다.

[로컬 실행과 직접 확인](../guides/2026-11-29-t10-support-local.md)
