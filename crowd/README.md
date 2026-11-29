---
title: 명절 대기열 트래픽 생성기 로컬 실행
date: 2026-11-29
type: guide
area: [service, holiday, load]
status: active
related: [docs/plans/2026-11-29-t09-traffic.md, contracts/admin.yaml]
---

# 명절 대기열 트래픽 생성기 로컬 실행

T09 1단계의 로컬 관리 API에서 가상 대기자를 만들고, 명절 대기열과 관제 API에서
결과를 확인한다. HTTP 시험과 관리자 화면 시연을 각각 실행할 수 있다.

이 안내의 실행 기준은 `feat/t09-traffic`이다. 묶음 입장은 T08의 행사 마감 상태와
Redis에 저장된 입장권 응답을 공유한다. queue-app과 생성기를 같은 커밋에서 시작한다.

## 새 로컬 환경에서 통합 확인

macOS 또는 Linux에서 실행 중인 Docker 엔진, JDK 21, uv와 Python 3.12, Bash,
OpenSSL을 준비한다.
다음 명령을 저장소 루트에서 실행한다.

```sh
bash deploy/local/t09-traffic-check.sh
```

스크립트는 임시 Redis 컨테이너와 실제 queue-app JAR, 생성기 프로세스를 시작한다.
세 서비스는 `127.0.0.1`에만 연결되며 포트는 터미널의 `Loopback ports` 줄에서
확인한다. 별도 booking-app 없이 재현하도록 `seollal` 행사를 로컬 테스트 설정으로
열고, 초당 2명에게 입장 차례를 준다.

| 순서 | 요청하는 서비스와 경로 | 확인할 값 |
| --- | --- | --- |
| 1 | queue-app `POST /holiday/events/seollal/queue-tickets`와 `GET /holiday/events/seollal/queue-tickets/{ticketId}` | 새 번호표는 HTTP 201이다. 프리셋 시작 전 순번은 0 또는 1이고 관제의 누적 가상 유입은 0명이다. |
| 2 | 생성기 `POST /admin/traffic/runs`에 `{"preset":"BUSY"}` 전송 | HTTP 201이다. 목표 800명, 초당 최대 45명, 최대 남은 시간 600초를 반환한다. |
| 3 | queue-app `GET /admin/queue` | 관제의 실제·가상 대기 합계가 800명이 될 때까지 확인한다. 입장권 발급 누계도 증가한다. |
| 4 | queue-app에서 새 번호표를 발급받고 순번 조회와 관제 조회를 반복 | 순번은 700 이상에서 시작해 입장 처리 뒤 작아진다. 관제에서 실제 대기 인원과 해당 번호표의 `ACTUAL` 표시가 보인다. |
| 5 | 생성기 `DELETE /admin/traffic/runs/{runId}`, queue-app `GET /admin/queue` | `STOPPED`, 남은 시간 0초다. 중지 직후와 2초 뒤의 `totals.simulatedArrivals`가 같다. |
| 6 | 생성기 `GET /admin/traffic/runs/current`와 공개 계정으로 재시작 요청 | `cooldownUntil`은 종료 300초 뒤이며 대기 중 시작 요청은 HTTP 429다. |
| 7 | 관리자로 생성기 `POST /admin/traffic/runs`에 1초 `CUSTOM` 요청 후 현재 상태 조회 | 새 실행을 시작할 수 있고, 1초 설정 후 `FINISHED`와 남은 시간 0초를 확인한다. |

확인 결과가 JSON으로 출력된다. 스크립트가 끝나거나 중단되면 해당 실행에서 띄운
두 프로세스와 Redis 컨테이너를 정리한다. 로그와 마지막 실행 상태는 출력된 임시 폴더에
남는다. 이미 대기열에 들어간 가상 사용자는 중지 뒤에도 기존 입장·만료 규칙에 따라
처리된다.

## 관리자 화면에서 실행

1. 별도 Git 작업 트리에서 승인된 `main`의 `be199c1`을 체크아웃하고
   [예약 앱 실행 안내](../README.md#로컬-실행)에 따라 booking-app을 시작한다.
   PostgreSQL과 예약 앱은 시연 전용 로컬 포트를 사용한다.
   예약 앱에 `TOURIST_ADMIN_OWNER_PASSWORD`를 설정하면 `admin-owner`로도 로그인할 수 있다.
2. 이 작업 트리의 루트에서 프런트엔드 의존성을 설치하고 시연을 시작한다. 아래 예시는
   예약 앱이 `127.0.0.1:18080`에서 실행 중일 때의 명령이다.

   ```sh
   npm ci --prefix frontend
   bash deploy/local/t09-traffic-check.sh --admin-ui http://127.0.0.1:18080
   ```

   스크립트가 시연용 Redis, queue-app, crowd, Vite를 별도 포트에 띄운다. 출력된
   `/admin/traffic` 주소를 브라우저에서 연다. 시연 종료는 스크립트 터미널에서
   `Ctrl+C`로 한다.
3. 공개 계정 `admin-demo`와 `tourist-demo`로 로그인한다. **혼잡**을 실행한 뒤
   새로고침해 실행 상태가 유지되는지 확인한다. **대기열 관제로 바로 가기**를 눌러
   가상 대기 인원과 남은 시간을 확인한다.
4. 트래픽 생성 화면으로 돌아와 **중지**한다. **중지됨**, 재실행 가능 시각, 비활성
   **실행** 버튼이 표시된다. 공개 계정의 **세부 설정**은 잠겨 있다. 공개 계정은
   실행 종료 뒤 5분이 지나면 프리셋을 다시 시작할 수 있다.
5. 운영자 계정으로 로그인해 지속 시간을 5초로 설정하고 **세부 설정으로 실행**을
   누른다. 설정한 시간이 지나면 **완료됨**이 표시된다.

실행 중 대기열 요청이 실패하면 **대기열 장애**가 표시된다. 공개 계정은 30초 뒤
마지막 프리셋을 다시 실행할 수 있다.

브라우저는 booking-app의 관리자 세션을 사용한다. Vite 개발 서버는
`/member/.well-known/jwks.json`으로 서명과 역할을 검증한다. 서버 환경의
`CROWD_PUBLIC_TOKEN`, `CROWD_ADMIN_TOKEN`, `TOURIST_QUEUE_LOCAL_ADMIN_TOKEN`을
각 관리 요청에 사용한다. 스크립트가 세 값을 생성한다. upstream과 Vite는
루프백 주소에서 실행한다.

서버 오류를 확인하려면 새 시연을 `CROWD_MAX_WAITING=800`으로 시작하고
**오픈 직후**를 실행한다. 화면에 허용 범위 오류가 나타난다. 이 시연의 `seollal`
행사는 queue-app 시험 데이터다. 명절 앱의 행사 카탈로그와 실제 구매·결제·취소는
선행 통합 뒤 함께 연결한다.

## 기존 로컬 대기열에 연결

1. [대기열 서버 실행 안내](../backend/queue-app/README.md)에 따라 로컬 Redis,
   booking-app, 서명 키를 준비한다. queue-app 환경에 `TOURIST_QUEUE_CROWD_TOKEN`과
   관제용 `TOURIST_QUEUE_LOCAL_ADMIN_TOKEN`을 설정한다. 다음 명령으로 queue-app을 실행한다.

   ```sh
   cd backend
   ./gradlew :queue-app:bootRun --args='--server.address=127.0.0.1 --server.port=18081 --spring.profiles.active=local'
   ```

2. 다른 셸의 저장소 루트에서 queue-app에 사용한 `TOURIST_QUEUE_CROWD_TOKEN`을
   설정한다. `CROWD_ADMIN_TOKEN`, `CROWD_PUBLIC_TOKEN`, `TOURIST_QUEUE_CROWD_TOKEN`의
   세 값은 모두 서로 달라야 한다. 다음 명령으로 생성기를 실행한다.

   ```sh
   export CROWD_QUEUE_INTERNAL_URL=http://127.0.0.1:18081/internal/queue
   uv run --locked --project crowd python -m tourist_crowd --port 18082
   ```

3. 요청용 셸에 `CROWD_PUBLIC_TOKEN`과 `TOURIST_QUEUE_LOCAL_ADMIN_TOKEN`을 설정한다.
   아래 명령으로 혼잡 프리셋을 시작한다. 응답의 `id`를 `RUN_ID`에, 생성한 방문자
   번호표의 `id`를 `TICKET_ID`에 넣는다.

   ```sh
   QUEUE_URL=http://127.0.0.1:18081
   CROWD_URL=http://127.0.0.1:18082
   curl --noproxy '*' -sS -X POST "$CROWD_URL/admin/traffic/runs" \
     -H "Authorization: Bearer $CROWD_PUBLIC_TOKEN" \
     -H 'Content-Type: application/json' -d '{"preset":"BUSY"}'
   curl --noproxy '*' -sS "$QUEUE_URL/admin/queue" \
     -H "Authorization: Bearer $TOURIST_QUEUE_LOCAL_ADMIN_TOKEN"
   curl --noproxy '*' -sS -X POST "$QUEUE_URL/holiday/events/seollal/queue-tickets"
   curl --noproxy '*' -sS "$QUEUE_URL/holiday/events/seollal/queue-tickets/$TICKET_ID"
   curl --noproxy '*' -sS -X DELETE "$CROWD_URL/admin/traffic/runs/$RUN_ID" \
     -H "Authorization: Bearer $CROWD_PUBLIC_TOKEN"
   curl --noproxy '*' -sS "$QUEUE_URL/admin/queue" \
     -H "Authorization: Bearer $TOURIST_QUEUE_LOCAL_ADMIN_TOKEN"
   sleep 2
   curl --noproxy '*' -sS "$QUEUE_URL/admin/queue" \
     -H "Authorization: Bearer $TOURIST_QUEUE_LOCAL_ADMIN_TOKEN"
   curl --noproxy '*' -sS "$CROWD_URL/admin/traffic/runs/current" \
     -H "Authorization: Bearer $CROWD_PUBLIC_TOKEN"
   ```

   가상 대기 인원과 새 방문자 순번을 관제와 번호표 조회에서 비교한다. 중지하고
   `GET /admin/queue`를 두 번 호출해 누적 가상 유입이 더 늘지 않는지 확인한다.
   확인을 마치면 실행한 queue-app과 생성기 셸에서 `Ctrl+C`로 종료한다.

## 1단계에서 허용하는 실행 설정

- 목표는 실제 방문자와 가상 사용자를 합한 전체 대기 인원이다. Redis에서 최신 전체 인원을
  다시 확인하고 부족한 수만 추가한다. `NORMAL`은 목표 300명에 초당 최대 15명,
  `BUSY`는 800명에 초당 최대 45명이다.
  `OPENING`은 최대 1,500명까지 부족분을 한 묶음으로 넣는다. 0명 수락은 다음 주기에
  다시 신청하고 양수를 수락하면 추가 투입을 끝낸다.
- 관리자 `CUSTOM` 설정은 최대 600초, 한 번에 목표 1,500명, 초당 45명이다.
  `CROWD_MAX_WAITING`을 더 낮게 설정하면 해당 상한보다 큰 프리셋과 세부 설정의
  시작 요청에 HTTP 400을 반환한다. `purchase: true`와 속도 상한을 넘는 요청도
  HTTP 400이며 응답의 `detail`에서 이유를 읽을 수 있다.
- 생성기는 `/var/tmp/tourist-crowd-<queue-app 포트>/run.json`에 마지막 실행을
  저장한다. 같은 호스트에서 같은 대기열 포트를 사용하면 작업 디렉터리와 관리 API 포트가
  달라도 실행 소유권과 5분 대기 기록을 공유한다. 다른 생성기가 소유 중이면 새 프로세스는
  서버를 열기 전에 종료한다. 강제 종료 뒤 재시작하면 이전 실행을 중지 상태로 복원한다.
  상태 디렉터리는 실행 사용자 소유의 권한 `0700`인 실제 디렉터리여야 한다.
  로컬 Redis 대상 하나당 queue-app 한 개를 전제로 한다. 같은 Redis를 쓰는 다른
  포트의 queue-app에는 별도 실행 잠금과 대기 기록이 생긴다.
- 이전 버전에서 전환할 때는 이전 생성기를 종료하고 같은 디렉터리에서 새 생성기를 실행한다.
  이전에 `CROWD_STATE_FILE`을 사용했다면 그 값을 유지해 첫 실행에서 기록을 가져온다.
  가져온 뒤에는 대기열 포트의 상태 파일을 사용한다.
- 생성기의 내부 경로는 로컬 프로필과 루프백 연결에서 별도 토큰과 bot 헤더를 받을 때
  동작한다. 생성기는 `GET /internal/queue/state`, `POST /internal/queue/arrivals`,
  `POST /internal/queue/admissions`를 호출한다. 외부 프록시에는 이 경로를 연결하지
  않는다.

실행 관리 API의 응답 계약은 [관리 OpenAPI](../contracts/admin.yaml)에서 확인한다.

## 배포 계약

crowd는 `tourist` 네임스페이스에 별도 Deployment와 ClusterIP Service로 배치한다.
복제본은 1개로 고정하고 교체 전략은 `Recreate`를 사용한다. 실행 잠금과 대기 기록을
유지하려면 쓰기 가능한 영속 볼륨을 `/var/lib/tourist-crowd`에 마운트한다.
Pod의 UID와 GID는 10001이고, 볼륨에서 해당 계정이 쓰기 가능한지 확인한다. crowd가
그 아래 `state` 디렉터리를 권한 `0700`으로 만든다. HTTP 준비 확인은 Pod의
`GET /ready` 포트 18082를 사용한다. 상태 파일 잠금을 얻은 프로세스가 응답하며,
JWKS나 queue-app은 요청을 처리할 때 확인한다. Gateway에 준비 경로를 공개하지 않는다.

| 대상 | 설정 | 값 또는 용도 |
| --- | --- | --- |
| crowd | 이미지 | `ghcr.io/lebind12/tourist-crowd:<commit SHA>`. Kustomize의 이미지 목록에 추가한다. |
| crowd | `CROWD_PROFILE`, `CROWD_BIND_HOST` | `production`, `0.0.0.0`. 컨테이너 포트는 기본 18082다. |
| crowd | `CROWD_STATE_FILE` | `/var/lib/tourist-crowd/state/run.json`. |
| crowd | `CROWD_QUEUE_INTERNAL_URL` | `http://queue-app:8081/internal/queue`. `queue-app.tourist.svc.cluster.local`도 허용한다. |
| crowd | `CROWD_JWKS_URL` | 필수. `http://booking-app:8080/member/.well-known/jwks.json`. `booking-app.tourist.svc.cluster.local`도 허용한다. |
| crowd, queue-app | 제안 Secret `crowd-runtime`의 `TOURIST_QUEUE_CROWD_TOKEN` | 두 Pod에 동일한 임의의 서비스 토큰을 환경 변수로 주입한다. |
| queue-app | `TOURIST_QUEUE_CROWD_REMOTE_ENABLED` | `true`이면 내부 경로에서 다른 Pod의 연결을 받는다. 이때도 서비스 토큰과 `X-Tourist-Actor: bot`이 필요하다. |
| booking-app | `TOURIST_ADMIN_OWNER_PASSWORD` | 기존 관리자 로그인 계약의 운영자 비밀번호를 Secret에서 주입한다. |

Gateway는 `POST /admin/auth/login`을 booking-app으로 보낸다. Vercel은 기존
`/api/:path*` 재작성으로 Gateway에 전달한다. Gateway에서 아래 경로를 표의
Service로 연결하고 브라우저의 `Authorization` 헤더를 전달한다.

| 메서드와 경로 | 대상 |
| --- | --- |
| `POST /admin/traffic/runs` | crowd의 실행 시작 |
| `GET /admin/traffic/runs/current` | crowd의 실행 조회 |
| `DELETE /admin/traffic/runs/{runId}` | crowd의 UUID 실행 중지 |
| `GET /admin/queue` | queue-app 8081에 직접 전달한다. queue-app이 관리자 JWT를 검증한다. |

queue-app과 crowd는 예약 앱 공개 키로 관리자 JWT의 ES256 서명, 발급자
`tourist-member`, 대상 `support-admin`, UUID인 `sub`·`jti`, 그리고 `DEMO` 또는
`OWNER` 역할을 확인한다. 토큰의 `iat`와 `exp`는 정수 초다. 발급 시각은 최대
30초 뒤까지 허용하고 수명은 0초 초과 15분 이하다. 만료 시각부터는 401이다.
`DEMO`는 프리셋과 대기 정책을 따르고 `OWNER`는 세부 설정을 사용할 수 있다.

키는 성공한 조회부터 10분간 사용한다. 처음 받은 목록에서 요청 키를 확인했으면
직후 새 키가 들어와도 바로 조회할 수 있다. 이후 미등록 `kid` 조회는 30초 간격으로
제한한다. 조회가 실패하면 아직 유효한 캐시 키는 계속 사용하고, 필요한 키를 확인할 수
없는 요청에는 503으로 응답한다. 재조회는 5초 후에 허용한다. 관제의 키 장애 코드는
`ADMIN_JWKS_UNAVAILABLE`이고 카탈로그 장애 코드는 `QUEUE_CATALOG_UNAVAILABLE`이다.
트래픽 실행의 키 장애 코드는 `UPSTREAM_UNAVAILABLE`이다.

예약 앱의 서명 키를 바꾸기 전에 신규 공개 키를
`tourist.auth.signing.retired-public-keys` 목록에 먼저 넣어 양쪽 서비스가 조회할 수
있게 한다. 서명 키를 교체할 때는 이 목록에 이전 공개 키를 둔다. 이전 키로 마지막 관리자 토큰을 발급한 뒤 최소 15분 동안 두 공개 키를 함께 게시한다. 같은 키가 회원
토큰에도 쓰이므로 이전 공개 키 제거 시점은 회원 토큰의 만료 조건도 따른다.
서비스마다 이전 목록의 캐시가 있을 수 있으므로 새 서명 키로 전환하기 전 두 조회
경로에서 키가 반영될 시간을 둔다(미등록 키 재조회 30초, 전체 캐시 10분).

crowd는 가상 인원을 채우고 입장권을 처리하기 위해 Service 토큰으로
`/internal/queue/{state,arrivals,admissions}`를 호출한다. 이 경로를 Gateway에
연결하지 않는다. NetworkPolicy에는 Gateway에서 crowd로 들어오는 18082와
crowd에서 queue-app 8081, booking-app 8080 및 클러스터 DNS로 나가는 연결을 허용한다.
queue-app의 기존 공개 대기열 경로에도 해당 서비스의 기존 Gateway 규칙이 필요하다.

### 내부 서비스 토큰 교체

crowd와 queue-app은 시작할 때 `TOURIST_QUEUE_CROWD_TOKEN` 하나를 읽는다. Secret을
갱신해도 이미 실행 중인 프로세스에는 반영되지 않는다. 계획된 점검 시간에 두 서비스를
같이 교체한다.

1. 트래픽 시작 요청을 일시 중지한다. 실행 중인 작업은 관리자 API로 중지하고
   `GET /admin/traffic/runs/current`에서 종료 상태를 확인한다.
2. 이전 Secret 버전을 복구할 수 있는지 확인하고 Secret을 새 값으로 갱신한다.
   queue-app의 모든 복제본과 crowd를 재시작한다. 두 서비스의 롤아웃 완료와 준비
   상태를 확인한다. crowd는 기존 상태 볼륨을 사용한다.
3. 내부 `GET /internal/queue/state`가 새 자격증명으로 모든 queue-app 복제본에서
   200을 반환하고 이전 자격증명으로 거절되는지 확인한다. 내부 bot 헤더를 포함하고
   자격증명과 응답 헤더를 로그에 남기지 않는다. 관리자 세션으로 관제와 실행 조회를
   확인한 뒤, 검증용 소량 실행을 시작하고 중지한다. 검증이 끝나면 시작 요청을 재개한다.
4. 검증에 실패하면 시작 요청을 중지한 상태에서 이전 Secret을 복원한다. queue-app의
   모든 복제본과 crowd를 다시 재시작한 뒤 이전 값으로 3번 확인을 반복한다. 노출된
   자격증명은 복원하지 않고 새 값으로 양쪽 교체를 다시 진행한다.

### 로컬 관리자 트래픽 시연

로컬 Vite의 관제 요청도 queue-app으로 직접 전달한다. 개발 서버가 관리자 세션을
검증한 뒤 로컬 관제 토큰을 붙인다. 실행 요청에는 역할에 맞는 로컬 crowd 토큰을
붙인다. 개발 서버의 키 캐시, 회전, 재시도 간격은 운영과 같다. 등록되지 않은 트래픽
경로는 404, 등록된 경로의 허용되지 않은 메서드는 405를 반환한다. 로컬 업스트림에
연결하지 못하거나 응답 기한을 넘기면 Vite가 502를 반환한다.
`CROWD_ADMIN_TOKEN`과 `CROWD_PUBLIC_TOKEN`은 로컬 전용이다.

이미지를 로컬에서 빌드한 뒤 PVC 권한과 HTTP 준비 상태를 재현할 수 있다.

```sh
python3 crowd/tests/pvc_startup.py tourist-crowd:local
```
