---
title: 독립 검토 절차
date: 2026-11-27
type: guide
area: [review]
status: accepted
related: [docs/guides/roles.md]
---

# 독립 검토 절차

## 언제

- 구현 Task 하나가 완료 보고되면, 다음 Task를 시작하기 전에.
- 기능 브랜치를 `main`에 합치기 전에 브랜치 전체를 한 번 더.

## 어떻게

1. 조율 세션이 `requesting-code-review` 스킬의 `code-reviewer.md` 템플릿을 채운다.
   - DESCRIPTION: Task에서 만든 것
   - PLAN_OR_REQUIREMENTS: 계획 파일의 해당 Task 섹션과 설계 문서
   - BASE_SHA / HEAD_SHA: Task 시작 전·후 커밋
2. 검토 워커를 [roles.md](roles.md)의 검토 순서로 띄운다.
3. 검토 워커는 읽기 전용이다. 작업 트리, 인덱스, HEAD를 바꾸지 않는다.
4. 결과는 Critical / Important / Minor와 판정(Ready to merge: Yes | No | With fixes)으로 보고한다.

## 반영

- Critical, Important는 같은 구현 워커에게 수정으로 보낸다. 수정 후 해당 범위를 다시 검토한다.
- Minor는 기록해 두고 판단에 따라 반영한다.
- 구현 워커는 `receiving-code-review` 스킬에 따라 피드백을 검증하고, 틀린 지적은 근거와 함께 반박한다.
