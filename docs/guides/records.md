---
title: 기록 규칙
date: 2026-11-27
type: guide
area: [records]
status: accepted
related: [docs/specs/2026-11-27-records-harness-design.md, docs/plans/2026-11-27-records-harness.md]
---

# 기록 규칙

Tourist의 기획·설계·구현 기록은 모두 `docs/`에 남긴다. 이 기록은 포트폴리오 자료이자 3번 프로젝트(면접관용 RAG 챗봇)의 원천 데이터다. 상세 설계는 [기록 하네스 설계](../specs/2026-11-27-records-harness-design.md).

## 단위

- 기록 단위는 대화 한 번(요청 하나와 그 응답)이고, 대화 번호 `YYYY-MM-DD-T###`로 원문·일지·전후 비교·캡처를 잇는다.
- 모든 개발 세션(조율, 구현, 검토)이 자기 대화를 기록한다. 별도 기록 담당은 없다.

## 자동으로 남는 것

- 프롬프트·응답 원문: `docs/conversations/YYYY-MM-DD.md` (비밀값은 `[REDACTED]`로 가려짐)
- 코드가 바뀐 대화의 전후 캡처: `docs/assets/captures/YYYY-MM-DD/T###/`, 비교 문서 `docs/changes/`

## 직접 쓰는 것

- **일지 항목** — 결정이나 코드 변경이 있는 대화는 응답을 끝내기 전에 `docs/devlog/YYYY-MM-DD.md`에 `## <대화 번호>` 항목을 쓴다: 요청 요약 / 한 일 / 결정과 이유 / 결과·다음 할 일 / 관련 문서·캡처.
- **ADR** (`adr` 스킬) — 선택지가 둘 이상이고 되돌리기 비싼 결정.
- **트러블슈팅** (`troubleshoot` 스킬) — 버그·장애 해결: 증상 / 원인 / 시도(실패 포함) / 해결 / 재발 방지.
- **실험** (`experiment` 스킬) — 수치가 나오는 작업: 목적 / 조건 / 결과 / 해석.
- **수동 캡처** (`capture` 스킬) — 자동 대상이 아닌 오래 걸리는 캡처(k6 등).

## 형식

- 모든 문서 맨 위에 머리말: `title`, `date`, `type`, `area`, `status`, `related`.
- 결정 주체 표기([직접 결정], [제안] 등)를 넣지 않는다.
- 화면이 아닌 결과(테스트, API 응답, 로그)는 이미지가 아니라 텍스트로 남긴다.

## 아직 구현 중

- Codex·Antigravity·DeepSeek 세션의 자동 기록(공용 기록 명령과 에이전트별 훅)은 구현 예정이다. 그 전까지 구현 워커는 일지 항목을 직접 쓴다.
