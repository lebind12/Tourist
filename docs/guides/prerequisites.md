---
title: 사용자 사전 준비 목록과 방법
date: 2026-11-29
type: guide
area: [project, infra]
status: active
related: [docs/plans/2026-11-27-tourist-progress.md, docs/plans/2026-11-27-tourist-roadmap.md, docs/adr/0010-payment-unknown.md, docs/adr/0011-support-llm.md, docs/adr/0012-frontend-apps.md, docs/adr/0013-infra-deploy.md]
---

# 사용자 사전 준비 목록과 방법

구현 워커가 대신할 수 없는 계정 가입과 키 발급 목록이다. 2026-11-29부터 사용자의 외부 서비스 값은 저장소 루트 `/.env`와 `/.service_account.json`(둘 다 Git 무시, 권한 600)에 있다. 공공데이터 키는 수집 작업 공간의 `deploy/local/.env`에 있다. 발급한 값은 **채팅에 붙여 넣지 않고** 아래 표의 변수 이름으로 `deploy/local/.env`에만 넣는다(이 파일은 Git이 무시한다). 변수 이름이 `.env.example`에 아직 없으면 그 값을 쓰는 계획에서 추가한다.

## 한눈에 보기

| # | 준비 | 필요한 계획 | 상태 |
|---|---|---|---|
| 1 | 공공데이터포털 API 활용신청과 인증키 | T04 | 완료(2026-11-29) |
| 2 | 토스페이먼츠 테스트 키 | T05 | 완료(`/.env`의 `TOSS_CLIENT_KEY`, `TOSS_SECRET_KEY`) |
| 3 | Azure vCPU 한도 | T12, T13 | 완료(지역 20, Bsv2 20) |
| 4 | Google Cloud(Vertex AI) 프로젝트와 서비스 계정 | T10 | 완료(`/.service_account.json`, 2026-11-29 gemini-3.5-flash·gemini-embedding-001 768차원 호출 확인) |
| 5 | GitHub 원격 저장소 연결 | T12 | 완료(`lebind12/Tourist`, 2026-11-29 `main` 첫 푸시) |
| 6 | Vercel 계정과 프로젝트 | T12 | 계정 완료(CLI 로그인 `lebind12`), 프로젝트 연결은 T12 |
| 7 | Supabase 계정과 프로젝트 | T12 | 완료(무료 플랜 지역 선택 불가로 도쿄 ap-northeast-1, 풀러 `aws-1-ap-northeast-1.pooler.supabase.com` 연결·pgvector 확인) |
| 8 | Grafana Cloud 무료 계정 | T11, T12 | 완료(`/.env`의 표준 변수 `OTEL_EXPORTER_OTLP_*`, 2026-11-29 시험 추적 HTTP 200) |

## 1. 공공데이터포털 (완료)

- 신청한 API: 한국관광공사 국문 관광정보 서비스_GW, 관광지 집중률 방문자 추이 예측 정보, 빅데이터 지역별 방문자수_GW, 국토교통부 (TAGO) 열차정보·고속버스정보, 행정안전부 문화_숙박업 조회서비스.
- 변수: `DATA_GO_KR_SERVICE_KEY`(디코딩 키). 개발 계정은 API마다 하루 1,000건. 전국 수집 절차는 [수집·적재 실행 안내](data-collection.md)(T04 Task 10에서 작성).
- 일 한도를 늘리려면 각 API 상세 페이지의 "활용사례 등록" 후 운영 계정 신청을 한다(심사 며칠).

## 2. 토스페이먼츠 테스트 키 (T05)

1. https://developers.tosspayments.com 에서 회원가입·로그인한다(사업자 등록 없이 테스트 키를 받을 수 있다).
2. 개발자센터 → **API 키** 메뉴에서 **테스트** 탭의 클라이언트 키(`test_ck_…`)와 시크릿 키(`test_sk_…`)를 확인한다. 결제위젯 연동 키와 API 개별 연동 키가 따로 보이면 **API 개별 연동 키**를 쓴다(T05에서 결제 위젯을 쓰기로 바뀌면 다시 안내).
3. `.env`에 넣는다.

| 변수 | 값 |
|---|---|
| `TOSS_CLIENT_KEY` | `test_ck_…` |
| `TOSS_SECRET_KEY` | `test_sk_…` |

- 웹훅 주소 등록은 배포 주소가 생긴 뒤(T12) 개발자센터 → 웹훅에서 한다. 로컬에서는 대사 배치로 대신 확인한다([ADR 0010](../adr/0010-payment-unknown.md)).

## 3. Azure vCPU 한도 (T12, T13)

- 2026-11-29 조율 세션이 `az` CLI로 직접 요청했다. 결과는 이 절 아래 "요청 기록"에 적는다.
- 확인된 사실: 기존 B 계열(Bs v1, `standardBSFamily`)은 Azure가 구형 시리즈로 분류해 **추가 한도를 주지 않는다**(오류 `DeprecatedQuotaType`). 그래서 후속 B 계열(Bsv2, `standardBsv2Family`)과 지역 전체 vCPU(`cores`)를 20으로 요청했다. 이에 따라 T12에서 노드 크기를 B2s/B2ms에서 B2s_v2/B2ms_v2 계열로 바꾼다(ADR 0013 보완 필요).
- 직접 확인하는 방법: Azure 포털 → 구독 → **사용량 + 할당량** → 지역 `Korea Central`, 공급자 `Compute` → `Standard Bsv2 Family vCPUs`와 `Total Regional vCPUs`. 거절되면 같은 화면에서 **증가 요청**을 다시 하거나 지원 요청을 연다.
- 체험(무료 크레딧) 구독은 한도 증가가 거절될 수 있다. 거절되면 종량제로 업그레이드해야 하며, 크레딧은 업그레이드 뒤에도 남는다.

### 요청 기록

| 날짜 | 대상 | 결과 |
|---|---|---|
| 2026-11-29 | `standardBSFamily` 10 → 20 | 거절: `DeprecatedQuotaType`(구형 시리즈) |
| 2026-11-29 | 구독에 `Microsoft.Quota` 공급자 등록 | 완료 |
| 2026-11-29 | `cores`(지역 전체) 10 → 20 | 승인(현재 한도 20) |
| 2026-11-29 | `standardBsv2Family` 0 → 20 | 승인(현재 한도 20) |

## 4. Google Cloud Vertex AI (T10)

상담 서버가 gemini-3.5-flash와 gemini-embedding-001을 쓴다([ADR 0011](../adr/0011-support-llm.md)).

1. https://console.cloud.google.com 에서 프로젝트를 만든다(예: `tourist-support`). 결제 계정을 연결한다(신규 가입 무료 크레딧 사용 가능).
2. **Vertex AI API**를 사용 설정한다(API 및 서비스 → 라이브러리 → "Vertex AI API").
3. IAM → 서비스 계정 만들기 → 역할 `Vertex AI 사용자`(`roles/aiplatform.user`) → 키 → JSON 키 만들기. 내려받은 파일을 `deploy/local/keys/gcp-support.json`에 둔다(이 폴더는 Git이 무시한다).
4. `.env`에 넣는다.

| 변수 | 값 |
|---|---|
| `GCP_PROJECT_ID` | 프로젝트 ID |
| `GOOGLE_APPLICATION_CREDENTIALS` | `deploy/local/keys/gcp-support.json` |
| `VERTEX_EMBEDDING_LOCATION` | `asia-northeast3` |
| `VERTEX_LLM_LOCATION` | `global` |

## 5. GitHub 원격 저장소 (T12)

- Vercel 연결, GitHub Actions(CI), 이미지 저장소(GHCR), Argo CD가 GitHub 저장소를 쓴다. 지금 규칙은 "푸시하지 않는다"이므로, T12 시작 전에 어떤 저장소(공개/비공개, 이름)로 올릴지 정하고 직접 푸시를 승인해야 한다.
- 비밀 값 검사(gitleaks)는 T01 CI에 이미 있다.

## 6. Vercel (T12)

1. https://vercel.com 에서 GitHub 계정으로 가입한다(Hobby, 무료).
2. 프로젝트 가져오기(Import)는 T12에서 함께 한다: Root Directory `frontend`, 빌드 명령 `npm run build`, 환경 변수는 T12 안내대로.
- 무료 한도(월 Edge 요청 100만, 전송 100GB)를 넘으면 30일간 멈춘다. 지도 타일은 Vercel에 두지 않는다([ADR 0015](../adr/0015-map-screen.md)).

## 7. Supabase (T12)

1. https://supabase.com 에서 GitHub 계정으로 가입한다(Free).
2. New project → 지역 **Northeast Asia (Seoul)** → 데이터베이스 비밀번호를 정해 둔다.
3. Project Settings → Database → Connection string에서 **Session pooler** 주소를 확인한다.
4. `.env`(배포용은 T12에서 Secret으로 옮긴다)에 넣는다.

| 변수 | 값 |
|---|---|
| `SUPABASE_DB_URL` | Session pooler 연결 문자열(비밀번호 포함) |
| `SUPABASE_DB_PASSWORD` | 데이터베이스 비밀번호 |

- 무료 프로젝트는 7일 동안 쓰지 않으면 일시 정지된다. 시연 전에 대시보드에서 다시 켠다.

## 8. Grafana Cloud (T11, T12)

1. https://grafana.com 에서 무료 계정을 만들고 스택을 만든다(지역은 가까운 곳, 예: 일본·싱가포르).
2. 스택 → **Connections → OpenTelemetry (OTLP)** 에서 OTLP 엔드포인트, 인스턴스 ID를 확인하고 토큰을 만든다(범위: 메트릭·로그·추적 쓰기).
3. `.env`에 넣는다.

| 변수 | 값 |
|---|---|
| `GRAFANA_OTLP_ENDPOINT` | OTLP 엔드포인트 |
| `GRAFANA_OTLP_INSTANCE_ID` | 인스턴스 ID |
| `GRAFANA_OTLP_TOKEN` | 토큰 |

- 무료 한도: 시계열 1만, 월 50GB, 14일 보존([ADR 0013](../adr/0013-infra-deploy.md)).

## 2026-11-29 정리

- Grafana 값은 OpenTelemetry 표준 변수 `OTEL_EXPORTER_OTLP_ENDPOINT`(도쿄 `otlp-gateway-prod-ap-northeast-0`), `OTEL_EXPORTER_OTLP_PROTOCOL`(`http/protobuf`), `OTEL_EXPORTER_OTLP_HEADERS`(Basic 인증)로 쓴다. 위 8절의 `GRAFANA_OTLP_*` 이름은 쓰지 않는다. 서비스 이름은 서버마다 다르게 두고(`service.name`), 공통 묶음은 `service.namespace=tourist`로 둔다(T11).
- Supabase는 무료 플랜에서 지역을 고를 수 없어 도쿄다. Azure 서울과의 왕복 지연(쿼리당 약 30ms 이상)은 T12에서 ADR 0013 보완으로, 부하 실험에서의 영향은 T13에서 다룬다.
- 공공데이터는 운영 계정 없이 개발 계정 한도로 받는다. 매일 00:20 launchd(`dev.tourist.collect`)가 `collector/scripts/daily-collect.sh`를 실행한다(2026-11-29 등록). 관광지 상세 단계 이후 인허가 전국 CSV와 역·터미널 좌표 CSV가 필요하다([수집·적재 실행 안내](data-collection.md)).
