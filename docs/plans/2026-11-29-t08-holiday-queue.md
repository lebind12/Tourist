---
title: T08 명절 대기열과 특별 예매 구현 계획
date: 2026-11-29
type: plan
area: [service, holiday, queue]
status: active
related: [docs/plans/2026-11-27-tourist-roadmap.md, docs/plans/2026-11-27-tourist-progress.md, docs/adr/0003-holiday-booking-isolation.md, docs/adr/0004-holiday-sales.md, docs/adr/0008-holiday-queue.md, docs/adr/0006-auth-tokens.md, docs/adr/0014-load-tests.md, docs/planning/2026-11-27-service-planning.md]
---

# T08 명절 대기열과 특별 예매 Implementation Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax for tracking. Task 사양과 이 계획의 해당 Task 절만 수행한다.

**Goal:** 명절 특별 예매의 대기열(대기 신청 → 번호표 → 순번 폴링 → 입장권)을 WebFlux 대기열 서버와 Redis로 만들고, 행사 관리, 대기열 관제 API, 입장권을 받은 사람만 대상 운행편 좌석을 잡는 교통 쪽 검증(T06 뒤)을 붙여, T02에서 승인한 명절 앱과 관리 앱 대기열 관제 화면을 실제 서버에 연결한다.

**Architecture:** [ADR 0008](../adr/0008-holiday-queue.md)이 정본이다. 대기열 서버 `queue-app`은 1단계부터 별도 프로세스(Spring WebFlux, Redis 리액티브 클라이언트)이고, 이벤트 루프 안 블로킹은 BlockHound 시험으로 막는다. 순번 = 내 도착 번호 − 입장 진행 번호이며, 각 인스턴스는 입장 진행 번호를 1초마다 Redis에서 읽어 두고 폴링 요청에는 Redis를 쓰지 않는다. 입장 처리기는 Redis 잠금을 잡은 인스턴스 하나가 1초마다 돌린다. 번호표는 화면 메모리에만 있고(새로고침하면 맨 뒤), 입장권은 대기열 서버가 서명해 교통 서버가 공개 키 목록으로 검증한다. 행사 정의는 교통 모듈(`transport` 스키마)이 갖고 대기열 서버는 교통 쪽 공개 API로 읽는다. 명절 처리 경로는 일반 예약 경로와 분리한다([ADR 0003](../adr/0003-holiday-booking-isolation.md)), 행사 중 대상 운행편 좌석은 특별 예매 전용이다([ADR 0004](../adr/0004-holiday-sales.md)).

**Tech Stack:** T01~T05 그대로 + Spring WebFlux, Spring Data Redis Reactive(Lettuce), BlockHound, Testcontainers Redis, Nimbus JOSE+JWT(입장권 ES256, T03 검증기 재사용).

**Spec:** [서비스 기획](../planning/2026-11-27-service-planning.md) 8·8.1장(2026-11-29 개정), ADR 0003·0004·0006·0008·0014, `contracts/holiday.yaml`, `contracts/admin.yaml`(대기열 관제·행사 부분), T02 명절 앱·관리 앱 화면.

## 범위와 단계

- **1단계(지금, T06과 무관)**: Task 1~5 — 대기열 서버, 입장 처리기, 입장권 서명·공개 키, 대기열 관제 API, 행사 정의·상시 행사 날짜 굴리기, 장애 주입·BlockHound.
- **2단계(T06 교통 예약과 T07 이벤트 뒤)**: Task 6~7 — 교통 서버의 입장권 검증·계정 묶기·계정당 1장·매수 제한·행사 대상 좌석 전용·일반 경로 거절, Kafka 입장 종료 이벤트로 자리 되돌리기, 화면 연결, 직접 사용.
- **제외**: 트래픽 생성기(T09), 쿠버네티스 예약 확장(T12), 정식 부하 실험 L1(T13 — 이번에는 실험용 스위치와 지표까지).

## Global Constraints

- T01~T05의 Global Constraints를 따른다(하네스 영역·루트 package.json 수정 금지, `.gitignore`는 추가만, 경로 지정 커밋, `git add -A` 금지, 푸시 금지, T03 인증 코드 무변경 — 재사용만).
- 브랜치 `feat/t08-holiday-queue`(기준 `main`).
- **Redis 키**(행사별 접두어): `last_seq`(INCR), `pointer`, `pending`(ZSET, 점수=마감 시각, 10초), `active`(ZSET, 점수=만료 시각, 10분), 처리기 잠금(SET NX PX). 정원·초당 최대 입장은 행사 설정.
- **번호표**: 도착 번호 + 행사 + 발급 시각을 서명(대기열 서버 비밀 키, HMAC 또는 ES256 — 선택 이유 메모). 서버는 번호표를 저장하지 않는다. 위조·다른 행사 번호표 거절.
- **폴링**: 응답에 다음 폴링 간격(초)을 준다(순번이 멀수록 길게). 폴링은 Redis를 읽지 않는다(1초 캐시).
- **입장권**: JWS ES256, `aud=transport`, 클레임에 행사·도착 번호·만료(10분)·`jti`. 공개 키 목록은 대기열 서버가 공개. 계정 묶기·계정당 1장은 교통 서버가 처음 사용할 때 한다(2단계).
- **오픈 전**: 대기 신청 거절(계약의 오류 코드). 오픈 시각은 서버 시계(`Clock`) 기준.
- **가상 사용자 표시**: `X-Tourist-Actor: bot` 요청은 관제에서 가상으로 집계(생성기는 T09).
- **장애 주입 스위치**: 폴링 간격 고정(짧게), 블로킹 호출 삽입(실험용, 기본 꺼짐) — [ADR 0014](../adr/0014-load-tests.md) L1.
- 명절 앱 첫 로드 JS gzip 80KB 상한(현재 여유 76바이트) — 화면 연결 Task는 먼저 여유를 확보한다.

## Review Focus

- 순번 계산과 입장 처리기: 여러 인스턴스가 동시에 돌아도 처리기는 하나, `pointer`가 정원·초당 최대를 넘지 않음, pending 10초 마감·active 10분 만료 정리, 처리기 인스턴스가 죽어도 다른 인스턴스가 이어받음. (Task 2)
- 폴링 경로에 Redis·블로킹 접근 없음(BlockHound), 폴링 간격 규칙. (Task 1, 5)
- 번호표·입장권 위조·재사용·다른 행사 거절. (Task 1, 3)
- 관제 숫자의 정의(실제·가상·나 구분, 누적 발급·만료)가 `admin.yaml`·관리 앱 화면과 일치. (Task 4)

---

### Task 1: 대기열 서버 기반과 대기 신청·폴링

- [ ] `queue-app` 설정: Redis 리액티브 연결, 행사 설정 조회 클라이언트(교통 쪽 공개 API — 교통 쪽이 아직 없으면 Task 5 전까지 설정 파일 대역), BlockHound 시험 설정, 서명 키 로딩(`.env`, 키 생성 스크립트는 T03 방식).
- [ ] `holiday.yaml`의 대기 신청(`POST .../queue-tickets`)·순번 조회(`GET .../queue-tickets/{ticketId}`): 도착 번호 INCR, 서명 번호표, 순번·예상 대기 시간·내 뒤 대기자·다음 폴링 간격. 1초 캐시. 오픈 전 거절.
- [ ] Booking-app이 아닌 별도 프로세스로 뜨는지, Vite 개발 프록시 경로(`/api/holiday/...` → queue-app)를 안내에 적는다(프론트 파일은 Task 7에서).
- [ ] 계약 시험(응답을 `holiday.yaml`로 검증), BlockHound 시험(폴링 경로), 위조 번호표 시험.
- [ ] 커밋 `feat(t08): 대기열 서버 대기 신청과 순번 폴링`.

### Task 2: 입장 처리기

- [ ] 1초 주기 처리기: 잠금(SET NX PX, 갱신), 만료 정리(pending 10초, active 10분), 빈자리 = 정원 − (active + pending), 들일 인원 = min(빈자리, 초당 최대), `pointer` 증가, 차례가 된 번호를 pending으로.
- [ ] 입장 요청(`POST .../admission`): 차례가 된 번호표면 입장권 발급(active로 이동), 아니면 아직 차례 아님, pending 마감 지나면 만료(새로 줄 서기 안내).
- [ ] 시험(Testcontainers Redis): 인스턴스 3개 동시 처리기 → 하나만 동작, 처리기 인스턴스 중지 후 다른 인스턴스가 이어받음, 정원·속도 상한, 만료 정리, 시간 주입.
- [ ] 커밋 `feat(t08): 입장 처리기와 입장 요청`.

### Task 3: 입장권 서명과 공개 키 목록

- [ ] 입장권 JWS ES256 발급, `kid`, 공개 키 목록 엔드포인트(내부·외부 경로 결정 메모). T03 공통 검증기(`shared`)로 교통 서버가 검증할 수 있는 형태(검증 시험은 shared 검증기로 작성, 교통 쪽 적용은 Task 6).
- [ ] 시험: 만료·다른 aud·다른 행사·위조 서명 거절.
- [ ] 커밋 `feat(t08): 입장권 서명과 공개 키 목록`.

### Task 4: 대기열 관제 API

- [ ] `admin.yaml`의 대기열 관제(숫자 띠: 대기 인원·입장 속도·누적 발급·만료·남은 좌석(교통 쪽 연결 전에는 행사 정원 기준), 흐름 표본: 단계별 인원과 실제·가상 구분, 누적 수치, 최근 10분 발급·만료 추이). 관리자 인증은 T10 Task 7의 관리자 역할 토큰을 쓰며, 그 전에는 로컬 개발용 대역 인증으로 시험한다.
- [ ] 계약 시험, 수치 정의 문서화(구현 메모).
- [ ] 커밋 `feat(t08): 대기열 관제 API`.

### Task 5: 행사 정의·상시 행사 굴리기·장애 주입

- [ ] 교통 모듈 `transport.holiday_event`(이름, 오픈 일시, 대상 운행 기간, 대상 노선, 정원, 초당 최대 입장, 1인 매수 제한, 상시 여부). 공개 조회(`GET /holiday/events`, `/holiday/events/{id}`)와 운영자 전용 등록·수정·삭제(관리자 역할은 T10 Task 7 뒤 연결, 그 전에는 명령·시드로).
- [ ] 상시 행사 하나를 늘 열어 두고 대상 운행 기간을 매일 앞으로 굴리는 매일 작업(T04에서 옮겨 옴).
- [ ] 장애 주입: 폴링 간격 고정, 블로킹 호출 삽입. 실험용 지표(폴링 처리 수, 이벤트 루프 지연, 처리기 주기 지연) 노출.
- [ ] 커밋 `feat(t08): 명절 행사 정의와 상시 행사, 장애 주입`.

### Task 6: 교통 쪽 특별 예매 (2단계 — T06·T07 뒤)

- [ ] 입장권 검증·첫 사용 시 계정 묶기·계정당 동시 1장·1인 매수 제한, 행사 대상 운행편·좌석 목록과 좌석 홀드(T06 좌석 재고 재사용, 홀드 5분), 결제(T05 결제 처리 재사용), 행사 중 대상 운행편 일반 경로 거절([ADR 0004](../adr/0004-holiday-sales.md)), 결제 완료 시 Kafka 입장 종료 이벤트 → 대기열 서버가 active에서 제거(T07 시설).
- [ ] 커밋 `feat(t08): 교통 서버 특별 예매 검증과 좌석`.

### Task 7: 화면 연결과 직접 사용 준비 (2단계)

- [ ] 명절 첫 로드 JS 여유 확보(상한 80KB 아래로 2KB 이상 여유) 후 명절 앱 연결 모드, 관리 앱 대기열 관제·행사 관리 연결. Vite 프록시·Vercel rewrites 경로.
- [ ] Playwright(연결 모드), 실행 안내, 확인 시나리오, 전후 캡처.
- [ ] 커밋 `feat(t08): 명절 앱과 관제 화면 연결`, `docs(t08): 명절 예매 직접 사용 안내`.

## 검토 지점

- 검토 1: Task 1~3. 검토 2: Task 4~5. 검토 3: Task 6~7, 브랜치 전체.

## 계획 마감

- 확인 시나리오: 오픈 전 줄 서기 불가 → 오픈 → 줄 서기 → 순번 감소 → 새로고침 시 맨 뒤 → 입장 → 로그인 → 좌석 → 결제 / 같은 계정 두 번째 창 → 다른 창 사용 중 / 입장 후 10분 방치 → 입장권 만료 / 관리 앱 관제에서 내 점과 수치 / 행사 대상 운행편을 일반 교통 검색에서 예매 시도 → 거절.
- 사용자 승인: Task 7 직접 사용 승인(T09 트래픽 생성기와 함께 확인할 수 있음).
