---
title: 연결 모드에서 예약 만료 알림이 반영되는 전후
date: 2026-11-29
type: change
area: [events, lodging, frontend]
status: active
related: [2026-11-29-T004, docs/plans/2026-11-29-t07-events-cart.md, deploy/local/reservation-events.md]
---

# 예약 만료 알림 전후

T07 Task 5에서 새 체험 계정의 내 예약 화면을 열고, 숙소 홀드 만료가 회원 표시 행과 알림을 갱신하는지 확인했다.

| 만료 전 | 만료 후 |
| --- | --- |
| ![내 예약에 표시 행과 새 알림이 없는 상태](../assets/captures/2026-11-29/T004/manual/t07-reservation-events/before.png) | ![내 예약과 알림에 만료가 반영된 상태](../assets/captures/2026-11-29/T004/manual/t07-reservation-events/after.png) |

Chromium 1440×900과 같은 체험 계정으로 캡처했다. 화면은 두 장 모두 연결 모드다. 별도 Compose의 PostgreSQL과 Kafka에 시험용 숙소·객실·재고를 준비했다. 만료 시각을 시험 DB에서 앞당긴 뒤 서버가 만료를 처리하도록 했고, 브라우저 시계로 30초 폴링 시점을 진행했다.

만료 알림을 열었을 때 읽음 API는 HTTP 204였다. 상세의 **다시 찾기**를 눌러 해당 숙소 ID를 가진 지도 주소로 이동했다.

![만료 예약 상세와 다시 찾기](../assets/captures/2026-11-29/T004/manual/t07-reservation-events/find-again.png)

직접 사용 시연은 로컬의 [서비스 화면](http://127.0.0.1:5207/)에서 진행한다. 결제 확인 중에서 완료로 바뀌는 흐름, 만료 알림과 **다시 찾기**, 회원 소비자를 멈췄다 다시 켜는 흐름은 [시연과 제어 명령](../../deploy/local/reservation-events.md#승인-시연과-회원-소비자-제어)을 따른다.
