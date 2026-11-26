---
title: 개발 규칙
date: 2026-11-27
type: guide
area: [development]
status: accepted
related: [docs/guides/records.md, docs/guides/review.md]
---

# 개발 규칙

## 흐름

설계 문서(`docs/specs/`) 승인 → 구현 계획(`docs/plans/`) → Task별 구현 → Task별 독립 검토 → 다음 Task.

## 구현

- Task 사양과 구현 계획의 해당 Task 섹션만 수행한다. 다른 Task의 파일을 미리 만들지 않는다.
- 계획의 Interfaces 블록에 적힌 이름·시그니처를 그대로 쓴다.
- TDD: 실패 테스트 작성 → 실패 확인 → 최소 구현 → 통과 확인 → 커밋.
- 계획의 테스트 단언값을 바꾸지 않는다. 틀렸다고 판단되면 멈추고 조율 세션에 묻는다.
- 계획과 환경이 충돌하면 의도를 지키는 최소 변경으로 해결하고 결과 보고에 이유를 적는다.

## Git

- 작업은 기능 브랜치에서 한다. `main`에 직접 커밋하지 않는다.
- 커밋은 계획의 Commit 단계에서, 계획에 적힌 메시지로 한다. 커밋할 파일을 경로로 지정한다(`git add -A` 금지: 같은 작업 공간의 다른 세션 산출물이 섞인다).
- 푸시하지 않는다.

## 금지

- 레포 밖 전역 설정(`~/.claude`, `~/.codex`, `~/.gemini` 등) 변경.
- `docs/conversations/`, `.claude/state/` 직접 편집(훅·기록 명령만 쓴다).
- 문서에 결정 주체 표기([직접 결정], [제안] 등).
