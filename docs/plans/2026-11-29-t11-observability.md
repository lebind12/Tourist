---
title: T11 관측 구현 계획
date: 2026-11-29
type: plan
area: [infra, observability]
status: active
related: [docs/plans/2026-11-27-tourist-roadmap.md, docs/adr/0013-infra-deploy.md, docs/adr/0014-load-tests.md, docs/guides/prerequisites.md]
---

# T11 관측 Implementation Plan

**Goal:** 모든 서버(booking-app, queue-app, support, collector)의 추적·지표·로그를 OpenTelemetry로 모아 Grafana Cloud(도쿄 OTLP)로 보내고, 대시보드 다섯 개(숙소 보호, 대기열, Kafka 지연, 상담 루프 지연, 결제 대사)를 코드로 관리한다.

**Architecture:** [ADR 0013](../adr/0013-infra-deploy.md) 관측 결정. Java는 OpenTelemetry Java 에이전트(코드 변경 없이 실행 인자), Python은 자동 계측. 로컬은 Compose의 수집기(OpenTelemetry Collector 또는 Grafana Alloy)가 받아 Grafana Cloud로 전달하고, 배포(T12)는 클러스터 안 Alloy가 같은 설정으로 전달한다. 서비스 이름은 서버마다(`booking-app`, `queue-app`, `support`, `collector`), 공통 `service.namespace=tourist`. 접속 값은 저장소 루트 `/.env`의 표준 변수 `OTEL_EXPORTER_OTLP_*`(2026-11-29 시험 전송 HTTP 200).

## 범위와 단계
- **1단계(지금)**: Task 1~3 — 로컬 수집기, 에이전트·실행 스크립트, 대시보드 코드. **기능 모듈 코드는 수정하지 않는다**(다른 워커들이 작업 중). 각 서버의 추적 속성(Kafka 추적 ID 전파, 사용자 정의 지표 이름)은 해당 기능 계획이 넣고, 이 계획은 이름 규칙 문서를 제공한다.
- **2단계(기능 계획 병합 뒤)**: Task 4 — 대시보드를 실제 지표 이름에 맞추고 로컬에서 데이터가 보이는지 확인.

## Global Constraints
- 브랜치 `feat/t11-observability`(기준 `main`). 경로 지정 커밋, `git add -A` 금지, 푸시 금지, 하네스·루트 package.json 무변경, `.gitignore`는 추가만.
- **편집 범위(1단계)**: `deploy/local/**`(추가만, Compose에 수집기 서비스), `deploy/observability/**`(새), `scripts`가 아닌 `deploy/local/run-*.sh`(새), `docs/guides/observability.md`(새). `backend/**`, `support/**`, `frontend/**`, `collector/**`는 수정하지 않는다.
- Grafana 토큰은 `/.env`에서만 읽는다. 수집기 설정 파일에 값을 쓰지 않고 환경 변수 참조. 로그·커밋에 토큰 금지.
- 추적 샘플링: 평소 10% + 오류·1초 이상 100%(tail 샘플링은 수집기), 실험 중 100% 스위치(ADR 0013).
- 무료 한도(시계열 1만, 월 50GB, 14일)를 넘지 않도록 지표 이름·라벨 규칙(높은 기수 라벨 금지)을 문서화.

### Task 1: 로컬 수집기
- [x] Compose에 수집기 추가(OTLP gRPC·HTTP 수신, tail 샘플링, 배치, Grafana Cloud OTLP 내보내기, 디버그 내보내기 스위치). 실험 모드 100% 샘플링 스위치.
- [x] 시험: 수집기 설정 검증(`otelcol validate` 또는 Alloy fmt/validate), 시험 스팬 하나를 수집기에 보내 Grafana로 전달(HTTP 200)되는지 확인하는 스크립트.
- [x] 커밋 `feat(t11): 로컬 OpenTelemetry 수집기`.

검증(2026-11-29). 기본·실험 설정에서 `otelcol validate`를 통과했다. 로컬 OTLP HTTP 수신과 Grafana 전송에서 각각 HTTP 200을 확인했다. gRPC로 받은 시험 스팬도 Grafana에 HTTP 200으로 전달됐다. 평소 샘플에 들지 않는 정상 추적은 제외됐고 오류와 정확히 1초 걸린 추적은 전송됐다. 실험 모드에서는 앞서 제외된 추적이 전송됐고 디버그 내보내기에서 스팬 1개를 확인했다.

### Task 2: 서버별 계측 실행 스크립트와 이름 규칙
- [x] Java 에이전트 받기 스크립트(버전 고정·체크섬), booking-app·queue-app 실행 스크립트(에이전트 인자, `OTEL_SERVICE_NAME`, 리소스 속성, 수집기 주소), Python(support, collector) 자동 계측 실행 예시. `.env`의 `OTEL_SERVICE_NAME=Tourist`는 스크립트에서 서버별 값으로 덮어쓴다.
- [x] `docs/guides/observability.md`: 서비스 이름, 스팬·지표 이름 규칙(예: `tourist.lodging.overload.rejected`, `tourist.queue.poll.count`, `tourist.support.loop.lag`, `tourist.payment.reconcile.*`, GenAI 의미 규칙), Kafka 추적 ID 전파 방법, 라벨 금지 목록, 한도 계산.
- [x] 커밋 `feat(t11): 서버별 계측 실행과 이름 규칙`.

검증(2026-11-29). Java 에이전트 v2.33.1의 SHA-256을 확인했고 손상된 다운로드를 거부했다. 세 서버의 상태 HTTP 응답은 200이었다. 격리한 수집기에서 네 서비스의 추적·지표, Java 앱 로그와 Python 표준 로깅 시험 메시지를 확인했다. 데이터 수집 CLI는 시험용 PostgreSQL에 표본을 적재했다.

### Task 3: 대시보드 코드
- [x] `deploy/observability/dashboards/*.json` 다섯 개(숙소 보호, 대기열, Kafka 지연, 상담 루프 지연, 결제 대사) — 지표 이름은 Task 2 규칙 기준, 아직 없는 지표는 패널에 "구현 예정" 표시. Grafana API로 올리는 스크립트(토큰은 `.env`, 실행은 사용자 확인 뒤).
- [x] 커밋 `feat(t11): 관측 대시보드 코드`.

검증(2026-11-29). 로컬 Grafana 12.3에서 파일로 프로비저닝한 대시보드 5개를 API에서 HTTP 200으로 읽었다. Prometheus가 패널 쿼리 9개를 모두 받아들였다. 업로더의 기본 실행은 UID와 제목을 출력했다. Cloud 업로드는 사용자 확인 뒤 진행한다.

### 1단계 독립 검토 1 반영

- Critical 지적은 없었다.
- Task 1의 Important 지적을 반영했다. `otel-compose.sh config`와 `config --quiet`는 모두 Compose에 `config --quiet`를 전달한다. 실행 명령은 `up -d otel-collector`로 제한한다. Compose 출력은 숨기고, 실패하면 실행한 명령 이름과 종료 코드를 알린다.
- Task 2의 Minor 지적을 반영했다. `run-python.sh support`는 `deploy/local/.env`를 읽은 뒤 `TOURIST_SUPPORT_PORT`를 적용한다. 값을 생략하면 `8090`을 쓴다.
- 수정 전 실제 Compose 설정 출력에 모의 Basic 인증값이 나타났고, `uv` 대역은 설정 포트 `18090` 대신 `8090`을 받았다. 수정 후 `python3 -m unittest discover -s deploy/local -v`의 7개 시험이 통과했다. 실제 Compose로 두 설정 검사 명령, 금지 인자 거부, 잘못된 YAML 오류를 확인했다.
- 수집기 10% 및 100% 설정 검증을 통과했다. 외부 네트워크를 차단한 환경에서 모의 수신기로 시험 스팬을 전달하고 HTTP 200을 확인했다. 대시보드 미리보기는 5개를 출력했고 로컬 Prometheus는 쿼리 9개를 처리했다.

- 추가 검토의 Python 로그 변수는 고정 패키지 `opentelemetry-instrumentation-logging==0.66b2`와 [공식 문서](https://opentelemetry.io/docs/zero-code/python/configuration/#logging)에 따라 기존 `OTEL_PYTHON_LOG_AUTO_INSTRUMENTATION`을 유지했다. 실행기로 띄운 시험 FastAPI의 표준 로그를 수집기에서 확인했다.
- 일반 모드의 1만 추적·10초 버퍼와 메모리 한도, L1 유입 추정을 관측 안내에 기록했다. 실험 모드는 tail 버퍼를 우회한다. 두 모드 설정 검증 후 일반 모드의 오류·정확히 1초 추적과 실험 모드의 정상 추적을 확인했다.
- `config`, `logs`, `down`을 Grafana 자격 증명 없이 실행했다. 앱 실행기에서 외부 `OTEL_*` 값을 정리했다. Java 에이전트가 시험 쿼리를 `http.url`에 담는 것을 재현했고 수집기에서 URL 속성을 제거하는 것을 확인했다. 시계열 계산에 라우트 수를 포함했다.

### Task 4: 실제 지표 연결 확인 (2단계)
- [ ] 기능 계획 병합 뒤 로컬에서 각 대시보드에 데이터가 보이는지 확인, 캡처, 진행 기록.

## 계획 마감
- 확인 시나리오: 로컬에서 booking-app·queue-app·support를 실행 스크립트로 띄우고 요청 → Grafana Tempo에서 서비스별 추적, 대시보드 패널 데이터.
