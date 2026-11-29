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

## 워커 첫 지시문

조율자는 구현·오류 분석·디버깅·독립 검토·인계 등 모든 역할에 같은 시작 규칙을 적용한다. 교체 워커와 하위 에이전트도 새로 띄울 때마다 적용한다.

1. 작업 목표, 역할, 허용 경로, 완료 근거를 담은 지시문을 파일에 쓴다. Orca가 요구하는 배치 정보(`Placement`)가 있으면 마지막 줄에 둔다.
2. 워커가 실행될 호스트의 Tourist 체크아웃에서 `sh scripts/orca/worker-brief.sh < task.txt > brief.txt`를 실행한다. 두 파일은 서로 다른 임시 경로를 쓴다. 스크립트가 없는 이전 worktree에서는 같은 호스트의 Tourist 기본 체크아웃에 있는 스크립트를 절대경로로 실행한다. 성공하면 첫 지시문에 워커가 직접 읽을 수 있는 스킬 절대경로와 작업 원문이 들어간다.
3. 감독하는 워커는 `orca orchestration worker-start --spec-file brief.txt`에 기존 배치·모델 옵션을 더한다. 기존 터미널을 채택할 때도 같은 파일을 쓴다. Task를 미리 만들 때는 `task-create --spec-file brief.txt`로 등록한 뒤 `worker-start --task`로 시작한다. 직접 인계하는 `orca agent launch`와 `orca worktree create --agent`에는 `--prompt "$(cat brief.txt)"`로 전문을 전달한다. 기존 에이전트에 새 작업을 인계할 때는 `orca orchestration send`의 `--body-file brief.txt`를 쓴다. 재시도는 Orca 복구 절차에 따라 같은 지시문을 재사용한다.
4. 워커는 첫 지시문의 파일을 읽고 배정된 작업에 해당하는 절차를 적용한다. 기능 개발은 `feature`, 원인 조사는 `investigation`, 버그 수정은 `bug-fix`를 따른다. 독립 검토는 [검토 절차](review.md)의 읽기 전용 범위를 지킨다. 결과 보고에 적용한 절차와 확인한 근거를 한 줄로 남긴다.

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
