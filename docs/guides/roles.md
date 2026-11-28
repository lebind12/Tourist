---
title: 세션 역할과 에이전트 순서
date: 2026-11-27
type: guide
area: [orchestration]
status: accepted
related: [docs/guides/review.md, docs/guides/development.md]
---

# 세션 역할과 에이전트 순서

## 역할

| 역할 | 담당 | 하는 일 |
|---|---|---|
| 조율 | 사용자와 대화 중인 세션(모델 무관) | 기획, 설계, 계획, Orca 워커 배정, 결과 확인, 다음 작업 지시, 최종 검증 |
| 구현 | Orca 구현 워커 | Task 사양대로 코드·테스트 작성, 커밋, 구현 기록 |
| 검토 | Orca 검토 워커 | Task 완료 후 읽기 전용 독립 검토 (`requesting-code-review` 템플릿) |

- 조율 세션은 코드를 직접 구현하지 않는다.
- 별도 기록 담당은 없다. 모든 세션이 자기 기록을 남긴다 ([records.md](records.md)).

## 구현 워커 순서

1. GPT Sol 6.2 — `--agent codex --model gpt-6.2-sol`
2. Gemini Hydrogen — `--agent antigravity --model gemini-4-hydrogen-high`
3. DeepSeek — `--agent dsh` (모델은 dsh 프로필 설정, 터미널 워커)

## 검토 워커 순서

1. Claude Sonnet — `--agent claude --model claude-sonnet-5-5` (2026-11-28부터. 이전에는 Claude Opus 5.5)
2. GPT Astra 6.2 (high) — `--agent codex --model gpt-6.2-astra --effort high`. Sonnet이 크레딧 한도에 닿으면 진행 중이던 검토를 그대로 인계한다(같은 범위·같은 보고서 형식, 이전 보고서 경로 전달).
3. Gemini Neon — `--agent antigravity --model gemini-4-neon-high`

## 다음 순위로 넘기는 기준

- 크레딧 소진, 429/`RESOURCE_EXHAUSTED`가 한 Task에서 3번 이상 또는 그로 인한 중단.
- 구현은 Task별 시간 예산 초과: 진행 중(최근 15분 안에 파일 변경·테스트 진전)이면 50% 한 번 연장, 15분 무변화 또는 연장 초과면 실패.
- 넘길 때는 같은 작업 공간의 부분 결과를 이어받게 한다.
- 일반 오류는 순위를 바꾸지 않고 같은 워커에게 수정을 보낸다.
