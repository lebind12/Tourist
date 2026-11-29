---
title: 상담 준비 요청이 PostgreSQL 세션을 쌓는 문제
date: 2026-11-29
type: troubleshooting
area: [support, deployment]
status: resolved
related: [2026-11-29-T086, docs/troubleshooting/2026-11-29-support-readiness-deadline.md, support/tests/test_deployment.py]
---

# 상담 준비 요청이 PostgreSQL 세션을 쌓는 문제

순차 재시작, 응답을 잃은 연결의 교체, 유휴 연결의 종료 기한은 [후속 종료·복구 기록](2026-11-29-support-readiness-restart.md)에 있다.

## 증상

공용 연결 네 개를 점유하고 `support.pending_lookup`에 배타 잠금을 걸었다. `/ready`는 2초 안에 503을 반환했다. 잠금을 유지하며 세 요청씩 두 묶음을 시간 초과시키고 두 묶음을 조기 취소하자, PostgreSQL은 앱 세션을 5개, 6개, 7개, 8개로 보고했다. Pod당 연결 예산은 5개다.

## 원인

시간 초과와 취소가 전용 연결을 즉시 폐기해 앱의 풀 슬롯을 비웠다. PostgreSQL에는 잠금을 기다리던 쿼리가 남았다. 다음 요청이 빈 슬롯에 새 연결을 열 때마다 대기 중인 서버 세션이 늘었다.

## 재현

`762906c` 고정본에서 전용 풀이 0개를 보고할 때도 `pg_stat_activity`에 잠금 대기 세션이 최대 네 개 남았다. 마지막 HTTP 요청을 취소하고 4초 뒤에도 네 세션 모두 같은 테이블을 기다렸다. 공용 연결 네 개를 포함해 총 8개였고 잠금 해제 뒤 5개로 돌아왔다.

## 해결

동시에 들어온 `/ready` 요청은 전용 풀의 DB 확인 한 건을 함께 기다린다. 각 HTTP 요청은 1.9초를 예산으로 사용한다. 시간 초과나 조기 취소 뒤에도 진행 중인 DB 확인에 전용 슬롯 한 개를 유지한다. DB 확인은 쿼리 실행과 연결 반환이 끝나면 완료된다.

격리 PostgreSQL에서 잠금 중 반복 요청과 취소를 포함한 네 묶음의 관측 최대값은 모두 5개였다. 타임아웃 요청은 모두 2초 안에 503을 받았다. 정상 상태와 잠금 해제 뒤에는 공용 연결 네 개를 사용 중인 상태에서 200을 받았다.

## 재발 방지

`support/tests/test_deployment.py`는 요청 중과 요청 묶음 직후에 `pg_stat_activity`를 읽는다. DB 응답이 지연된 경우에는 HTTP 기한, 연결 재사용, 장애 해제 뒤 200도 확인한다.
