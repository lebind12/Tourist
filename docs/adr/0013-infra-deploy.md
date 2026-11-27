---
title: AKS·Supabase·Grafana Cloud 구성을 Terraform과 GitOps로 운영한다
date: 2026-11-27
type: adr
area: [infra, deploy, observability]
status: accepted
related: [2026-11-27-T176, docs/adr/0005-server-stages.md, docs/adr/0007-outbox-events.md, docs/planning/2026-11-27-service-planning.md]
---

# ADR 0013 · 인프라, 배포, 관측

## 배경

Azure 종량제 구독에 가입 크레딧 200달러가 있고 2026-12-19에 만료된다(2026-11-27 조회, 사용액 0). 지출 한도가 꺼져 있어 크레딧을 넘으면 카드로 청구된다. koreacentral vCPU 한도는 리전·B 계열 모두 10이다. 레포 `lebind12/Tourist`는 공개다. 크레딧 종료 뒤에는 클러스터를 끄거나, 다른 계정에서 같은 환경을 다시 만들 수 있어야 한다. 일정은 판단 근거로 쓰지 않고 서버 요금과 노드 수는 비교에 넣는다.

## 다섯 살도 이해할 설명

집을 짓는 설계도를 종이에 남겨 둔다. 집을 허물어도 설계도만 있으면 다른 땅에 같은 집을 다시 지을 수 있다. 가구 배치표도 따로 두어서, 새 집이 지어지면 가구가 저절로 제자리에 놓인다. 집 상태를 보는 감시 카메라는 집 밖에 달아서 집에 불이 나도 녹화가 남는다.

## 선택지 비교

### DB

| 선택지 | 장점 | 단점 | 비용 | 되돌리기 난이도 |
|---|---|---|---|---|
| **Supabase 무료 (서울) → 필요 시 Pro** | 크레딧과 무관하게 남는다. pgvector를 바로 쓴다. | 500MB, 일주일 비활성 시 일시 중지, 연결 수 한도, 클라우드 간 지연. | 무료, Pro 월 25달러 | 쉽다 |
| Azure PostgreSQL B1ms | 같은 리전이라 지연이 작다. | 크레딧 종료 후 이전 대상이다. | 22일 약 22달러 | 쉽다 |

### 관측

| 선택지 | 장점 | 단점 | 비용 | 되돌리기 난이도 |
|---|---|---|---|---|
| 클러스터 안 Prometheus·Grafana·Loki | 외부 의존이 없다. 직접 운영 경험이 남는다. | 노드·클러스터 장애 때 관측도 함께 흔들린다. 전용 노드가 필요하다. | 22일 약 31~58달러 | 쉽다 |
| **Grafana Cloud 무료 + 클러스터 안 수집기** | 장애 영역 밖에서 관측한다. 클러스터를 지워도 대시보드가 남는다. | 시계열 1만, 월 50GB, 14일 보존. 외부 계정이 하나 는다. | 무료 | 쉽다 |

### 배포와 인프라

| 선택지 | 장점 | 단점 | 비용 | 되돌리기 난이도 |
|---|---|---|---|---|
| Actions가 직접 `kubectl` 적용 | 단순하다. | 클러스터 관리자 자격이 GitHub에 있다. | 없음 | 쉽다 |
| **Actions(CI) + GHCR + Argo CD(GitOps)** | 자격이 클러스터 밖으로 나가지 않는다. 배포 이력이 커밋으로 남는다. | Argo CD가 메모리를 쓴다. | 없음 | 중간 |
| 포털·CLI 수동 생성 | 처음엔 빠르다. | 다시 만들기 어렵고 기록이 남지 않는다. | 없음 | 쉽다 |
| **Terraform** | 다른 계정에서 같은 환경을 다시 만들고, 끄고, 옮기기 쉽다. | 상태 파일 보관 위치가 필요하다. | 없음 | 중간 |

## 시각화

![전체 인프라 구성](../assets/adr/0013/infra.png)

[D2 원본](../diagrams/adr-0013-infra.d2)

## 결정

- **클러스터**: Azure AKS(koreacentral, Free 관리 등급). 서비스 노드 풀 B2ms + B2s, 자동 확장 최대 4대. 데이터 노드 풀 B2s 1대(taint)에 Kafka. B 계열 vCPU 한도 증설(10 → 20)은 포털에서 직접 요청한다. 예산 알림 `tourist-credit-guard`(267,530원, 실제 75%·95%, 예상 100%)을 걸어 두었다.
- **클러스터 안 구성 요소**: Kafka는 Strimzi 오퍼레이터(KRaft, 브로커 1대). Redis는 대기열 전용 1대(공식 이미지 StatefulSet, AOF). 로그인에는 Redis를 쓰지 않는다. Ingress 컨트롤러는 2개 Pod.
- **비밀 값**: JWT·입장권 개인 키, Vertex 서비스 계정 키, DB 계정, 토스 키, Grafana 토큰은 쿠버네티스 Secret에만 둔다. 저장 암호화를 켜고 서버별 서비스 계정으로 읽기 권한을 나눈다. 공개 레포에는 Secret 이름만 둔다.
- **DB**: Supabase 무료, 서울, 프로젝트 1개에 스키마(member, lodging, transport, support)를 두고 서버별 DB 계정은 자기 스키마만 접근한다. Pod당 연결 수를 작게 고정하고 연결 풀러 주소로 접속한다. 스키마 변경은 Flyway로 관리한다. 상시 공개가 필요한 시점에 Pro로 올린다.
- **관측**: Grafana Cloud 무료. 클러스터에는 Alloy 수집기만 둔다. 모든 서버에 OpenTelemetry(Java 에이전트, Python 자동 계측)를 넣고, Kafka 메시지에 추적 ID를 싣는다. 추적은 평소 10% + 오류·1초 이상 100%, 정식 실험 중 100%(tail 샘플링). 실험 결과는 레포에 스냅샷으로 남긴다.
- **CI/CD**: GitHub Actions(경로 필터, gitleaks), 이미지는 GHCR, 배포는 Argo CD가 `deploy/`를 따라간다. 프론트엔드는 Vercel이 `frontend/`를 직접 배포한다.
- **Terraform**: Azure 자원(AKS, 노드 풀, 공개 IP, 예산 알림, 부하 시험 VM)을 `infra/azure/`에 둔다. 구독 ID, 리전, 이름 접두어, 노드 크기·최대 수는 변수로 빼고, 계정별 값 파일과 상태 파일은 레포에 넣지 않는다. 클러스터 안 구성은 `deploy/`의 매니페스트로 분리해 클라우드를 바꿀 때 `infra/`만 새로 쓴다.
- **레포 구조**: 모노레포. `backend/`(Gradle 멀티 모듈: booking-app, lodging, transport, member, queue-app, shared), `support/`, `crowd/`, `frontend/`, `deploy/`, `infra/`, `loadtest/`. 하네스 영역(`scripts/`, `.claude/`, `.agents/`)은 건드리지 않는다.
- **로컬**: Docker Compose로 PostgreSQL+pgvector, Redis, Kafka만 띄우고 서버는 직접 실행한다. 쿠버네티스 시험은 kind로 한다.
- **공공데이터**: 관광지·축제·추천은 여행·회원 서버, 숙소 기본 정보와 객실·요금은 숙소 서버, 역·시각표와 좌석은 교통 서버가 맡는다. 수집기(Python, `scripts/` 밖)로 대상 지역만 1회 적재하고, 매일 작업은 축제, 추천, 재고 날짜 굴리기, 명절 행사 날짜 굴리기 4개만 둔다. 관광지·숙소·시각표는 필요할 때 수동으로 다시 수집한다. 사진은 주소만 저장한다.

## 결과

- 22일 최대 기준 Azure 요금은 약 143달러(기본 약 105, Kafka 노드 약 29, 시험 약 9)로 예상한다. 배포 시작일부터 계산되므로 실제로는 더 적다.
- 크레딧 종료 뒤 평소에는 `terraform destroy`로 끄고, 시연이 필요할 때 `terraform apply` 후 Argo CD가 서비스를 다시 올린다. 켜 둔 날은 하루 약 6달러다. 다른 클라우드로의 이전 여부는 나중에 정한다.
- Terraform 상태 파일 보관 위치, 대상 지역 목록, 이벤트·API 형식은 구현 계획에서 정한다.
