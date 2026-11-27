---
title: 프로젝트 개요와 문서 지도
date: 2026-11-27
type: guide
area: [project]
status: accepted
related: [docs/planning/2026-11-27-service-planning.md]
---

# 프로젝트 개요와 문서 지도

## Tourist

국내 관광지에서 출발해 주변 숙소와 그곳으로 가는 철도·고속버스까지 사이트 안에서 예약하는 여행 서비스. 백엔드 학습과 포트폴리오가 목적이며, 동시성·결제·명절 예매 대기열을 깊게 다루고 로직을 관리 페이지에서 투명하게 공개한다. 상세: [서비스 기획](../planning/2026-11-27-service-planning.md).

## 현재 상태

- 서비스 기획: 확정. 예약·결제 백엔드는 [Java / Spring Boot](../adr/0002-booking-backend-framework.md)로 확정했다. 서버 구조, 인증, 명절 대기열, 결제 복구, 상담, 프론트엔드, 인프라, 시험 전략은 [ADR 0005~0014](../adr/0005-server-stages.md)로 확정했다. 다음은 구현 계획 작성이다.
- 진행 중: 기록 하네스 구현 (`records-harness` 브랜치, [계획](../plans/2026-11-27-records-harness.md)).

## 문서 지도

| 위치 | 내용 |
|---|---|
| `docs/guides/` | 작업 규칙: [역할](roles.md), [개발](development.md), [검토](review.md), [기록](records.md), [그림](diagrams.md) |
| `docs/planning/` | 서비스 기획 |
| `docs/specs/` | 기능별 설계 문서 |
| `docs/plans/` | 구현 계획 |
| `docs/adr/` | 아키텍처 결정 기록 |
| `docs/diagrams/` | 그림 원본(D2), 테마, 글꼴 |
| `docs/devlog/` | 대화별 개발 일지 |
| `docs/conversations/` | 대화 원문 (자동) |
| `docs/troubleshooting/` | 문제 해결 기록 |
| `docs/experiments/` | 실험·측정 결과 |
| `docs/changes/` | 전후 비교 (자동) |
| `docs/assets/captures/` | 캡처 원본 (자동) |
