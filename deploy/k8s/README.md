# AKS 매니페스트

`site.env`에는 Terraform 출력의 호스트·리소스 그룹·공개 IP 이름과 ACME 연락처를 쓴다. 적용 전에 `kustomization.yaml`의 초기 이미지 태그를 GHCR에 실제 존재하는 태그로 갱신한다. [T12 계획](../../docs/plans/2026-11-29-t12-infra.md)에서 실제 배포 시점을 확인한다.

저장소 루트에서 `npm ci` 후 `deploy/k8s/validate.sh`를 실행한다. `helm template`과 `kubectl kustomize`의 결과를 Kubernetes 스키마와 실제 차트의 Custom Resource 스키마로 확인한다. 스키마 원본으로 쓴 CRD 정의 37개의 검증은 생략한다.

## 배포 단위

| 단위 | 설명 |
|---|---|
| booking-app | 회원·숙소·교통을 한 JVM에서 실행한다. 숙소 트래픽에 대한 HPA는 이 Deployment에 붙는다. |
| queue-app | 명절 대기열을 담당한다. Redis의 네트워크 정책은 같은 네임스페이스의 이 Pod만 연결을 허용한다. |
| support | 상담 API를 제공한다. Gateway는 같은 백엔드에서 WebSocket 업그레이드를 전달한다. |
| collector-daily | 서울 시간 00:20에 축제·추천 수집과 재고·명절 날짜 굴리기를 실행한다. 스키마·데이터 적재와 풀러 접속을 확인한 뒤에 일정을 켠다. |
| Kafka | Strimzi의 KRaft 브로커 겸 컨트롤러 한 개를 taint가 붙은 데이터 풀에 고정한다. |
| Gateway | Envoy 프록시 두 개가 Terraform의 고정 공개 IP를 공유한다. Gateway API와 cert-manager HTTP-01로 TLS를 처리한다. |
| Alloy | 단일 수집기가 추적 단위로 오류·1초 초과·기본 10%를 선택한다. T13에서는 설정을 100으로 올린다. |

T09 트래픽 생성기는 이 네임스페이스에 별도 Deployment와 ClusterIP Service로 추가한다. 실제 이미지·포트 계약이 정해질 때까지 Gateway에 경로를 연결하지 않는다.

## Secret 계약

각 런타임의 ServiceAccount는 기본 API 토큰을 마운트하지 않는다. Pod는 필요한 Secret만 참조한다. 값은 2단계 안내에 따라 Git 밖에서 생성한다.

| Secret | 소비자와 키 |
|---|---|
| `booking-db` | booking-app. `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, `BOOKING_APP_PASSWORD`, `TOURIST_MIGRATION_URL`, `TOURIST_MIGRATION_USERNAME`, `TOURIST_MIGRATOR_PASSWORD` |
| `booking-jwt` | booking-app. `private.pem`, `kid` |
| `booking-payment` | booking-app. `TOSS_SECRET_KEY` |
| `queue-runtime` | queue-app. T08 병합 뒤 애플리케이션 환경 변수 계약에 맞춘다. |
| `queue-signing` | queue-app. `private.pem` |
| `support-runtime` | support. DB 연결과 Vertex 프로젝트·리전 설정은 T10 병합 뒤 애플리케이션 계약에 맞춘다. |
| `support-vertex` | support. `service-account.json` |
| `collector-runtime` | collector. `DATA_GO_KR_SERVICE_KEY`, `TOURIST_PG_HOST`, `TOURIST_PG_PORT`, `TOURIST_PG_DATABASE`, `MEMBER_APP_PASSWORD`, `LODGING_APP_PASSWORD`, `TRANSPORT_APP_PASSWORD` |
| `alloy-grafana` | Alloy. `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`에 Grafana 표준 OTLP 설정 한 세트를 넣는다. |
| `tourist-acme`, `tourist-api-tls` | cert-manager가 관리하는 ACME 계정과 TLS 인증서. |
