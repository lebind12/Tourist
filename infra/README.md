# Azure 인프라

[ADR 0013](../docs/adr/0013-infra-deploy.md)에 따라 `azure/`는 AKS와 공개 IP를, `azure/budget/`는 구독 예산 알림을 관리한다. 예산을 별도 Terraform 상태에 두어 클러스터를 끄는 동안에도 알림을 유지한다.

각 구성에서 `account.tfvars.example`과 `state.tfbackend.example`을 복사해 구독 및 상태 저장소 설정을 채운다. 상태는 클러스터 리소스 그룹과 별개인 Azure Storage 컨테이너에 저장한다. 예시 파일의 상태 키는 서로 다르다. 실제 상태 인프라 생성과 예산 가져오기는 2단계에서 한다.

배포 계정의 고유한 `name_prefix`를 정한다. 아래 명령의 `available`이 `true`인지 확인한다. Gateway와 Vercel에는 `api_host`의 호스트 이름을 사용한다. 클러스터를 다시 만들면 같은 호스트 이름에 새 IP가 배정될 수 있다.

```sh
AZURE_SUBSCRIPTION_ID=$(az account show --query id -o tsv)
az rest --method get --query available -o tsv \
  --uri "https://management.azure.com/subscriptions/${AZURE_SUBSCRIPTION_ID}/providers/Microsoft.Network/locations/koreacentral/checkDnsNameAvailability?api-version=2025-05-01&domainNameLabel=${NAME_PREFIX}"
```

기존 `tourist-credit-guard`를 보존하려면 Azure에서 금액·기간·알림 조건을 확인하고 값 파일에 옮긴다. 첫 예산 계획에서 `1 to import, 0 to add, 0 to change, 0 to destroy`일 때 가져온다. 예산이 없는 구독은 `adopt_existing_budget = false`로 설정한다. 적용 후 Azure Portal에서 연간 예산 만료일과 갱신 일정을 확인한다.

```sh
terraform -chdir=infra/azure fmt -check -recursive
terraform -chdir=infra/azure init -backend=false
terraform -chdir=infra/azure validate
terraform -chdir=infra/azure/budget init -backend=false
terraform -chdir=infra/azure/budget validate
```

시스템 풀은 B 계열을 지원하지 않는다. 서비스 풀과 Kafka 데이터 풀은 Bsv2를 쓴다. 배포 전에 시스템 풀 SKU의 Azure 리전 가용성과 계열별 vCPU 할당량을 확인한다. `az aks get-versions --location koreacentral`에서 구성의 Kubernetes 버전을 확인한다. 기본값은 최소 10 vCPU, 서비스 풀을 최대로 늘리고 부하 VM을 켜면 16 vCPU다. 노드 풀을 하나씩 업그레이드할 때 최대 4 vCPU의 여유가 필요하다. [AKS 시스템 풀 요구사항](https://learn.microsoft.com/en-us/azure/aks/use-system-pools) · [노드 풀 롤링 업그레이드](https://learn.microsoft.com/en-us/azure/aks/upgrade-aks-node-pools-rolling)

| 한국 중부 기본 SKU 구성 | Dlsv6 사용 / 한도 10 | Bsv2 사용 / 한도 20 | 지역 사용 / 한도 20 |
|---|---:|---:|---:|
| 기본 최소 | 4 | 6 | 10 |
| 서비스 최대로 확장 | 4 | 10 | 14 |
| 서비스 최대와 부하 VM | 4 | 12 | 16 |
| 위 구성에서 시스템 풀 서지 1대 | 8 | 12 | 20 |
| 시스템 2대에서 같은 서지 사용 | 12 | 12 | 24 |

현재 할당량에서는 시스템 풀을 한 대로 고정한다. Azure가 선택한 등급이나 버전에 시스템 노드 두 대를 요구하면 해당 계열과 지역 한도, 업그레이드 설정을 다시 정한 뒤 적용한다.

T13은 부하 생성 VM의 CPU 크레딧을 결과와 함께 기록한다. CPU 크레딧이 결과를 제한하면 할당량 범위에서 `loadtest.vm_size`를 비버스터블 SKU로 바꾼다.
