# AKS 매니페스트

`site.env`에는 Terraform 출력의 호스트·리소스 그룹·공개 IP 이름을 쓴다. ACME Issuer와 상담 Job은 [운영 절차](../../docs/guides/deploy.md)에 따라 별도로 적용한다. 적용 전에 `kustomization.yaml`의 초기 이미지 태그를 GHCR에 실제 존재하는 태그로 갱신한다. [T12 계획](../../docs/plans/2026-11-29-t12-infra.md)에서 실제 배포 시점을 확인한다.

저장소 루트에서 `npm ci` 후 `deploy/k8s/validate.sh`를 실행한다. `helm template`과 `kubectl kustomize`의 결과를 Kubernetes 스키마와 실제 차트의 Custom Resource 스키마로 확인한다. 스키마 원본으로 쓴 CRD 정의 37개의 검증은 생략한다. 이전에 렌더한 차트는 `TOURIST_PLATFORM_RENDER_DIR`로, 로컬 Kubernetes 스키마는 `TOURIST_KUBERNETES_SCHEMA_LOCATION`으로 사용할 수 있다.

`deploy/k8s/test-alloy.sh`는 로컬 Docker 이미지로 Alloy를 기동한다. 네트워크 없이 내부 루프백의 모의 OTLP 서버에만 전송해 준비 상태와 인증 헤더 가림, 로그·메트릭·추적 전달을 검증한다. 로컬에 `python:3.12-slim-bookworm`이 없으면 `ALLOY_TEST_PYTHON_IMAGE`로 Python 3이 있는 로컬 이미지를 지정한다.

상담 계약 검사는 렌더에서 HTTP GET `/ready`, kubelet 제한 3초, 요청 풀 상한 4를 읽는다. 프로브 포트에 이름을 쓰면 상담 컨테이너의 포트 선언에서 번호를 찾는다. 숫자를 직접 지정하거나 이름으로 해석한 결과는 상담 이미지가 사용하는 `8000`이어야 한다. 선택한 상담 소스의 ASGI 앱을 시작하고 PostgreSQL 호출을 대체한다. 일반 상담 요청이 요청 풀의 자리를 기다리는 동안 `/ready`는 전용 연결 하나로 성공해야 한다. DB 응답을 막으면 동시 프로브가 조회 하나를 공유해야 한다. 일부 프로브를 취소하거나 가상 시계로 앱 대기 2초를 넘겨도 조회를 공유하며, 대기 기한이 지난 프로브는 503을 반환해야 한다.

기능 브랜치까지 병합한 뒤에는 `validate.sh`가 현재 체크아웃의 앱 소스를 대조한다. 분리된 작업 트리의 경우 루트 네 곳을 같은 순서로 지정한다.

```sh
uv sync --locked --project "$SUPPORT_ROOT/support"
export TOURIST_SUPPORT_PYTHON="$SUPPORT_ROOT/support/.venv/bin/python"
TOURIST_CROWD_SMOKE_IMAGE=tourist-crowd:local \
  deploy/k8s/validate.sh "$EVENTS_ROOT" "$HOLIDAY_ROOT" "$SUPPORT_ROOT" "$CROWD_ROOT"
```

`TOURIST_SUPPORT_PYTHON`을 설정하지 않으면 `python3`를 쓴다. 이 인터프리터에는 상담 앱의 의존성이 설치되어 있어야 한다.

준비 계약 회귀 시험에는 T10 `cc5ee9e`와 `7c86c4c`를 각각 `SUPPORT_ROOT`로 사용한다. 작업 트리 또는 `git archive`로 소스를 준비한다. 나머지 회귀 입력은 이벤트 `4b95936`, 명절 `75fbd4f`, 혼잡 `d2ed7cf`다. 회귀 시험은 정상 입력과 임시 변형을 같은 전체 계약 검사에 전달한다.

```sh
node deploy/k8s/test-app-contracts.mjs "$EVENTS_ROOT" "$HOLIDAY_ROOT" "$SUPPORT_ROOT" "$CROWD_ROOT"
```

최종 통합 이미지는 실제 HTTP 클라이언트와 PostgreSQL로 확인한다. 요청 풀의 연결 4개를 점유한 동안과 DB 복구 후에 각각 200을 확인한다. DB 응답을 차단했을 때 각 `/ready` 요청이 2초 이내에 503을 받는지 측정한다. 테이블 잠금 중 동시 요청과 타임아웃, 조기 취소를 반복하고 별도 관측 연결로 `pg_stat_activity`를 읽는다. Pod 하나의 앱 세션이 요청 도중과 직후에도 5개 이내인지 확인한다. 가상 시계와 DB 대역을 쓰는 소스 검사로는 이 수치를 측정할 수 없다.

기동 시험은 로컬 Docker의 이미지에서 Kubernetes와 같은 UID·GID·fsGroup과 setgid 상태 볼륨을 재현한다. 이미지 태그는 기본적으로 렌더된 crowd 이미지를 쓰며, 시험 중에는 이미지를 내려받지 않는다. Docker나 이미지가 없는 환경에서는 `TOURIST_SKIP_CROWD_SMOKE=1`로 스키마와 설정 검사를 실행할 수 있다.

현장 명령의 순서와 재시도는 `python3 deploy/k8s/test-deploy-runbook.py`로 검사한다. 실제 `kubectl set image --local`과 로컬 명령 대역을 쓰므로 클러스터에 접속하지 않는다.

## 배포 단위

| 단위 | 설명 |
|---|---|
| booking-app | 회원·숙소·교통을 한 JVM에서 실행한다. 숙소 트래픽에 대한 HPA는 이 Deployment에 붙는다. |
| queue-app | 명절 대기열을 담당한다. Redis의 네트워크 정책은 같은 네임스페이스의 이 Pod만 연결을 허용한다. |
| support | 상담 API를 제공한다. Gateway는 같은 백엔드에서 WebSocket 업그레이드를 전달한다. |
| collector-daily | 서울 시간 00:20에 축제·추천을 갱신한다. 정규화 관광지 입력과 API 할당량 원장은 `collector-data` PVC에 함께 보관한다. |
| collector-roll | 서울 시간 00:25에 숙소·교통 재고 날짜를 굴린다. 명절 행사 기간 변경은 T08 교통 스케줄러가 담당한다. |
| Kafka | Strimzi의 KRaft 브로커 겸 컨트롤러 한 개를 taint가 붙은 데이터 풀에 고정한다. 내부 클라이언트 포트 9092는 booking-app과 queue-app만 사용한다. |
| Gateway | Envoy 프록시 두 개가 Terraform의 고정 공개 IP를 공유한다. Gateway API와 cert-manager HTTP-01로 TLS를 처리한다. |
| Alloy | 단일 수집기가 추적 단위로 오류·1초 초과·기본 10%를 선택한다. T13에서는 설정을 100으로 올린다. |

T09 트래픽 생성기는 별도 Deployment와 ClusterIP Service를 쓴다. 한 복제본이 실행 기록과 잠금을 `crowd-state` PVC에 보관한다. Envoy는 `/admin/traffic`을 crowd에, 외부 `GET /admin/queue`를 queue-app에 전달한다. queue-app의 내부 경로에는 Gateway 규칙이 없다.

PVC는 클러스터의 기본 StorageClass를 사용한다. [수집기 활성화 점검](../../docs/guides/deploy.md#7-수집기-활성화)을 마친 뒤 일정을 켠다.

## Secret 계약

각 런타임의 ServiceAccount는 기본 API 토큰을 마운트하지 않는다. Pod는 필요한 Secret만 참조한다. 값은 2단계 안내에 따라 Git 밖에서 생성한다.

| Secret | 소비자와 키 |
|---|---|
| `booking-db` | booking-app. `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, `BOOKING_APP_PASSWORD`, `TOURIST_MIGRATION_URL`, `TOURIST_MIGRATION_USERNAME`, `TOURIST_MIGRATOR_PASSWORD` |
| `booking-jwt` | booking-app. `private.pem`, `kid` |
| `booking-admin` | booking-app. `TOURIST_ADMIN_OWNER_PASSWORD`, `TOURIST_ADMIN_TRUSTED_PROXIES` (AKS Pod CIDR) |
| `booking-payment` | booking-app. `TOSS_SECRET_KEY` |
| `queue-runtime` | queue-app. `TOURIST_QUEUE_TICKET_SECRET` (32바이트 이상, Base64). |
| `queue-signing` | queue-app. `private.pem`, `public.pem`, `kid` |
| `crowd-runtime` | crowd·queue-app. 동일한 내부 서비스 토큰 `TOURIST_QUEUE_CROWD_TOKEN`. |
| `support-runtime` | support. `SUPPORT_DATABASE_URL` (DDL 권한 없는 `support_app`), `SUPPORT_SOCKET_ORIGINS`. |
| `support-migrator` | 일회성 support 마이그레이션 Job. `SUPPORT_MIGRATION_DATABASE_URL` (`tourist_migrator`). |
| `support-vertex` | support. `service-account.json` |
| `collector-runtime` | collector. `DATA_GO_KR_SERVICE_KEY`, `TOURIST_PG_HOST`, `TOURIST_PG_PORT`, `TOURIST_PG_DATABASE`, `TOURIST_DB_ROLE_SUFFIX`, `MEMBER_APP_PASSWORD`, `LODGING_APP_PASSWORD`, `TRANSPORT_APP_PASSWORD` |
| `alloy-grafana` | Alloy. `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`에 Grafana 표준 OTLP 설정 한 세트를 넣는다. |
| `tourist-acme-contact` | Issuer의 ACME 계정 연락처 `ACME_EMAIL`. |
| `tourist-acme`, `tourist-api-tls` | cert-manager가 관리하는 ACME 계정과 TLS 인증서. |

공개 인증서인 Supabase 루트 CA는 `supabase-ca` ConfigMap의 `ca.crt`로 제공한다. booking-app, support, 상담 Job 및 두 collector 작업이 `/run/ca/supabase/ca.crt`에서 읽는다.
