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

스킬 로더가 없는 에이전트(dsh 등)는 작업에 맞는 `.agents/skills/<이름>/SKILL.md` 파일을 직접 읽는다. 아래 항목의 링크에서 각 파일을 열 수 있다.

- **일지 항목** — 결정이나 코드 변경이 있는 대화는 응답을 끝내기 전에 `docs/devlog/YYYY-MM-DD.md`에 `## <대화 번호>` 항목을 쓴다(제목 줄에는 대화 번호만 쓴다. 전후 비교 문서가 이 제목으로 링크한다): 요청 요약 / 한 일 / 결정과 이유 / 결과·다음 할 일 / 관련 문서·캡처.
- **ADR** ([`adr` 스킬](../../.agents/skills/adr/SKILL.md)) — 선택지가 둘 이상이고 되돌리기 비싼 결정. 사용자가 선택 이유를 이해할 수 있도록 세 가지를 반드시 넣는다(아래 "중요한 의사결정" 참고).
- **트러블슈팅** ([`troubleshoot` 스킬](../../.agents/skills/troubleshoot/SKILL.md)) — 버그·장애 해결: 증상 / 원인 / 시도(실패 포함) / 해결 / 재발 방지.
- **실험** ([`experiment` 스킬](../../.agents/skills/experiment/SKILL.md)) — 수치가 나오는 작업: 목적 / 조건 / 결과 / 해석.
- **수동 캡처** ([`capture` 스킬](../../.agents/skills/capture/SKILL.md)) — 자동 대상이 아닌 오래 걸리는 캡처(k6 등).

## 중요한 의사결정

ADR처럼 중요한 결정은 문서로 남길 때와 사용자에게 선택을 물을 때 모두 다음 세 가지를 갖춘다.

1. **다섯 살도 이해할 설명** — 전문 용어 없이 비유로, 무엇을 고르는 것이고 왜 중요한지 몇 문장으로.
2. **장단점 비교** — 선택지별 장점·단점·비용·되돌리기 난이도를 표로.
3. **시각화** — 선택지의 구조나 흐름 차이를 그림으로. D2를 Excalidraw 스타일로 쓴다([그림 작성 규칙](diagrams.md), [ADR 0001](../adr/0001-diagram-tool.md)). Mermaid는 쓰지 않는다.

## 형식

- 모든 문서 맨 위에 머리말: `title`, `date`, `type`, `area`, `status`, `related`.
- 결정 주체 표기([직접 결정], [제안] 등)를 넣지 않는다.
- 화면이 아닌 결과(테스트, API 응답, 로그)는 이미지가 아니라 텍스트로 남긴다.

## 에이전트별 기록 연결

처음 실행하기 전에 저장소 루트에서 `npm ci`로 기록 명령의 의존성을 설치한다.

| 에이전트 | 연결 | 시작과 종료 |
|---|---|---|
| Claude Code | 자동 · `.claude/settings.json` | 프로젝트 열 때 작업 폴더 신뢰를 승인한다. 일지가 누락되면 `Stop`이 한 번 더 응답을 이어 간다. |
| Codex | 자동 · `.codex/hooks.json` | 작업 폴더를 신뢰한 뒤 `/hooks`에서 Tourist 훅을 검토하고 승인한다. 일지가 누락되면 `Stop`이 한 번 더 응답을 이어 간다. |
| DeepSeek (dsh) | 규칙 기반 | [DeepSeek 기록](#deepseek-기록)의 명령으로 대화와 편집을 기록한다. |

### 대화 번호 조회

저장소 루트에서 `node scripts/records/record.mjs current`를 실행한다. Orca에서는 현재 워커에 연결된 대화 번호를 출력한다. Orca 밖에서는 열린 대화가 하나일 때 그 번호를 출력한다. 여러 후보가 있으면 `current --session <에이전트 세션 ID>`로 선택하거나, Stop이 일지 항목을 요청할 때 안내한 번호를 쓴다.

현재 Codex의 Bash 훅 입력에서 백그라운드 실행 표시를 확인할 수 없어, Codex는 도구 실행 전후 스냅숏으로 셸 변경을 기록한다.

### DeepSeek 기록

dsh의 Claude Code 훅 브리지는 실행 프로필에 지정한 `configPath`를 로드한다. `.claude/settings.json`을 연결하면 DeepSeek 작업이 Claude 대화로 기록되며 수동 기록과 겹칠 수 있다.

DeepSeek 작업은 저장소 루트에서 시작한다. `ORCA_AGENT_SESSION_ID`가 없는 Orca 터미널 워커에서는 `start`, `current`, `touch`, `end`에 모두 `--session "$DSH_SESSION_ID"`를 붙인다. Orca 밖에서도 같은 방식으로 세션 ID를 명시한다.

1. `node scripts/records/record.mjs start --agent dsh --tracks-edits`를 실행한다. 프롬프트 원문은 `--prompt-file <경로>`로 전달하거나 `--prompt-stdin`을 붙여 표준 입력으로 전달한다. 시작 명령이 출력한 번호는 대화가 열린 동안 `current`로 다시 확인할 수 있다.
2. 편집한 경로를 `node scripts/records/record.mjs touch <경로...>`로 기록한다. 셸에서 바꾼 파일도 포함한다.
3. 일지가 필요한 대화에서는 해당 번호로 항목을 쓴다. 응답 원문은 `node scripts/records/record.mjs end --response-file <경로>`로 전달한다. 종료 명령이 일지 누락을 알리면 해당 항목을 쓴 뒤 같은 종료 명령을 다시 실행한다.
