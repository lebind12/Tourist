---
title: 상담 준비 확인의 종료와 연결 복구
date: 2026-11-29
type: troubleshooting
area: [support, deployment]
status: resolved
related: [2026-11-29-T088, docs/troubleshooting/2026-11-29-support-readiness-sessions.md, support/tests/test_deployment.py]
---

# 상담 준비 확인의 종료와 연결 복구

## 증상

- PostgreSQL 17.12에서 공용 연결 네 개를 사용하고 동의 테이블을 배타 잠금했다. `7c86c4c`의 첫 앱은 1.904초에 503을 반환하고 종료했다. 4초 뒤에도 준비 PID 72가 잠금을 기다렸다. 순차로 시작한 두 번째 앱의 연결과 합쳐 서버 세션이 6개였다.
- 예열한 첫 연결의 DB 응답만 루프백 프록시에서 막았다. 같은 주소의 새 연결 세 개는 동의 테이블을 조회했다. 준비 요청 세 건은 각각 약 1.9초에 시간 초과했다. 첫 연결의 응답을 다시 전달하자 성공했다.
- 준비 확인을 마친 직후 격리 DB를 일시 중지했다. 3초가 지나도 유휴 준비 풀을 닫지 못했다. DB를 재개하자 종료가 끝났다.

## 원인

HTTP 기한과 공유 DB 확인의 수명이 분리돼 있었다. PostgreSQL 쿼리와 공유 확인에는 자체 기한이 없었다. 잠금 중 소켓을 강제로 닫아도 PostgreSQL의 잠금 대기가 끝날 때까지 서버 세션이 남았다. 응답을 잃은 연결에서는 다음 요청도 같은 확인을 기다렸다. 유휴 연결의 정상 종료에도 기한이 없었다.

## 시도

독립 검토의 세 재현을 `git archive 7c86c4c`와 이 작업 전용 PostgreSQL 컨테이너에서 다시 실행했다. 같은 조건을 자동 회귀 시험에 옮겨 세 가지 실패를 확인했다. 새 연결이 성공해도 준비 상태가 돌아오지 않았고, 유휴 앱 종료는 3초 제한에 걸렸다. 조기 요청 취소 후 순차로 앱을 재시작하자 다시 6개 세션이 관측됐다.

## 해결

준비 확인은 전용 연결 한 개를 재사용한다. 함께 대기하는 HTTP 요청마다 1.9초 기한을 적용한다. 새 연결을 여는 데 1초, 공유 확인 전체에 2.5초를 배정한다. 응답이 오지 않으면 전용 연결을 폐기해 후속 요청이 새 연결로 확인한다.

한 SQL 메시지 안에서 `SET LOCAL statement_timeout = '1s'`를 적용한 뒤 동의 테이블을 조회한다. PostgreSQL이 잠금 대기를 포함해 조회를 중단하고 트랜잭션이 끝나면 설정이 해제된다. [PostgreSQL 17 클라이언트 설정](https://www.postgresql.org/docs/17/runtime-config-client.html)

종료가 시작되면 준비 확인을 새로 시작하지 않는다. 진행 중인 확인이 있으면 자체 기한까지 완료를 기다린다. 전용 연결과 공용 풀에는 각각 1초의 정상 종료 기한을 둔다. 종료 기한을 넘기면 asyncpg가 로컬 연결을 강제로 닫는다.

종료와 동시에 확인을 호출하는 시험에서는 두 호출이 같은 PostgreSQL PID를 사용했다. 한 호출을 취소해도 다른 호출은 대기를 계속했다. 종료가 시작된 뒤 추가 호출은 즉시 실패했고, 잠금을 풀자 기존 호출은 성공했다. 종료 직후 앱 세션은 0개였다.

깨끗한 격리 DB에서 실행한 전체 시험 292개가 통과했다. `pg_stat_activity`를 25ms 간격으로 읽어 순차 재시작과 반복 실패·취소에서 각각 최대 5개를 관측했다. 잠금을 유지한 두 앱의 종료 직후 남은 세션은 모두 0개였다. PostgreSQL 로그의 `canceling statement due to statement timeout`도 확인했다. 첫 연결을 계속 차단한 시험에서 1.901초에 503을 받고 첫 실패 요청 시작 후 2.536초에 새 연결로 200을 받았다. 유휴 전용 연결과 공용 풀의 종료는 PostgreSQL 컨테이너를 실제로 일시 중지한 상태에서 2.068초에 끝났다.

## 재발 방지

`support/tests/test_deployment.py`는 HTTP 상태·기한, 실제 PostgreSQL 세션, 종료 시간을 확인한다. 격리 PostgreSQL에서 `SUPPORT_TEST_DATABASE_URL`을 지정하고 `cd support && uv run pytest -s -q tests/test_deployment.py`를 실행한다.

### T12 검증 조건

- Pod 경로에서 `/health` 200, `/ready` 200·503·복구 200, DB 장애 중 Pod 준비 상태와 복구까지 측정한다. ASGI의 2초 계약과 kubelet의 왕복 기한을 모두 기록한다. Readiness의 `timeoutSeconds`는 3초로 시작한다. Pod 종료 유예에는 앱 요청 배출 시간과 DB 자원 정리 예산을 포함한다. DB 정리 예산은 공유 확인 2.5초와 두 종료 기한 1초씩을 합친 4.5초다. [Kubernetes 프로브 설정](https://kubernetes.io/docs/concepts/workloads/pods/probes/)
- 적용할 Supavisor 세션 접속 경로에서 실제 앱 역할로 시험한다. 전용 시험 역할이나 트래픽을 격리한 단일 Pod에서 공용 연결 네 개를 사용한다. 잠금, 순차 재시작, 첫 연결의 응답 유실, DB 응답 중단을 재현한다. PostgreSQL의 `pg_stat_activity`에서 PID와 `wait_event_type`을 확인하고 풀러의 클라이언트 연결 수도 확인한다. 풀러가 유지하는 백엔드와 앱 연결의 수명을 따로 기록한다. 롤링 배포에서는 구·신 Pod의 연결 예산을 모두 포함한다. [Supavisor 연결과 풀 크기](https://supabase.com/kb/troubleshooting/supavisor-and-connection-terminology-explained-9pr_ZO)
- TCP 종료 전달까지 끊기는 장애에서는 로컬 폐기 시점과 DB 세션 제거 시점이 달라질 수 있다. 풀러의 연결 정리와 PostgreSQL의 연결 감지 기한을 실제 경로에서 확인한다. 이번 시험은 직접 연결과 DB 응답을 막는 루프백 프록시에서 실행했다.
