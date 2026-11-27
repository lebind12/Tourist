---
title: 예약·결제 백엔드에 Java와 Spring Boot를 사용한다
date: 2026-11-27
type: adr
area: [backend, booking, payment]
status: accepted
related: [2026-11-27-agy-002, docs/planning/2026-11-27-service-planning.md, docs/diagrams/adr-0002-frameworks.d2]
---

# ADR 0002 · 예약·결제 백엔드 프레임워크

## 배경

Tourist는 장애를 재현하고 복구 전후에 남은 데이터를 비교하는 과정을 포트폴리오에 담는다. Java/Spring과 Python/FastAPI 모두 익숙하므로, 결제 결과가 불분명한 주문을 복구할 때 어떤 변경을 함께 저장하는지 코드와 테스트로 설명하기 쉬운지를 우선했다.

## 다섯 살도 이해할 설명

매표소에 돈을 냈는데 표를 받기 전에 불이 꺼졌다. 불이 켜지면 직원은 영수증을 찾아 내 자리에 내 이름을 적고 표 한 장을 준다. 장부를 쓰다가 또 불이 꺼져도, 처음부터 확인해 보면 표가 딱 한 장이어야 한다. 우리는 장부에서 함께 고칠 곳을 한데 묶어 보여 주기 쉬운 도구를 골랐다.

## 선택지 비교

비용은 학습과 개발에 드는 노력이다. 되돌리기 난이도는 예약·결제 기능 구현 후 주 프레임워크를 교체하는 경우를 기준으로 한다.

| 후보 | 장점 | 단점 | 비용 | 되돌리기 난이도 |
|---|---|---|---|---|
| Java / Spring Boot | 로컬 거래 기록과 예약 확정을 함께 저장할 범위를 메서드에 표시할 수 있다. | 호출 경로와 예외 종류에 따라 실제 롤백 동작을 확인해야 한다. | 익숙한 환경에서 장애 재현과 통합 테스트에 집중할 수 있다. | 높음. Python이나 TypeScript로 옮기면 비즈니스 로직과 DB 접근 코드를 이식한다. |
| Python / FastAPI | SQLAlchemy 등으로 트랜잭션 시작과 끝을 직접 표현할 수 있다. | API 요청과 백그라운드 복구 작업의 DB 세션 관리 규칙을 따로 설계해야 한다. | 언어와 프레임워크는 익숙하고 DB 도구 조합과 검증에 시간이 든다. | 같은 Python과 DB 도구를 유지하면 중간, 언어 교체는 높음. |
| Python / Django | 기본 ORM으로 원자적 변경과 좌석 행 잠금을 표현할 수 있다. | 테스트의 트랜잭션 환경이 실제 잠금 동작의 오류를 가릴 수 있다. | 도구 조립 부담이 작고 PostgreSQL 통합 테스트가 필요하다. | 중간~높음. 모델과 조회 코드의 Django 의존도에 좌우된다. |
| TypeScript / NestJS | 프론트에 TypeScript를 채택하면 같은 언어로 작성할 수 있다. | 트랜잭션 관리 방식이 선택한 DB 라이브러리에 따라 달라진다. | DB 도구 비교와 복구 작업의 저장 규칙 설계에 시간이 든다. | 같은 ORM을 유지하면 중간, 언어까지 교체하면 높음. |

기술 근거는 각 프레임워크의 공식 문서에서 확인할 수 있다. [Spring 트랜잭션](https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative.html) · [FastAPI 데이터베이스](https://fastapi.tiangolo.com/tutorial/sql-databases/) · [Django 행 잠금](https://docs.djangoproject.com/en/dev/ref/models/querysets/#select-for-update) · [NestJS 데이터베이스](https://docs.nestjs.com/techniques/database)

## 시각화

![후보별 PostgreSQL 접근 도구](../assets/adr/0002/frameworks.png)

[D2 원본](../diagrams/adr-0002-frameworks.d2) · [SVG](../assets/adr/0002/frameworks.svg)

## 결정

예약·결제 백엔드는 Java와 Spring Boot로 작성한다. 익숙한 스택에서 로컬 DB 트랜잭션 경계를 명시하고, 경계 안에서 실패했을 때의 롤백과 복구 재실행 결과를 테스트로 연결할 수 있다는 점을 우선했다.

## 결과

검증 예시는 좌석 하나를 선점한 주문이다. 결제 승인 응답이 끊기면 결제사 기록을 조회해 결과를 확인한다. 승인 내역을 로컬에 반영하다 실패하면 결제 기록 갱신과 예약 확정이 함께 롤백되는지 확인한다. 복구를 반복한 뒤 승인 한 건, 확정 예약 한 건, 배정 좌석 한 개가 남는지가 이 사례의 검증 기준이다. 실제 검증은 구현 후 진행한다.

서버 분리 범위와 대기열 진입 프로세스의 배치 방식은 후속 설계에서 결정한다.
