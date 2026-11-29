---
title: Tourist 배포 실행 안내
date: 2026-11-29
type: guide
area: [infra, deploy]
status: active
related: [docs/plans/2026-11-29-t12-infra.md, docs/adr/0012-frontend-apps.md, docs/adr/0013-infra-deploy.md, docs/guides/prerequisites.md]
---

# Tourist 배포 실행 안내

T12 1단계는 코드와 로컬 검증이다. 이 안내의 생성·적용·배포 명령은 사용자 승인과 기능 브랜치 병합이 끝난 2단계에서 실행한다. Azure CLI, Terraform, Helm, kubectl, PostgreSQL 클라이언트와 Node.js 22를 준비한다. [사전 준비](prerequisites.md) · [T12 계획](../plans/2026-11-29-t12-infra.md)

## 1. Terraform과 Azure

1. [Terraform 안내](../../infra/README.md)에 따라 고유한 `name_prefix`, 한국 중부 SKU와 Kubernetes 버전, 지역·계열 vCPU 잔여 한도를 확인한다.
2. AKS 그룹과 분리된 Azure Storage 계정과 비공개 Blob 컨테이너를 만든다. 상태 작성자에게 그 컨테이너의 `Storage Blob Data Contributor`를 부여하고, Blob 버전 관리와 삭제 복구를 켠다. `infra/azure/`와 `infra/azure/budget/`의 `state.tfbackend.example`에서 각각 다른 상태 키를 유지한다. 각 환경의 `account.tfvars`와 `state.tfbackend`, 계획 파일은 Git 밖에 둔다.
3. 두 구성에서 별도로 `terraform init -backend-config=state.tfbackend`와 `terraform plan -var-file=account.tfvars`를 실행한다. 기존 `tourist-credit-guard`는 계획에 가져오기 1개와 변경·삭제 0개가 보일 때 기존 알림을 채택한다. 예산이 없는 새 구독은 `adopt_existing_budget=false`로 준비한다. 승인한 계획을 적용하고 AKS의 `resource_group_name`, `cluster_name`, `ingress_ip_name`, `api_host`를 확인한다.

| 기본 SKU 구성 | 시스템 D4ls_v6 vCPU | 서비스 B2s_v2 vCPU | Kafka B2s_v2 vCPU | 부하 VM vCPU | 지역 합계 / 20 |
|---|---:|---:|---:|---:|---:|
| 최소 | 4 | 4 | 2 | 0 | 10 |
| 서비스 최대 | 4 | 8 | 2 | 0 | 14 |
| 서비스 최대와 부하 시험 | 4 | 8 | 2 | 2 | 16 |
| 위 구성에 시스템 서지 한 대 | 8 | 8 | 2 | 2 | 20 |

Dlsv6는 한도 10 중 서지 포함 8을, Bsv2는 한도 20 중 최대 12를 사용한다. 노드 풀을 한 번에 하나씩 업그레이드한다. Azure가 선택한 등급이나 Kubernetes 버전에 시스템 두 대를 강제하면 생성 전에 SKU·한도·서지 구성을 다시 검토한다. 부하 VM은 T13에서만 켜며 CPU 크레딧을 실험 결과에 적는다. [AKS 시스템 풀 요구사항](https://learn.microsoft.com/en-us/azure/aks/use-system-pools)

## 2. 클러스터 구성

AKS 자격 증명을 가져온 뒤 `kubectl config current-context`로 새 클러스터를 확인한다. Terraform 출력의 리소스 그룹, 공개 IP 이름, FQDN과 공개 가능한 ACME 연락처를 [site.env](../../deploy/k8s/site.env)에 기록한다. Gateway와 Vercel에는 `api_host` FQDN을 쓴다. 재생성 후 IPv4는 달라질 수 있다.

아래 순서로 Gateway API CRD와 운영자를 준비한다. 기본 StorageClass, 각 Deployment의 준비 상태, Strimzi가 보는 `tourist` 네임스페이스를 확인한다.

```sh
kubectl apply -f deploy/k8s/namespace.yaml
helm upgrade --install envoy-gateway oci://docker.io/envoyproxy/gateway-helm \
  --version v1.9.4 --namespace envoy-gateway-system --create-namespace --wait
helm upgrade --install cert-manager oci://quay.io/jetstack/charts/cert-manager \
  --version v1.21.3 --namespace cert-manager --create-namespace --wait \
  -f deploy/k8s/platform/cert-manager-values.yaml
helm upgrade --install strimzi oci://quay.io/strimzi-helm/strimzi-kafka-operator \
  --version 1.3.1 --namespace tourist --wait
```

ADR 0013의 ingress-nginx 지원이 끝나 Envoy Gateway를 사용한다. Envoy Gateway v1.9는 Kubernetes 1.35를 지원하며, 프록시 두 개와 표준 Gateway API 리소스를 다른 클러스터에서도 운영할 수 있다. Azure에만 필요한 고정 IP 연결은 Service 주석 두 개를 바꿔 이식할 수 있다. cert-manager는 80번 리스너에서 Let's Encrypt HTTP-01을 처리한다. 인증서가 준비된 뒤 443번 API를 검증한다. [지원 종료](https://learn.microsoft.com/en-us/azure/aks/concepts-network-ingress) · [Envoy 호환표](https://gateway.envoyproxy.io/news/releases/matrix/) · [AKS 고정 IP](https://learn.microsoft.com/en-us/azure/aks/static-ip) · [HTTP-01](https://cert-manager.io/docs/configuration/acme/http01/)

## 3. Secret과 공개 CA

Pod별 키는 [매니페스트의 Secret 계약](../../deploy/k8s/README.md#secret-계약)을 참고한다. 저장소 루트의 `/Users/woolee/Tourist/.env`와 `/Users/woolee/Tourist/.service_account.json`은 경로로 참조한다. 필요한 키만 Git 밖의 서비스별 환경 파일 또는 비밀 저장소에서 넘기고, 파일 권한은 600으로 제한한다. 쓰기 전에 현재 Kubernetes 컨텍스트와 네임스페이스를 확인하며 셸 추적을 끈다.

```sh
kubectl -n tourist create secret generic booking-db \
  --from-env-file="$TOURIST_SECRET_DIR/booking-db.env" --dry-run=client -o yaml |
  kubectl apply --server-side -f -
kubectl -n tourist create secret generic support-vertex \
  --from-file=service-account.json=/Users/woolee/Tourist/.service_account.json \
  --dry-run=client -o yaml | kubectl apply --server-side -f -
kubectl -n tourist create configmap supabase-ca \
  --from-file="ca.crt=$SUPABASE_CA_FILE" --dry-run=client -o yaml |
  kubectl apply --server-side -f -
```

나머지 환경 파일 기반 Secret도 같은 방법으로 적용한다. 서명 키는 Git 밖에서 만들고 booking과 queue 키를 분리한다. 배포 시 T08의 `TOURIST_QUEUE_TICKET_SECRET`, `TOURIST_QUEUE_TRANSPORT_BASE_URL=http://booking-app:8080`, JWT 키 ID·PEM 경로를 맞춘다. T08의 시작 설정은 개인·공개 PEM 쌍을 요구하므로 공개 PEM을 `queue-signing`에 추가하고 매니페스트에서 투영한 뒤 queue를 동기화한다. Kafka의 내부 리스너는 booking·queue만 쓴다. Grafana OTLP 목적지와 Basic 인증은 `alloy-grafana`에만 넣는다.

## 4. GHCR와 Argo CD

승인한 `main` 변경을 GitHub에 올린 뒤 이미지 워크플로가 성공하는지 확인한다. 첫 발행 뒤 네 패키지의 익명 읽기 권한을 확인한다. 워크플로는 전체 커밋 SHA 태그를 사용하며, 네 개가 성공하면 태그만 변경하는 PR을 연다. GitHub Actions에서 PR 생성 허용이 필요하다. 브랜치 생성 후 실패하면 기존 커밋을 재사용해 PR 열기를 다시 시도한다. 병합 전에 이미지 SHA가 배포할 소스를 가리키는지 확인한다.

```sh
kubectl create namespace argocd
kubectl apply --server-side -n argocd \
  -f https://raw.githubusercontent.com/argoproj/argo-cd/v3.6.3/manifests/install.yaml
kubectl wait --timeout=5m -n argocd deployment/argocd-server --for=condition=Available
```

Argo CD는 클러스터 내부에서 접근한다. [Supabase 초기화](#6-supabase-도쿄와-초기-마이그레이션), Secret·CA, `site.env`, 태그 PR 병합이 끝난 뒤 `kubectl apply --server-side -f deploy/argocd/tourist.yaml`을 실행한다. Application은 `main`의 `deploy/k8s`를 자동 동기화한다. Kafka, Redis, Alloy, 프록시 2개와 `tourist-api` 인증서, booking·queue·support 준비 상태를 확인한다. [Argo CD 설치 안내](https://argo-cd.readthedocs.io/en/stable/getting_started/)

## 5. Vercel 프로젝트

Root Directory는 `frontend`, Framework는 Vite, 빌드는 `npm run build`, 출력은 `dist`로 지정한다. Production과 필요한 Preview 환경의 `TOURIST_API_HOST`에 Azure `api_host` FQDN을 넣는다. 값에는 `https://`, 포트, 경로를 붙이지 않는다. `frontend/vercel.mjs`가 빌드 시 읽어 브라우저의 `/api/*`를 Azure에 전달하며 Azure에는 `/api` 앞부분을 뺀 경로가 도착한다. 명절·관리·서비스 앱 경로와 `X-Robots-Tag: noindex`를 확인한다. 토스 테스트 클라이언트 키는 `VITE_TOSS_CLIENT_KEY`로 설정한다. 지도 타일은 외부 타일 서버를 사용한다.

첫 배포나 Git 자동 배포는 API와 TLS가 준비된 뒤 사용자 승인으로 연결한다. `/api/system/ping`, 명절·관리 진입점, 로그인과 재발급 쿠키, Azure 직결 상담 WebSocket을 확인한다. [Vercel 프로그램 설정](https://vercel.com/docs/project-configuration/vercel-ts) · [ADR 0012](../adr/0012-frontend-apps.md) · [ADR 0015](../adr/0015-map-screen.md)

## 6. Supabase 도쿄와 초기 마이그레이션

1. 도쿄 프로젝트의 Connect 패널에서 Session pooler `aws-1-ap-northeast-1.pooler.supabase.com:5432/postgres`를 확인한다. 호스트 접두어는 패널 값을 따른다. 공유 풀러 사용자 이름은 `<role>.<project-ref>`이고, `project-ref`는 DB 안에서 만든 실제 역할 이름에 포함하지 않는다. Java JDBC와 asyncpg가 준비된 구문을 사용하므로 초기 환경은 세션 모드로 통일한다. 트랜잭션 모드 `6543`은 별도로 호환성을 확인한 뒤에 검토한다. [세션 풀러와 사용자 이름](https://supabase.com/docs/guides/database/connecting-to-postgres)
2. Dashboard에서 pgvector가 `extensions` 스키마에 설치됐는지 확인하고 SSL 강제를 켠다. Database Settings에서 내려받은 공개 루트 CA를 `SUPABASE_CA_FILE`로 참조하고, 관리 접속과 애플리케이션 연결 모두 `verify-full`로 확인한다. [Supabase SSL과 psql](https://supabase.com/docs/guides/database/psql)
3. 새 DB에서만 [bootstrap.sql](../../deploy/supabase/bootstrap.sql)을 프로젝트 관리자 역할로 실행한다. 여섯 역할의 암호는 아래 이름으로 기존 비밀 저장소에서 환경에 넣는다. 스키마가 이미 있으면 소유자와 권한을 조회하고 기존 상태를 사용한다.

```sh
: "${TOURIST_MIGRATOR_PASSWORD:?}" "${MEMBER_APP_PASSWORD:?}" "${LODGING_APP_PASSWORD:?}" \
  "${TRANSPORT_APP_PASSWORD:?}" "${BOOKING_APP_PASSWORD:?}" "${SUPPORT_APP_PASSWORD:?}"
PGHOST="$SUPABASE_POOLER_HOST" PGPORT=5432 PGDATABASE=postgres \
  PGUSER="postgres.$SUPABASE_PROJECT_REF" PGSSLMODE=verify-full PGSSLROOTCERT="$SUPABASE_CA_FILE" \
  psql -X -f deploy/supabase/bootstrap.sql
```

`psql` 관리자 암호는 프롬프트 또는 권한 600의 `PGPASSFILE`을 사용한다. SQL은 `tourist_migrator` 소유의 `member`, `lodging`, `transport`, `support` 스키마를 만들고 각 서버 계정에 해당 스키마 데이터 권한을 준다. 첫 모놀리스의 `booking_app`은 회원·숙소·교통 쓰기 권한을 상속한다. `extensions` 사용 권한을 부여할 수 없으면 DBA 쪽에서 확인한 후 다시 진행한다. 역할 암호 및 접속 문자열은 출력·커밋하지 않는다.

| 소비자 | 풀러 연결 설정 |
|---|---|
| booking-app 런타임 | `SPRING_DATASOURCE_USERNAME=booking_app.<project-ref>`, `BOOKING_APP_PASSWORD` |
| booking-app Flyway | `TOURIST_MIGRATION_USERNAME=tourist_migrator.<project-ref>`, `TOURIST_MIGRATOR_PASSWORD` |
| 두 Java 연결 URL | `SPRING_DATASOURCE_URL`과 `TOURIST_MIGRATION_URL`에 `jdbc:postgresql://<pooler-host>:5432/postgres?sslmode=verify-full&sslrootcert=/run/ca/supabase/ca.crt` |
| support | `SUPPORT_DATABASE_URL`에 `support_app.<project-ref>`와 CA 경로를 사용한다. `SUPPORT_DB_POOL_MAX=4`, `SUPPORT_BOOKING_URL=http://booking-app:8080`으로 시작한다. |
| collector | `TOURIST_PG_HOST=<pooler-host>`, `TOURIST_PG_PORT=5432`, `TOURIST_PG_DATABASE=postgres`, `TOURIST_DB_ROLE_SUFFIX=<project-ref>`와 스키마별 암호를 쓴다. 접미사를 비우면 로컬 이름을 쓴다. CA와 `verify-full`은 Pod에 설정돼 있다. |

4. 처음에는 booking-app 한 인스턴스로 시작한다. 앱의 Flyway가 `member`, `lodging`, `transport`에서 각각 마이그레이션을 실행한다. 마이그레이션 계정으로 각 스키마의 `flyway_schema_history` 성공 상태와 앱 준비 상태를 확인한다. 관리 계정을 앱 Secret에 넣지 않는다. T10의 support는 별도 Python SQL을 실행한다. T10 병합 뒤 `tourist_migrator`로 support SQL을 적용하는 경로와 `support_app`의 재시작 동작을 점검한다. 런타임에서 여전히 스키마 DDL을 요구하면 T10의 마이그레이션·런타임 설정을 분리한 뒤 상담 앱을 켠다.
5. [수집 안내](data-collection.md)를 따라 정규화한 입력으로 스키마별 데이터를 넣는다. 배포 컬렉터의 작업용 PVC에 적재와 같은 `normalized/attractions.jsonl`을 넣고 파일 읽기와 `state/` 쓰기를 확인한다. 풀러와 데이터가 준비된 뒤 두 CronJob을 각각 수동 Job으로 한 번 확인하고 Git에서 `suspend: false`로 전환한다.

서울 AKS와 도쿄 DB 간 쿼리 왕복은 T13에서 실측한다. 초기 booking Hikari 최대값은 Pod당 4다. HPA 최대 복제와 지원 연결 수, 수집 Job 동시 실행을 합산해 Supabase 연결 수를 본다.

## 중지·재생성과 비용

- 끄기 전에는 Supabase의 서비스 스키마를 백업하고 복원 가능성을 확인한다. Redis 대기표와 Kafka 상태, collector PVC의 정규화 입력·할당량 원장과 ACME 계정은 AKS 삭제로 사라질 수 있다. 필요한 입력과 상태를 별도로 보관하고 예약·결제 검증 중에는 종료하지 않는다.
- T16에서 승인한 `terraform -chdir=infra/azure plan -destroy -var-file=account.tfvars`를 검토한 뒤 클러스터 구성만 제거한다. 별도의 예산 구성, 원격 상태 저장소, Supabase, GitHub 이미지, Grafana는 보존한다. 중지 뒤 Vercel의 API가 응답하지 않는 동안에는 시연을 안내한다.
- 다시 만들 때 같은 이름 접두어와 원격 상태로 Terraform을 실행한다. 고정 IP 이름과 FQDN을 확인하고 새 클러스터에 운영자, Secret·CA, Argo CD 순으로 복원한다. Supabase가 휴면 상태면 깨우고 기존 스키마와 Flyway 상태를 확인한다. Collector 입력을 복원한 뒤 일정, 인증서, 주요 API 시나리오를 재확인한다.
- Azure Cost Management의 실제·예상 비용과 `tourist-credit-guard`를 확인한다. 사용하지 않는 부하 VM, 디스크, 공용 IP와 클러스터를 확인한다. Vercel 전송량, Supabase 저장 공간·연결 수, Grafana 수집량을 서비스 화면에서 확인한다. 부하 시험은 Vercel을 거치지 않고 Azure FQDN으로 직접 보낸다.
