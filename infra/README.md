# Azure 인프라

[ADR 0013](../docs/adr/0013-infra-deploy.md)에 따라 `azure/`는 AKS와 공개 IP를, `azure/budget/`는 구독 예산 알림을 관리한다. 예산을 별도 Terraform 상태에 두어 클러스터를 끄는 동안에도 알림을 유지한다.

각 구성에서 `account.tfvars.example`과 `state.tfbackend.example`을 복사해 구독 및 상태 저장소 설정을 채운다. 상태는 클러스터 리소스 그룹과 별개인 Azure Storage 컨테이너에 저장한다. 예시 파일의 상태 키는 서로 다르다. 실제 상태 인프라 생성과 예산 가져오기는 2단계에서 한다.

```sh
terraform -chdir=infra/azure fmt -check -recursive
terraform -chdir=infra/azure init -backend=false
terraform -chdir=infra/azure validate
terraform -chdir=infra/azure/budget init -backend=false
terraform -chdir=infra/azure/budget validate
```

시스템 풀은 B 계열을 지원하지 않는다. 서비스 풀과 Kafka 데이터 풀은 Bsv2를 쓴다. 배포 전에 시스템 풀 SKU의 Azure 리전 가용성과 가족별 vCPU 할당량을 확인한다. 기본값에서 상시 10 vCPU, 서비스 풀 최대 확장과 부하 시험 VM을 합쳐 16 vCPU다. 업그레이드 중 추가 노드가 필요할 수 있다. [AKS 시스템 풀 요구사항](https://learn.microsoft.com/en-us/azure/aks/use-system-pools)
