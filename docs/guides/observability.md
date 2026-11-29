---
title: Tourist 관측 이름과 로컬 실행
date: 2026-11-29
type: guide
area: [infra, observability]
status: active
related: [docs/adr/0013-infra-deploy.md, docs/plans/2026-11-29-t11-observability.md]
---

# Tourist 관측 이름과 로컬 실행

## 로컬에서 계측 켜기

Docker Compose, JDK 21, `curl`, `shasum`, Python 3.12 및 `uv`를 사용한다. DB와 서명 키 등 앱별 준비는 [로컬 실행 안내](../../README.md#로컬-실행)를 따른다.

저장소 루트의 `.env`에 `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`, `OTEL_EXPORTER_OTLP_HEADERS`를 둔다. 수집기 실행 스크립트는 연결된 Git 작업 트리에서 공용 저장소 루트의 `.env`도 찾는다. 다른 위치를 쓰려면 `TOURIST_ROOT_ENV_FILE`에 파일의 절대 경로를 준다. 이 파일의 Grafana 값은 수집기에 전달한다. 앱은 루프백 주소로 데이터를 보낸다.

```sh
deploy/local/otel-compose.sh up -d otel-collector
python3 deploy/observability/smoke-collector.py
```

앱을 시작하기 전에 시험 스팬을 보낸다. 이 명령은 로컬 OTLP HTTP 200과 Grafana OTLP HTTP 200을 확인한다. 기본 포트는 gRPC `4317`, HTTP `4318`, 수집기 내부 지표 `8888`이다. 호스트 포트는 `TOURIST_OTEL_GRPC_PORT`, `TOURIST_OTEL_HTTP_PORT`, `TOURIST_OTEL_METRICS_PORT`로 바꾼다. HTTP 포트를 바꾸면 실행 스크립트에도 같은 `TOURIST_OTEL_HTTP_PORT`를 주고, 시험에는 `--http-port`와 `--metrics-port`를 준다.

수집기 구성 검사는 `deploy/local/otel-compose.sh config`로 실행한다. 이 명령은 자격 증명 없이 조용히 검사하고 실패 시 종료 코드를 알려 준다. `deploy/local/otel-compose.sh logs`로 수집기 로그를 읽고 `deploy/local/otel-compose.sh down`으로 수집기만 내린다. 두 명령도 Grafana 자격 증명 없이 실행한다.

### 샘플링과 부하 시험

기본 정책은 전체 추적의 10%와 오류·1초 이상 추적 전부를 보낸다. 수집기는 첫 스팬을 받은 뒤 10초를 기다리고 최대 1만 개 추적을 버퍼에 둔다. `10,000 ÷ 10초 ≈ 1,000 추적/초`는 지속 유입 시 버퍼 용량의 계산값이다. 추적 크기와 순간 유입량에 따라 더 일찍 한계에 닿을 수 있다. 메모리 제한기의 소프트 한도는 288 MiB, 하드 한도는 384 MiB다. Compose 컨테이너 한도는 512 MiB다.

명절 폭주 L1에서 대기자 2만 명이 평균 5초마다 한 번 폴링하고 요청당 새 추적이 하나 생긴다고 가정하면 약 4,000 추적/초가 유입된다. 대기 인원과 간격은 용량 계산을 위한 가정이다. 대기 신청과 다른 앱의 추적은 합산한다. [ADR 0008의 명절 폭주](../adr/0008-holiday-queue.md#결정), [ADR 0014의 L1 시나리오](../adr/0014-load-tests.md#부하-시험)

실험 중에는 `TOURIST_OTEL_EXPERIMENT=1 deploy/local/otel-compose.sh up -d otel-collector`로 적용한다. 실험 파이프라인은 tail 샘플링을 거치지 않고 받은 스팬을 배치로 보낸다. 메모리 제한과 내보내기 큐는 적용된다. 실험 전후 내부 지표에서 `otelcol_processor_refused_spans`와 `otelcol_exporter_send_failed_spans`의 증가 여부를 확인한다. 기본 모드의 조기 축출은 `otelcol_processor_tail_sampling_sampling_trace_dropped_too_early`로 확인한다. 실험이 끝나면 스위치 없이 다시 실행한다. `TOURIST_OTEL_DEBUG=1`은 수집기 로그에 신호별 건수를 남긴다.

### 앱 실행

각 앱은 새 터미널에서 시작한다. 실행 스크립트는 상속하거나 로컬 파일에서 읽은 `OTEL_*` 값을 정리한 뒤 서비스 이름, 로컬 수집기 주소, 세 신호의 내보내기를 설정한다. Java 실행기는 체크섬을 확인한 에이전트로 Spring Boot JAR를 실행한다. Python 실행기는 `uv run --locked --with`로 자동 계측 패키지를 추가한다. 상담은 FastAPI, 데이터 수집 CLI는 Psycopg를 계측한다. Python 앱은 표준 `logging`으로 로그를 기록한다. 실행기는 `opentelemetry-instrumentation-logging`의 `OTEL_PYTHON_LOG_AUTO_INSTRUMENTATION`을 켠다. [OpenTelemetry Python 설정](https://opentelemetry.io/docs/zero-code/python/configuration/#logging) 공공 API 키가 들어가는 HTTP 쿼리는 수집 CLI의 자동 계측 대상에서 제외한다.

```sh
deploy/local/run-booking-app.sh
deploy/local/run-queue-app.sh
deploy/local/run-python.sh support
deploy/local/run-python.sh collector --help
```

## 리소스와 스팬

| 리소스 속성 | 값 |
|---|---|
| `service.name` | `booking-app`, `queue-app`, `support`, `collector` |
| `service.namespace` | `tourist` |
| `deployment.environment.name` | 로컬 실행은 `local` |

여기서 `collector`는 데이터 수집 CLI다. OTLP를 받고 전달하는 프로세스의 Compose 이름은 `otel-collector`다.

표준 HTTP·DB·메시징 스팬은 OpenTelemetry 의미 규칙을 따른다. 업무 스팬에는 `tourist.payment.reconcile`처럼 기능과 작업을 소문자 점 표기로 쓴다. HTTP 스팬은 `GET /bookings/{id}` 같은 라우트 패턴을 쓴다. 실패를 보존하려면 실패한 업무 스팬의 상태를 `ERROR`로 설정한다. 로그는 활성 스팬의 추적 ID와 스팬 ID로 연결한다. 수집기는 쿼리를 담을 수 있는 `http.target`, `http.url`, `url.full`, `url.original`, `url.query`를 스팬에서 제거한다. `http.route`는 유지한다.

상담 모델 호출은 GenAI 의미 규칙의 `gen_ai.operation.name`, `gen_ai.provider.name`, `gen_ai.request.model`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`를 사용한다. 프롬프트, 응답, 모델의 중간 출력, 도구 호출 인자는 스팬과 로그에서 제외한다. 상담 이력은 추적 ID로 앱의 접근 제어가 적용된 기록에서 찾는다.

## Kafka에서 추적 이어받기

Kafka 생산자와 소비자는 W3C Trace Context의 `traceparent`와 필요한 경우 `tracestate`를 레코드 헤더로 전달한다. Java 에이전트가 계측하는 동기 경로는 생산자·소비자 스팬의 추적 ID가 같은지 확인한다.

아웃박스는 요청의 컨텍스트를 이벤트와 함께 저장한다. 발행 작업에서 저장한 헤더로 컨텍스트를 복원하고 활성화한 뒤 Kafka에 보낸다. 자동 계측 경로 밖에서는 OpenTelemetry 전파기의 `inject`로 헤더를 주입하고 소비자의 `extract`로 읽은 다음 소비자 스팬의 부모로 사용한다. 같은 키를 다시 쓸 때 이전 헤더를 교체한다. 기본 모드 수집기의 10초 결정 시간을 넘겨 도착한 스팬은 이미 끝난 추적의 샘플링 결정을 바꿀 수 없다.

## 지표와 대시보드 쿼리

OpenTelemetry 표준 지표는 원래 이름을 사용한다. 업무 지표는 `tourist.<영역>.<대상>.<측정>` 형식을 쓴다. 단위는 이름에 넣지 않고 계측기에 지정한다. Grafana Cloud에서 점은 밑줄로 바뀌고 카운터에는 `_total`이 붙는다. 초 단위 히스토그램은 `_seconds_bucket`, `_seconds_sum`, `_seconds_count`로 조회한다. `job`은 `tourist/<서비스 이름>`으로 변환된다. [Grafana Cloud의 OTLP 변환 규칙](https://grafana.com/docs/grafana-cloud/send-data/otlp/otlp-format-considerations/)

아래 이름은 기능 계획이 병합될 때 실제 계측기와 대조할 대시보드 명세다.

| OpenTelemetry 이름 | 형식·단위 | 서비스 | 허용 업무 라벨 |
|---|---|---|---|
| `tourist.lodging.overload.rejected` | Counter · `1` | `booking-app` | `priority` |
| `tourist.lodging.overload.in_flight` | Gauge · `1` | `booking-app` | `priority` |
| `tourist.queue.poll.count` | Counter · `1` | `queue-app` | 없음 |
| `tourist.queue.waiting` | Gauge · `1` | `queue-app` | 없음 |
| `tourist.queue.admitted` | Counter · `1` | `queue-app` | 없음 |
| `tourist.kafka.consumer.lag` | Gauge · `1` | `booking-app`, `queue-app`, `support` | `topic`, `consumer.group` |
| `tourist.support.loop.lag` | Histogram · `s` | `support` | 없음 |
| `tourist.payment.reconcile.completed` | Counter · `1` | `booking-app` | `result` |
| `tourist.payment.reconcile.pending` | Gauge · `1` | `booking-app` | 없음 |

`priority`와 `result`는 코드에 선언된 유한한 값만 쓴다. Kafka 지연은 파티션별 지연을 소비자 그룹과 토픽으로 집계한다. 자동 생성된 토픽명이나 소비자 ID는 라벨로 만들지 않는다. 예약·결제·사용자·세션·요청·추적 ID, 원본 URL·쿼리, 좌석 번호, 자유 텍스트, 자격 증명은 지표 라벨에서 제외한다.

무료 플랜의 기준은 시계열 1만 개, 월 50 GB, 보존 14일이다. 예상 시계열은 대상 인스턴스 수와 각 라벨의 값 개수를 곱해 지표별로 합산한다. 예를 들어 인스턴스 4개에 유한 버킷 경계 10개인 히스토그램을 추가하면 `+Inf`, `_sum`, `_count`까지 4 × 13 = 52개가 필요하다. 예를 들어 `http.server.request.duration`에 라우트 20개와 결과 코드 3개가 모두 관측되면 4 × 13 × 20 × 3 = 3,120개다. 실제로 관측되는 라우트·메서드·응답 코드 조합으로 계산하고 런타임 기본 지표와 `target_info`도 합산한다. 월 전송량은 신호별 평균 레코드 크기 × 초당 전송 건수 × 월간 가동 초로 추산하고 Grafana Cloud 사용량에서 확인한다.

## 대시보드 반영

대시보드 원본은 [deploy/observability/dashboards](../../deploy/observability/dashboards/)에 있다. 업로더를 인자 없이 실행하면 로컬 JSON을 검사하고 반영할 UID와 제목을 출력한다.

```sh
python3 deploy/observability/upload-dashboards.py
```

사용자 확인 뒤 Grafana에 반영한다. 저장소 루트의 `.env`에 Grafana 인스턴스 주소 `GRAFANA_DASHBOARD_URL`과 대상 폴더의 대시보드 생성·수정 권한이 있는 서비스 계정 토큰 `GRAFANA_DASHBOARD_TOKEN`을 넣는다. 특정 폴더에 반영할 때는 `GRAFANA_FOLDER_UID`도 넣는다. 폴더를 비워 두면 Grafana의 최상위 폴더를 사용한다.

```sh
python3 deploy/observability/upload-dashboards.py --apply
```

T10 로컬 시험에서 상담 이벤트 루프 대시보드까지 사용할 때는 `--include-support`를 붙인다.

같은 UID가 있으면 저장소의 JSON으로 갱신한다. Grafana에서 대시보드를 연 뒤 **Prometheus** 메뉴에서 스택의 Prometheus 데이터 소스를 선택한다. 패널 제목의 **구현 예정** 표시는 실제 계측기 이름과 데이터가 확인되면 제거한다.
