---
title: Tourist 배포 실행 안내
date: 2026-11-29
type: guide
area: [infra, deploy]
status: active
related: [docs/plans/2026-11-29-t12-infra.md, docs/adr/0012-frontend-apps.md, docs/adr/0013-infra-deploy.md, docs/guides/prerequisites.md]
---

# Tourist 배포 실행 안내

T12 1단계는 코드와 로컬 검증이다. 이 안내의 생성·적용·배포 명령은 사용자 승인과 기능 브랜치 병합이 끝난 2단계에서 실행한다. Azure CLI, Terraform, Helm, kubectl, PostgreSQL 클라이언트와 Node.js 22를 준비한다. 저장소 루트에서 `npm ci`를 실행한다. [사전 준비](prerequisites.md) · [T12 계획](../plans/2026-11-29-t12-infra.md)

<a id="상담-마이그레이션과-규정-적재"></a>

이 경로의 Argo CD, 이미지 워크플로, Vercel 빌드는 T03~T09와 공통 관측을 배포한다. T10 상담과 상담 전용 대시보드의 운영 절차는 [T10 참고](support-deployment-reference.md)에 있다. 로컬 개발 서버에서는 기존 상담과 Project RAG 화면 및 프록시를 쓸 수 있다.

[Project RAG 계약](../../contracts/project-rag.yaml)의 `/project/*`는 현재 상담과 같은 FastAPI 이미지에 있다. 이번 릴리스에서는 Gateway 라우트와 프로덕션 화면을 함께 제외한다. 별도 배포가 준비되면 Project RAG의 DB·Vertex 인증·색인과 해당 백엔드 경로를 먼저 검증한다. `aud=support-admin`은 booking-app이 발급하고 queue-app과 crowd가 검증하는 공통 관리 토큰 계약이다.

## 1. Terraform과 Azure

1. [Terraform 안내](../../infra/README.md)에 따라 고유한 `name_prefix`, 한국 중부 SKU와 Kubernetes 버전, 지역·계열 vCPU 잔여 한도를 확인한다.
2. AKS 그룹과 분리된 Azure Storage 계정과 비공개 Blob 컨테이너를 만든다. 상태 작성자에게 그 컨테이너의 `Storage Blob Data Contributor`를 부여하고, Blob 버전 관리와 삭제 복구를 켠다. `infra/azure/`와 `infra/azure/budget/`의 `state.tfbackend.example`에서 각각 다른 상태 키를 유지한다. 각 환경의 `account.tfvars`와 `state.tfbackend`, 계획 파일은 Git 밖에 둔다.
3. 두 구성에서 별도로 `terraform init -backend-config=state.tfbackend`와 `terraform plan -var-file=account.tfvars`를 실행한다. 기존 `tourist-credit-guard`는 계획에 가져오기 1개와 변경·삭제 0개가 보일 때 기존 알림을 채택한다. 예산이 없는 새 구독은 `adopt_existing_budget=false`로 준비한다. 승인한 계획을 적용하고 AKS의 `resource_group_name`, `cluster_name`, `ingress_ip_name`, `api_host`를 확인한다.

| 기본 SKU 구성 | 시스템 D4ls_v6 vCPU | 서비스 B2s_v2 vCPU | Kafka B2s_v2 vCPU | 부하 VM vCPU | Bsv2 / 20 | 지역 / 20 |
|---|---:|---:|---:|---:|---:|---:|
| 최소 | 4 | 4 | 2 | 0 | 6 | 10 |
| 서비스 최대 | 4 | 8 | 2 | 0 | 10 | 14 |
| 서비스 최대와 부하 시험 | 4 | 8 | 2 | 2 | 12 | 16 |
| 위 구성에서 서비스 또는 데이터 풀 서지 한 대 | 4 | 8 또는 10 | 2 또는 4 | 2 | 14 | 18 |
| 위 구성에서 시스템 풀만 서지 한 대 | 8 | 8 | 2 | 2 | 12 | 20 |

Terraform은 각 풀의 업그레이드 서지를 1대로 잡는다. 풀을 하나씩 업그레이드하고 서지 노드가 사라진 뒤 다음 풀을 시작한다. 서비스와 시스템 서지가 동시에 생기면 지역 한도가 22 vCPU까지 필요하다. 시스템 풀 서지의 Dlsv6 사용량은 10 중 8이다. 클러스터 생성 전에 실제 잔여 한도와 선택한 SKU를 확인한다. 다른 SKU·시스템 노드 수를 사용하면 이 표를 다시 계산한다. [AKS 시스템 풀 요구사항](https://learn.microsoft.com/en-us/azure/aks/use-system-pools)

| 서비스 풀 워크로드 | Pod 수 평시 / HPA 최대 | Pod당 CPU 요청 | Pod당 메모리 요청 / 제한 | JVM 최대 힙 |
|---|---:|---:|---:|---:|
| booking-app | 1 / 4 | 200m | 640 / 768 MiB | 70%, 약 538 MiB |
| queue-app | 1 / 4 | 150m | 384 / 512 MiB | 60%, 약 307 MiB |
| crowd | 1 / 1 | 100m | 128 / 256 MiB | |
| Envoy | 2 / 2 | 100m | 128 / 384 MiB | |
| Redis | 1 / 1 | 100m | 256 / 512 MiB | |
| Alloy | 1 / 1 | 100m | 192 / 512 MiB | |
| collector 작업 두 개 동시 실행 시 | 0 / 2 | 100m | 256 / 768 MiB | |
| Strimzi entity operator의 Topic Operator | 1 / 1 | 100m | 256 / 512 MiB | |
| Argo CD 전체 배치 예산 | 1세트 | 500m | 1,024 MiB 예산 | |
| **서비스 풀 합계** | | **1,450m / 2,700m** | **3,136 / 6,720 MiB** | |

Kafka는 데이터 풀에서 300m, 1 GiB를 요청하고 힙은 512 MiB로 제한한다. Argo CD의 500m·1GiB는 용량 계획용 여유분이다. 실제 요청은 적용한 Argo CD 매니페스트와 대조한다. Strimzi·Envoy·cert-manager 컨트롤러, DaemonSet, 임시 교체 복제본을 별도로 더한다. 부하 시험 전에 노드의 allocatable과 실제 요청 합계에 이 비용을 더해 배치 여유를 확인한다. 두 JVM의 HPA는 CPU 요청의 70%인 각각 140m·105m를 목표로 한다. T13에서는 부하 VM과 Bsv2 노드의 남은 CPU 크레딧도 기록한다.

## 2. 클러스터 구성

AKS 자격 증명을 가져온 뒤 `kubectl config current-context`로 새 클러스터를 확인한다. Terraform 출력의 리소스 그룹, 공개 IP 이름과 FQDN을 [site.env](../../deploy/k8s/site.env)에 기록한다. Gateway와 Vercel에는 `api_host` FQDN을 쓴다. 재생성 후 IPv4는 달라질 수 있다.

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

### ACME 연락처 주입

Git 밖의 권한 600인 `$TOURIST_SECRET_DIR/acme.env`에 `ACME_EMAIL` 한 줄을 저장한다. 네임스페이스와 cert-manager가 준비된 뒤 연락처용 Secret과 Issuer를 적용한다. Issuer는 Argo CD의 관리 범위 밖에 두고 클러스터를 재생성할 때 이 절차를 다시 실행한다. cert-manager는 연락처를 Issuer 스펙과 ACME 등록에 사용한다.

```sh
kubectl -n tourist create secret generic tourist-acme-contact \
  --from-env-file="$TOURIST_SECRET_DIR/acme.env" --dry-run=client -o yaml |
  kubectl apply --server-side -f -
kubectl -n tourist get secret tourist-acme-contact -o jsonpath='{.data.ACME_EMAIL}' |
  node --input-type=module -e '
    import { readFileSync } from "node:fs";
    import { parse } from "yaml";
    const email = Buffer.from(readFileSync(0, "utf8"), "base64").toString().trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("ACME_EMAIL is required");
    const issuer = parse(readFileSync("deploy/k8s/platform/letsencrypt-issuer.yaml", "utf8"));
    issuer.spec.acme.email = email;
    process.stdout.write(JSON.stringify(issuer));
  ' | kubectl apply --server-side -f -
```

## 3. Secret과 공개 CA

Pod별 키는 [매니페스트의 Secret 계약](../../deploy/k8s/README.md#secret-계약)을 참고한다. 필요한 키만 Git 밖의 서비스별 환경 파일 또는 비밀 저장소에서 넘기고, 파일 권한은 600으로 제한한다. 쓰기 전에 현재 Kubernetes 컨텍스트와 네임스페이스를 확인하며 셸 추적을 끈다.

```sh
(
  set -euo pipefail
  for secret in booking-db booking-payment queue-runtime crowd-runtime collector-runtime alloy-grafana; do
    kubectl -n tourist create secret generic "$secret" \
      --from-env-file="$TOURIST_SECRET_DIR/$secret.env" --dry-run=client -o yaml |
      kubectl apply --server-side -f -
  done
)
kubectl -n tourist create configmap supabase-ca \
  --from-file="ca.crt=$SUPABASE_CA_FILE" --dry-run=client -o yaml |
  kubectl apply --server-side -f -
```

환경 파일마다 [Secret 표](../../deploy/k8s/README.md#secret-계약)에 적힌 키를 채운다. booking과 queue의 서명 키를 따로 만들고, queue 입장권에는 32바이트 이상의 별도 Base64 비밀을 생성한다. 아래 파일은 Secret에만 넣는다.

```sh
kubectl -n tourist create secret generic booking-jwt \
  --from-file="private.pem=$TOURIST_SECRET_DIR/booking-private.pem" \
  --from-file="kid=$TOURIST_SECRET_DIR/booking-kid" --dry-run=client -o yaml |
  kubectl apply --server-side -f -
kubectl -n tourist create secret generic queue-signing \
  --from-file="private.pem=$TOURIST_SECRET_DIR/queue-private.pem" \
  --from-file="public.pem=$TOURIST_SECRET_DIR/queue-public.pem" \
  --from-file="kid=$TOURIST_SECRET_DIR/queue-kid" --dry-run=client -o yaml |
  kubectl apply --server-side -f -
```

`queue-kid`는 개행 없이 저장한다. queue-app은 `queue-runtime`의 `TOURIST_QUEUE_TICKET_SECRET`과 `queue-signing`의 두 PEM 파일을 읽는다. booking은 `http://queue-app:8081/holiday/.well-known/jwks.json`에서 입장권 공개 키를 읽는다. queue-app의 관리자 검증에 쓸 반대 방향 주소는 `http://booking-app:8080/member/.well-known/jwks.json`이다. queue-app의 `TOURIST_QUEUE_ADMIN_JWKS_URL`은 관리 토큰의 서명과 `aud=support-admin`을 검증하는 데 쓴다. Gateway는 외부 `GET /admin/queue`를 queue-app에 직접 전달한다. crowd가 받는 공개 경로는 `/admin/traffic`이다.

queue-app의 `TOURIST_QUEUE_ADMIN_JWKS_URL`과 crowd의 `CROWD_JWKS_URL`을 booking Service의 같은 JWKS 주소로 설정한다. 배포할 이미지에서 관리 JWT 검증 규칙을 확인한다.

- ES256 서명과 `kid`를 요구한다. 발급자는 `tourist-member`, 대상은 `support-admin`, `sub`·`jti`는 UUID, `role`은 `DEMO` 또는 `OWNER`다.
- `exp`·`iat`를 요구한다. `iat`는 현재보다 최대 30초 뒤까지, `exp-iat`는 최대 15분이다. 표시용 클레임은 선택이다.
- JWKS 캐시는 10분이다. 새 `kid`는 30초 최소 간격으로 즉시 갱신하고, 조회 실패 후 재시도는 10초 이내에 허용한다. 검증에 필요한 JWKS를 얻지 못하면 `503 UPSTREAM_UNAVAILABLE`, 토큰이 틀리면 `401`이다. 운영 JWKS 주소가 로컬 기본값이면 앱 시작이 실패해야 한다.

권한 600인 `booking-admin.env`에는 `TOURIST_ADMIN_OWNER_PASSWORD`를 넣는다. 다음 명령은 Terraform 출력으로 대상 AKS를 찾고 실제 Pod CIDR을 `TOURIST_ADMIN_TRUSTED_PROXIES`에 넣는다. 클러스터를 재생성한 뒤에도 같은 명령을 실행한다.

```bash
(
  set -euo pipefail
  group=$(terraform -chdir=infra/azure output -raw resource_group_name)
  cluster=$(terraform -chdir=infra/azure output -raw cluster_name)
  pod_cidrs=$(az aks show --resource-group "$group" --name "$cluster" \
    --query "join(',', networkProfile.podCidrs || [networkProfile.podCidr])" --output tsv)
  if [[ -z "$pod_cidrs" || "$pod_cidrs" == None ]]; then
    printf '%s\n' 'AKS did not return a Pod CIDR.' >&2
    exit 1
  fi
  umask 077
  secret_file=$(mktemp "$TOURIST_SECRET_DIR/booking-admin.XXXXXXXX")
  trap 'unlink "$secret_file"' EXIT
  cat "$TOURIST_SECRET_DIR/booking-admin.env" > "$secret_file"
  printf '\nTOURIST_ADMIN_TRUSTED_PROXIES=%s\n' "$pod_cidrs" >> "$secret_file"
  kubectl -n tourist create secret generic booking-admin \
    --from-env-file="$secret_file" --dry-run=client -o yaml |
    kubectl apply --server-side -f -
)
```

booking-app의 Ingress NetworkPolicy는 Envoy 및 같은 Namespace의 queue·crowd Pod에만 8080을 연다. Envoy의 `X-Forwarded-For` 끝에 실제 직전 피어가 붙는지 확인한다. 이 신뢰 범위에는 허용된 내부 앱도 들어간다. Vercel 경유 요청에서 외부 피어는 Vercel 송신 IP일 수 있다.

`crowd-runtime.env`에는 두 Pod가 공유하는 별도의 랜덤 서비스 토큰 `TOURIST_QUEUE_CROWD_TOKEN`을 넣는다. crowd 배치 뒤 `crowd-state`에 UID/GID 10001이 쓸 수 있는지 확인한다. 관제 및 생성 API는 운영자와 데모 JWT로, queue 내부 경로는 서비스 토큰과 bot 헤더로 확인한다. 외부 Gateway에서는 내부 경로가 연결되지 않는다.

Kafka 내부 리스너는 booking·queue Pod만 쓴다. Grafana OTLP 목적지와 인증은 `alloy-grafana`에 넣는다.

## 4. GHCR와 Argo CD

승인한 `main` 변경을 GitHub에 올린 뒤 이미지 워크플로가 성공하는지 확인한다. 첫 발행 뒤 배포 대상 패키지의 익명 읽기 권한을 확인한다. 워크플로는 전체 커밋 SHA 태그를 사용하며, 모든 이미지 빌드가 성공하면 태그만 변경하는 PR을 연다. GitHub Actions에서 PR 생성 허용이 필요하다. 브랜치 생성 후 실패하면 기존 커밋을 재사용해 PR 열기를 다시 시도한다. 병합 전에 이미지 SHA가 배포할 소스를 가리키는지 확인한다.

```sh
kubectl create namespace argocd
kubectl apply --server-side -n argocd \
  -f https://raw.githubusercontent.com/argoproj/argo-cd/v3.6.3/manifests/install.yaml
kubectl wait --timeout=5m -n argocd deployment/argocd-server --for=condition=Available
```

Argo CD는 클러스터 내부에서 접근한다. [Supabase 초기화](#6-supabase-도쿄와-초기-마이그레이션), Secret·CA, `site.env`, 태그 PR 병합이 끝난 뒤 `kubectl apply --server-side -f deploy/argocd/tourist.yaml`을 실행한다. Application은 `main`의 `deploy/k8s`를 자동 동기화한다. Kafka, Redis, Alloy, 프록시 2개와 `tourist-api` 인증서, booking·queue 준비 상태를 확인한다. `kubectl -n tourist get kafkatopic`에서 예약·입장 토픽 3개가 모두 Ready인지 확인한다. 세 토픽은 로컬 Kafka 4.1.2와 같은 파티션 3개, 복제 1개, 시간 보존 7일로 설정했다. 운영에서는 각 파티션에 512 MiB 크기 상한도 적용한다. 디스크 사용량을 점검하고 T13 발행량에 맞춰 용량 또는 보존을 함께 검토한다. [Argo CD 설치 안내](https://argo-cd.readthedocs.io/en/stable/getting_started/)

### 통합 이미지와 kind 리허설

1. T09 `d2ed7cf`의 PVC 기동 수정과 HTTP `/ready`를 포함한 통합 소스의 전체 SHA를 `RELEASE_SHA`에 넣는다. GitHub Actions가 발행한 네 이미지의 태그가 모두 그 SHA인지 확인한다. 다이제스트를 저장할 파일 경로를 `CROWD_IMAGE_EVIDENCE`에 넣는다.
2. OCI revision 라벨을 대조하고 그 이미지를 setgid 볼륨에서 실행한다. 스모크 시험은 배포 태그 PR을 병합하기 전에 끝낸다.

```bash
(
  set -euo pipefail
  repository=ghcr.io/lebind12/tourist-crowd
  : "${RELEASE_SHA:?}" "${CROWD_IMAGE_EVIDENCE:?}"
  if [[ ! "$RELEASE_SHA" =~ ^[0-9a-f]{40}$ ]]; then
    printf 'Use the full release SHA.\n' >&2
    exit 1
  fi
  pulled=$(docker pull --platform linux/amd64 "$repository:$RELEASE_SHA")
  digest=$(awk '$1 == "Digest:" { print $2 }' <<< "$pulled")
  if [[ ! "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]; then
    printf 'The registry pull did not return one digest.\n' >&2
    exit 1
  fi
  crowd_image="$repository@$digest"
  metadata=$(docker image inspect --format '{{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}' "$crowd_image")
  if [[ "$metadata" != "linux/amd64 $RELEASE_SHA" ]]; then
    printf 'Unexpected crowd image platform or revision: %s\n' "$metadata" >&2
    exit 1
  fi
  printf '%s %s\n' "$RELEASE_SHA" "$crowd_image" | tee "$CROWD_IMAGE_EVIDENCE"
  deploy/k8s/test-crowd-volume.sh "$crowd_image"
)
```

기존 로컬 후보는 같은 권한으로 기동함을 입증했다. 배포할 통합 이미지의 다이제스트·SHA에 대한 시험 결과는 별도로 기록한다.

3. kind 실행 파일, 노드 이미지, Cilium 또는 Calico 매니페스트와 컨테이너 이미지를 준비한다. 기본 CNI를 끈 별도 kind 클러스터에 정책 엔진을 설치한다. 같은 SHA의 앱 이미지와 Envoy Gateway·Strimzi·Kafka·Redis·테스트 PostgreSQL 이미지를 로컬로 로드한다. 운영 자격 증명 대신 로컬 DB, 시험용 JWT·queue PEM·Secret을 쓴다. 노드에 서비스·데이터 풀 레이블을 주고 PVC를 지원하는 StorageClass를 확인한다. Azure 공개 IP와 ACME 설정은 로컬 Gateway 설정으로 교체한다.
4. crowd·queue·booking이 모두 준비 상태가 되는지, Envoy가 붙인 실제 레이블로 각 허용 경로를 통과하는지, 무관한 Pod와 외부 요청의 차단 경로가 막히는지 확인한다. queue PEM, KafkaTopic 3개의 Ready, 관제·트래픽 JWT의 유효/오류 응답, crowd PVC 재기동을 기록한다.

### 상담 런타임 없는 릴리스 검사

저장소 루트에서 렌더와 이미지 목록을 검사한다. 새 DB에 상담 역할·스키마 없이 세 Flyway 이력이 생기는지 확인한다.

```bash
npm ci
kubectl kustomize deploy/k8s > /tmp/tourist-release.yaml
node deploy/k8s/check-release.mjs < /tmp/tourist-release.yaml
docker build --platform linux/amd64 -f deploy/images/crowd.Dockerfile -t tourist-release-check:crowd crowd
TOURIST_CROWD_SMOKE_IMAGE=tourist-release-check:crowd deploy/k8s/validate.sh
docker pull grafana/alloy:v1.22.0
docker pull python:3.12-slim-bookworm
deploy/k8s/test-alloy.sh
npm --prefix frontend ci
npm --prefix frontend run build
```

로컬 이미지 빌드는 [CI 매트릭스](../../.github/workflows/t12-images.yml)의 컨텍스트와 Dockerfile을 사용한다. Java 두 이미지는 `--build-arg APP=booking-app` 또는 `APP=queue-app`을 준다. 운영 플랫폼은 `linux/amd64`다. ARM kind에서는 같은 소스를 `linux/arm64` 이미지로 빌드해 `kind load docker-image`로 넣는다.

로컬 PostgreSQL에서 `deploy/supabase/bootstrap.sql`을 적용한다. booking-app이 준비된 다음 collector 이미지의 `tourist-collector sample load`로 관광지·숙소·교통과 예매 재고를 준비한다. 명절에 좌석 몇 개만 필요한 경우 격리 DB에 `deploy/local/holiday-booking-fixture.sql`을 적용한다. 프로덕션 빌드를 제공하고 `/api/*`를 로컬 Gateway로 연결한 주소에서 브라우저 시험을 실행한다.

```bash
npx playwright install chromium
TOURIST_RELEASE_ORIGIN=http://127.0.0.1:5279 \
  node --test frontend/e2e/release-without-support.pw.mjs
```

- [ ] 릴리스 태그 PR의 네 이미지 SHA와 GHCR의 실제 이미지·다이제스트를 대조한다. 기존 Application을 갱신할 때는 Argo CD가 관리하던 T10 리소스의 prune 목록을 확인하고 수동 생성 Job·Secret 및 기존 DB는 운영 기록에 따라 처리한다.
- [ ] AKS와 Gateway의 공인 IP·인증서, Supabase Session pooler TLS, Argo CD 동기화, Vercel의 빌드·API 재작성·회원 쿠키를 각 대상에서 확인한다.
- [ ] 토스 테스트 결제창·승인·웹훅, 공공데이터 적재, Grafana Cloud OTLP 수신과 대시보드 네 개 확인은 해당 테스트 계정으로 실행한다.

## 5. Vercel 프로젝트

Root Directory는 `frontend`, Framework는 Vite, 빌드는 `npm run build`, 출력은 `dist`로 지정한다. T06 목업 코드가 저장소 루트의 `collector/sample/route_shapes.geojson`을 가져오므로 Root Directory 밖의 파일을 빌드에 포함하는 Vercel 설정을 켠다.

| 환경 변수 | Production과 연결할 Preview에 넣을 값 |
|---|---|
| `TOURIST_API_HOST` | Azure `api_host` FQDN. 스킴·포트·경로 없이 설정한다. |
| `VITE_TOSS_CLIENT_KEY` | 토스 테스트 클라이언트 키. |

T08의 좌석·결제 화면은 프로덕션 빌드에 포함된다.

토스 콘솔에는 `https://<api_host>/lodging/payments/webhook`와 `https://<api_host>/transport/payments/webhook`를 등록한다. 서버 테스트 시크릿 키는 `booking-payment`에 둔다.

첫 배포나 Git 자동 배포는 API와 TLS가 준비된 뒤 사용자 승인으로 연결한다. Vercel의 `/api/system/ping`에 200이 오는지 확인하고, 명절·관리 진입점과 `X-Robots-Tag: noindex`, 로그인 재발급 쿠키를 점검한다. 브라우저에서 관리 홈과 기존 상담 관리 주소가 대기열 관제로 열리는지 확인한다. **숙소 결제·대사** 화면에서 결제 상태와 대사 기록을 읽고 명절 예매는 대기열 관제에서 확인한다. `/api/support/conversations`와 `/api/project/search`는 Gateway에서 404를 반환해야 한다. [Vercel 프로그램 설정](https://vercel.com/docs/project-configuration/vercel-ts) · [ADR 0012](../adr/0012-frontend-apps.md)

## 6. Supabase 도쿄와 초기 마이그레이션

1. 도쿄 프로젝트의 Connect 패널에서 Session pooler `aws-1-ap-northeast-1.pooler.supabase.com:5432/postgres`를 확인한다. 호스트 접두어는 패널 값을 따른다. 공유 풀러 사용자 이름은 `<role>.<project-ref>`이고, `project-ref`는 DB 안에서 만든 실제 역할 이름에 포함하지 않는다. Java JDBC가 준비된 구문을 사용하므로 초기 환경은 세션 모드로 통일한다. 트랜잭션 모드 `6543`은 별도로 호환성을 확인한 뒤에 검토한다. [세션 풀러와 사용자 이름](https://supabase.com/docs/guides/database/connecting-to-postgres)
2. Dashboard에서 SSL 강제를 켠다. Database Settings에서 내려받은 공개 루트 CA를 `SUPABASE_CA_FILE`로 참조하고, 관리 접속과 애플리케이션 연결 모두 `verify-full`로 확인한다. [Supabase SSL과 psql](https://supabase.com/docs/guides/database/psql)
3. 새 DB에서만 [bootstrap.sql](../../deploy/supabase/bootstrap.sql)을 프로젝트 관리자 역할로 실행한다. 다섯 역할의 암호는 아래 이름으로 기존 비밀 저장소에서 환경에 넣는다. 스키마가 이미 있으면 소유자와 권한을 조회하고 기존 상태를 사용한다.

```sh
: "${TOURIST_MIGRATOR_PASSWORD:?}" "${MEMBER_APP_PASSWORD:?}" "${LODGING_APP_PASSWORD:?}" \
  "${TRANSPORT_APP_PASSWORD:?}" "${BOOKING_APP_PASSWORD:?}"
PGHOST="$SUPABASE_POOLER_HOST" PGPORT=5432 PGDATABASE=postgres \
  PGUSER="postgres.$SUPABASE_PROJECT_REF" PGSSLMODE=verify-full PGSSLROOTCERT="$SUPABASE_CA_FILE" \
  psql -X -f deploy/supabase/bootstrap.sql
```

`psql` 관리자 암호는 프롬프트 또는 권한 600의 `PGPASSFILE`을 사용한다. SQL은 `tourist_migrator` 소유의 `member`, `lodging`, `transport` 스키마를 만들고 각 서버 계정에 해당 스키마 데이터 권한을 준다. 첫 모놀리스의 `booking_app`은 회원·숙소·교통 쓰기 권한을 상속한다. 역할 암호 및 접속 문자열은 출력·커밋하지 않는다.

| 소비자 | 풀러 연결 설정 |
|---|---|
| booking-app 런타임 | `SPRING_DATASOURCE_USERNAME=booking_app.<project-ref>`, `BOOKING_APP_PASSWORD` |
| 승인된 booking-app Flyway 작업 | `TOURIST_MIGRATION_ENABLED=true`, `TOURIST_MIGRATION_USERNAME=tourist_migrator.<project-ref>`, `TOURIST_MIGRATOR_PASSWORD` |
| 두 Java 연결 URL | `SPRING_DATASOURCE_URL`과 `TOURIST_MIGRATION_URL`에 `jdbc:postgresql://<pooler-host>:5432/postgres?sslmode=verify-full&sslrootcert=/run/ca/supabase/ca.crt` |
| collector | `TOURIST_PG_HOST=<pooler-host>`, `TOURIST_PG_PORT=5432`, `TOURIST_PG_DATABASE=postgres`, `TOURIST_DB_ROLE_SUFFIX=<project-ref>`와 스키마별 암호를 쓴다. 접미사를 비우면 로컬 이름을 쓴다. CA와 `verify-full`은 Pod에 설정돼 있다. |

일반 앱 기동은 Flyway를 실행하지 않는다. 신규 스키마 또는 버전은 배포 전에 승인된 별도 마이그레이션 작업에서 적용한다. 마이그레이션 작업은 명시적인 migrator 연결로 실행하고, 실행 전후 Flyway 이력을 읽어서 대조한다.

4. T06·T07 예약 이벤트, T08 명절, T09 관리를 포함한 `main` 이미지로 빈 Supabase에 처음 배포한다. booking-app을 한 인스턴스로 시작하고 `member`, `lodging`, `transport` 마이그레이션의 성공과 준비 상태를 확인한다. 이미 V30이 적용된 DB를 첫 배포에 재사용하면 그보다 낮은 회원 버전이 누락될 수 있다. 이 순서에서 out-of-order 설정은 필요 없다.

```sql
SELECT 'member' AS schema_name, installed_rank, version, success
FROM member.flyway_schema_history
UNION ALL
SELECT 'lodging', installed_rank, version, success FROM lodging.flyway_schema_history
UNION ALL
SELECT 'transport', installed_rank, version, success FROM transport.flyway_schema_history
ORDER BY schema_name, installed_rank;
```

`member`에서 V7과 V20–V22가 V30보다 먼저 있고 모든 행의 `success`가 참인지 확인한다. 각 스키마의 버전을 전체 병합 커밋의 SQL 파일 목록과 대조한다. 서울과 도쿄 간 DB 왕복 지연은 T13에서 측정한다. 역할별 세션 풀러 한도와 전체 DB 연결 한도를 아래 배치 상한과 대조한다.

| 소비자 | 연결 예산 |
|---|---:|
| booking 런타임 HPA 최대 4 Pod × 4 | 16 |
| collector CronJob 두 개 × 1 | 2 |
| **상시 서비스와 예약 작업** | **18** |
| Flyway 마이그레이션 | **순차 실행으로 1 추가** |

Flyway 연결은 새 booking Pod의 시작 중 런타임 풀과 겹칠 수 있다. 자동 확장, 롤링 교체, 운영 접속 여유도 별도로 확보한다.

## 7. 수집기 활성화

1. `bootstrap.sql` 및 세 스키마의 Flyway 성공을 확인한다. [수집 안내](data-collection.md)에 따라 관광지·축제·숙소·교통과 T06의 `transport.route_shape`를 적재한다.
2. 적재에 쓴 `normalized/attractions.jsonl`을 `collector-data` PVC의 `/app/data/normalized/attractions.jsonl`에 복사한다. 필요하면 같은 PVC를 `/app/data`에 마운트한 임시 Pod(UID/GID 10001, `fsGroup: 10001`, `tar`가 있는 이미지)를 만들어 `kubectl cp`한다. 그 UID에서 파일이 읽히고 `/app/data/state`가 쓰이는지 확인한다. 임시 Pod는 수동 Job 전에 정리한다.
3. `collector-runtime`의 공공데이터 키·풀러 호스트·프로젝트 접미사·스키마 계정 암호를 확인한다. 두 CronJob에서 수동 Job을 각각 만들고 하나씩 완료를 확인한다.

```bash
(
  set -euo pipefail
  for cron in collector-daily collector-roll; do
    job="$cron-check-$(date +%s)"
    kubectl -n tourist create job "$job" --from="cronjob/$cron"
    kubectl -n tourist wait --for=condition=complete "job/$job" --timeout=60m
  done
)
```

4. 두 Job의 종료 상태와 데이터 갱신 결과가 맞으면 Git의 `deploy/k8s/collector.yaml`에서 각각 `suspend: false`로 바꾸고 동기화한다. Argo CD의 self-heal이 수동 패치를 되돌린다.

## 8. Grafana와 클러스터 지표

Grafana Cloud에서 도쿄 OTLP 엔드포인트·Basic 인증과 대시보드 편집 권한이 있는 서비스 계정 토큰을 준비한다. `alloy-grafana`는 OTLP 전송에 쓰고, 대시보드 URL·토큰과 폴더 UID는 Git 밖 권한 600의 `grafana-dashboards.env`에 `GRAFANA_DASHBOARD_URL`, `GRAFANA_DASHBOARD_TOKEN`, `GRAFANA_FOLDER_UID`로 넣는다. 대상 목록을 확인한 뒤 승인 시 업로드한다.

```sh
python3 deploy/observability/upload-dashboards.py
python3 deploy/observability/upload-dashboards.py --apply \
  --env-file "$TOURIST_SECRET_DIR/grafana-dashboards.env"
```

대시보드에서 `job="tourist/booking-app"` 등 앱의 OTLP 메트릭·로그·추적이 같은 시간 범위에 들어오는지 확인한다. 클러스터 지표는 T13 때 `kubectl top nodes`, `kubectl top pods -n tourist --containers`, `kubectl get hpa,pods -n tourist -o wide`를 타임스탬프와 함께 남긴다. 노드별 남은 CPU 크레딧은 Azure Monitor의 서비스·데이터 풀 VMSS **CPU Credits Remaining** 지표를 본다. Kafka 토픽 상태와 PVC 여유, Redis `INFO memory`, Pod 재시작·OOMKilled도 같은 시간대에 기록한다. 현재 Alloy는 앱 OTLP를 수집하며 이 클러스터 지표를 Grafana Cloud로 전송하는 별도 수집기는 구성하지 않았다.

## 9. 2026-12-19 중지와 재생성

1. 예약과 결제 확인을 마치고 쓰기를 중단한다. T16에서 준비할 Vercel 정적 중지 안내를 먼저 배포 승인받고 홈·명절·관리 딥링크에서 확인한다. 안내에는 중지 상태와 다시 볼 수 있는 방법을 표시한다. 안내가 있는 배포를 활성화한 뒤 AKS를 내리고, 재개 때 API 확인 뒤 정상 Vercel 배포로 되돌린다.
2. Supabase는 보존한다. 종료 시점의 서비스 스키마를 Git 밖의 접근 제한·암호화 저장소에 백업한다. `PGHOST`, `PGDATABASE`, `PGUSER`, `PGPORT`, `PGSSLMODE=verify-full`, `PGSSLROOTCERT`, `PGPASSFILE`은 위 Supabase 관리 연결을 사용한다.

```sh
umask 077
pg_dump --format=custom --no-owner --no-acl \
  --schema=member --schema=lodging --schema=transport \
  --file="$BACKUP_DIR/tourist-service.dump"
pg_restore --list "$BACKUP_DIR/tourist-service.dump" > "$BACKUP_DIR/tourist-service.list"
```

DB 역할·비밀번호·확장 생성은 백업과 분리한다. 복원 리허설은 별도 빈 DB에 `bootstrap.sql`을 적용하고 TOC 목록에서 이미 생성된 세 스키마의 `SCHEMA` 항목을 제외한 뒤 `pg_restore --dbname=postgres --no-owner --no-acl --use-list="$RESTORE_LIST" --exit-on-error "$BACKUP_DIR/tourist-service.dump"`로 실행한다. 복원 접속은 대상 DB의 `tourist_migrator.<project-ref>`로 하며, 다른 DB에 연결하지 않았는지 확인한 뒤 실행한다. 복원 대상 DB에서 Flyway 이력, 객체 소유권·앱 권한, 주요 테이블 건수를 검증한다. 기존 Supabase를 그대로 재사용할 때는 덤프를 복원하지 않고 기존 이력을 확인한다.
3. `kubectl -n argocd delete application tourist --cascade=orphan --ignore-not-found --wait=true`로 자동 동기화를 멈춘다. collector CronJob을 중지하고 실행 중인 Job을 마친다. crowd 실행을 중지한 뒤 Deployment를 0으로 줄인다. PVC에 쓰기를 마치면 수집기 활성화 절차의 임시 Pod로 `normalized/`와 `state/`를 반출한다. crowd의 실행 기록, 필요한 Redis 대기열·Kafka 상태와 ACME 계정 Secret도 같은 보호 수준으로 별도 보관한다.
4. 현재 Kubernetes 컨텍스트와 Azure 구독을 확인한다. 자동 동기화가 중지된 것을 확인하고 Gateway를 삭제한다. 이후 Envoy LoadBalancer Service가 사라지고 Azure에서 공개 IP의 연결이 비워질 때까지 기다린다.

```bash
(
  set -euo pipefail
  terraform -chdir=infra/azure init -backend-config=state.tfbackend
  AZURE_RESOURCE_GROUP=$(terraform -chdir=infra/azure output -raw resource_group_name)
  INGRESS_IP_NAME=$(terraform -chdir=infra/azure output -raw ingress_ip_name)
  : "${AZURE_RESOURCE_GROUP:?}" "${INGRESS_IP_NAME:?}"
  kubectl -n tourist delete gateway tourist --ignore-not-found --wait=true
  envoy_services=$(kubectl get service -A \
    -l 'gateway.envoyproxy.io/owning-gateway-name=tourist,gateway.envoyproxy.io/owning-gateway-namespace=tourist' -o name)
  if [[ -n "$envoy_services" ]]; then
    printf 'Envoy Services still exist:\n%s\n' "$envoy_services" >&2
    exit 1
  fi
  attachment=$(az network public-ip show --resource-group "$AZURE_RESOURCE_GROUP" \
    --name "$INGRESS_IP_NAME" --query ipConfiguration.id --output tsv)
  if [[ -n "$attachment" ]]; then
    printf 'The public IP still has an attachment: %s\n' "$attachment" >&2
    exit 1
  fi
  terraform -chdir=infra/azure plan -destroy -var-file=account.tfvars -out="${TOURIST_WORK_DIR:?}/destroy.tfplan"
  terraform -chdir=infra/azure show "$TOURIST_WORK_DIR/destroy.tfplan"
)
```

조회가 실패하면 파괴 계획 전에 명령이 종료된다. Envoy Service나 연결 ID가 남으면 컨트롤러의 정리 상태를 확인하고 같은 블록을 다시 실행한다.
5. 위 블록이 성공한 뒤 대상 구독·그룹과 별도 예산 상태를 확인한다. T16에서 승인한 파괴 계획을 적용한다. Terraform은 AKS를 지운 뒤 공개 IP를 지운다.

```sh
terraform -chdir=infra/azure apply "${TOURIST_WORK_DIR:?}/destroy.tfplan"
```

원격 상태 Storage, 별도 예산 상태, Supabase, GHCR 이미지, Grafana는 유지한다. 재생성은 같은 작업 디렉터리에서 같은 상태 키와 `name_prefix`를 사용한다.

```sh
terraform -chdir=infra/azure init -backend-config=state.tfbackend
terraform -chdir=infra/azure plan -var-file=account.tfvars -out="$TOURIST_WORK_DIR/recreate.tfplan"
terraform -chdir=infra/azure show "$TOURIST_WORK_DIR/recreate.tfplan"
terraform -chdir=infra/azure apply "$TOURIST_WORK_DIR/recreate.tfplan"
terraform -chdir=infra/azure output api_host
```

### 재생성 확인표

- [ ] Terraform 출력의 IPv4, FQDN, 리소스 그룹, IP 이름을 기록한다. 기존 `site.env`와 Vercel 호스트에 바뀐 값이 있으면 갱신한다.
- [ ] 새 AKS 컨텍스트에서 운영자, Secret·CA와 Issuer를 복원한다. [Secret 생성 명령](#3-secret과-공개-ca)으로 새 Pod CIDR을 반영한다. ACME 계정을 복원할 경우 Issuer보다 먼저 넣는다.
- [ ] Supabase Flyway 이력과 데이터 권한을 확인한다. 롤아웃에서 booking-app이 마이그레이션을 적용하고 준비 상태가 되는지 확인한다.
- [ ] Argo CD Application을 적용하기 전에 Git의 collector 일정 상태를 확인한다. 볼륨을 복원해야 하면 해당 워크로드를 0개 또는 중지 상태로 먼저 동기화하고, 복원 후 활성화 커밋을 적용한다.
- [ ] collector·crowd 볼륨과 필요한 Redis·Kafka 상태를 복원한다. Job·토픽·PVC·Pod 준비 상태, TLS와 예약·명절·관리 시나리오를 확인한다. 이후 Vercel 일반 배포로 복귀한다.
- [ ] Azure Cost Management와 `tourist-credit-guard`에서 남은 VM·디스크·IP 비용을 확인한다.
