---
title: T03 실제 인증 연결 확인
date: 2026-11-28
type: change
area: [auth, frontend, backend]
status: verified
related: [2026-11-28-T020, docs/plans/2026-11-27-t03-auth.md, docs/changes/2026-11-28-T001-auth-mock.md]
---

# T03 실제 인증 연결 확인

## 대화 번호와 요청

`2026-11-28-T020`에서 인증 화면을 실제 예약 앱과 PostgreSQL에 연결해 브라우저와 HTTP 응답을 확인했다. 검증 환경은 Orca의 프런트엔드 `5317`, 예약 앱 `18087`, 별도 Tourist Compose 프로젝트를 사용했다. 프런트엔드는 `VITE_USE_MOCK=false`로 실행했다.

## 전후 캡처

기존 목업 캡처는 1457×1029, 이번 연결 캡처는 2217×1309다. 같은 `/login` 화면을 각 환경에서 확인했다. 레포의 자동 캡처 대상이 비어 있어 Orca에서 직접 저장했다.

| 목업 | 실제 연결 |
|---|---|
| ![목업 로그인](../assets/captures/2026-11-28/T001/manual/auth-mock/after/login.png) | ![실제 연결 로그인](../assets/captures/2026-11-28/T020/manual/auth-connected/after/login.png) |

## 달라진 점

| 시나리오 | 결과 |
|---|---|
| 가입 → 로그아웃 → 로그인 → `/me` | 가입은 201, 로그인은 200이었고 `/me`에 같은 회원이 표시됐다. [가입 후 내 정보](../assets/captures/2026-11-28/T020/manual/auth-connected/after/signed-up.png) |
| 새로고침 | 재발급과 내 정보 요청이 200이며 세션을 유지했다. [새로고침 뒤 내 정보](../assets/captures/2026-11-28/T020/manual/auth-connected/after/me-restored.png) |
| 두 탭 동시 새로고침 | 두 탭 모두 `/me`를 유지했다. 이번 실행에서 한 탭이 재발급 200을 받고 결과를 방송했으며 두 탭의 내 정보 요청은 모두 200이었다. [탭 1](../assets/captures/2026-11-28/T020/manual/auth-connected/after/parallel-tab-1.png) · [탭 2](../assets/captures/2026-11-28/T020/manual/auth-connected/after/parallel-tab-2.png) |
| 한 탭 로그아웃 → 양쪽 `/login` → `/me` 재접근 | 두 탭 모두 로그인 화면으로 이동했고 보호 경로에 직접 접근해도 이동했다. [로그아웃](../assets/captures/2026-11-28/T020/manual/auth-connected/after/logged-out.png) |
| 체험 계정과 홈 | 체험 계정 이름이 `체험 사용자 NNNN`으로 표시됐다. 홈은 `booking: ok`를 표시했다. [체험 계정](../assets/captures/2026-11-28/T020/manual/auth-connected/after/trial.png) · [홈](../assets/captures/2026-11-28/T020/manual/auth-connected/after/home.png) |
| 사용된 재발급 쿠키 재제출 | 실제 브라우저 로그인에서 받은 쿠키를 최초 회전 후 11초가 지나 재제출하자 401 `REFRESH_REUSED`와 삭제 쿠키가 반환됐다. 현재 쿠키를 가진 브라우저를 새로고침하자 `/login`으로 이동했다. [재사용 후 로그인 화면](../assets/captures/2026-11-28/T020/manual/auth-connected/after/reuse-logged-out.png) |
| 접근 토큰 만료 후 자동 재시도 | `GET /api/member/me 401` → `POST /api/member/auth/refresh 200` → `GET /api/member/me 200` 순서였고, 같은 회원 정보가 표시됐다. [자동 재시도 뒤 내 정보](../assets/captures/2026-11-28/T020/manual/auth-connected/after/expired-token-retry.png) |
| 백엔드 중단 | 예약 앱을 종료한 상태에서 `/me`를 새로고침하자 Vite 재발급 프록시가 500을 반환했다. 화면은 `/me`에 머물며 “서버에 연결할 수 없어요”와 “다시 시도”를 표시했다. [연결 실패](../assets/captures/2026-11-28/T020/manual/auth-connected/after/server-unreachable.png) |

예약 앱 직접 요청인 `POST /member/auth/trial`과 Vite의 `POST /api/member/auth/trial`은 모두 201이었다. 쿠키의 이름 `tourist_rt`와 `Path=/api/member/auth; Max-Age=1209600; HttpOnly; SameSite=Strict` 속성이 같았다. Vite 설정 변경은 필요하지 않았다. 재사용 거부 응답은 `tourist_rt=; Path=/api/member/auth; Max-Age=0; HttpOnly; SameSite=Strict` 삭제 속성을 보냈다.

브라우저 시계를 901초 앞당기는 것과 별도로, 임시 검증용 예약 앱의 주입 Clock을 931초 앞당겼다. 실제 예약 앱이 만료를 판정하며 900초 수명에 30초 오차를 허용하기 때문이다. 정상 `bootRun`은 작업 디렉터리가 `backend/booking-app/`였고, 저장소 루트 기준 상대 키 경로를 환경을 읽을 때 절대 경로로 바꿔 정상 기동했다. 검증용 프런트엔드·예약 앱·Tourist Compose 프로젝트를 모두 종료하고 시험 키와 쿠키 임시 파일을 삭제했다.

## 사용자 직접 확인

운영 코드에는 시계 조작이 없다. 브라우저 콘솔에서 `Date.now`를 901초 앞당기면 목업 모드의 자동 재시도를 바로 볼 수 있다. 실제 연결 모드의 만료는 예약 앱의 시계로 판정한다.

[README 로컬 실행 안내](../../README.md#로컬-실행)대로 저장소 루트에서 Compose와 예약 앱을 시작한다. 이 컴퓨터의 별도 포트 예시는 `TOURIST_PG_PORT=15437`, `TOURIST_REDIS_PORT=16397`, `TOURIST_KAFKA_PORT=19097`이다. 프런트엔드는 `cd frontend && npm ci && VITE_USE_MOCK=false npm run dev -- --host localhost`로 실행하고 `http://localhost:5173/login`을 연다. 새 시험 계정으로 가입한 다음 로그아웃과 로그인, `/me` 새로고침, 두 탭 동시 새로고침, 두 탭 로그아웃, 체험 계정과 홈을 차례로 확인한다. 실제 만료를 확인하려면 한 탭에서 로그인한 뒤 홈에서 931초 기다렸다가 내 정보를 열고 개발자 도구에서 401→200→200을 확인한다. 연결 실패 화면은 프런트엔드를 켜 둔 채 예약 앱을 종료하고 `/me`를 새로고침해 확인한다.
