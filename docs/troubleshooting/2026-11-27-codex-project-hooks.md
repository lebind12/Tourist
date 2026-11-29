---
title: Codex 워커에서 자동 대화 번호가 비어 있음
date: 2026-11-27
type: troubleshooting
area: [records, codex]
status: open
related: [docs/guides/records.md, docs/plans/2026-11-27-records-harness.md, task_5cf673c4f418]
---

## 증상

9단계 Orca Codex 워커가 시험 파일을 생성했다. 같은 세션의 `record.mjs current`는 종료 코드 0과 빈 줄을 반환했다. 시험 표식은 파일에서 확인됐지만 대화록과 훅 상태에서는 찾을 수 없었다.

## 원인

로컬 Codex CLI 0.167.0의 `hooks/list`는 프로젝트의 시작·도구 실행 전후·종료 훅을 모두 발견했다. 네 훅의 `enabled`는 true, `trustStatus`는 untrusted였다. 작업 폴더 자체는 trusted였다. 워커가 같은 신뢰 상태를 사용하는지는 승인 후 새 세션에서 검증한다.

## 시도

자동 훅을 시험하기 위해 워커는 수동 기록 명령을 호출하지 않았다. 실제 시험 파일과 기록 디렉터리를 대조한 뒤 로컬 Codex 앱 서버에서 훅 상태를 읽기 전용으로 조회했다.

## 해결

프로젝트 훅 승인을 요청했다. 승인 후 시작부터 새 Codex 세션으로 재검증한다.

## 재발 방지

새 프로필에서 실제 훅을 시험할 때 작업 폴더 신뢰와 프로젝트 훅 승인을 각각 확인한다. 검증 시 대화 번호, 기록된 프롬프트, 편집 귀속, 일지 누락 시 종료 연장을 같은 세션에서 대조한다.
