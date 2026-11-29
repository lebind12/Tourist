# 명절 대기열과 관리자 트래픽 통합 시연

관리자와 승객에게 같은 대기열을 보여 주려면 브라우저의 대기열 요청, 트래픽 생성기, 관제가 같은 queue-app과 Redis를 사용해야 한다. 이 시연의 관제 행사와 승객 주소는 모두 `t08-task7-approval`이다.

| 화면 | 주소 |
| --- | --- |
| 관리자 트래픽 | http://127.0.0.1:62752/admin/traffic |
| 명절 예매 | http://127.0.0.1:62752/holiday/t08-task7-approval |
| 기존 명절 예매 북마크 | http://127.0.0.1:5328/holiday/t08-task7-approval |

자동 입력된 공개 관리자 계정으로 로그인한다. 이 로컬 빌드는 **혼잡**을 기본 선택한다. 혼잡 카드가 선택됐는지 확인하고 **실행 → 대기열 관제로 바로 가기**를 누른다. 가상 대기 인원이 쌓이는 것을 확인한다. **트래픽 생성**의 **명절 예매 열기**를 눌러 새 탭을 열고 **줄 서기**를 누른다. 이 로컬 주소의 명절 예매 진입은 런처의 `--event`를 사용한다. 새 승객의 순번이 1보다 크고 감소하는 동안 관제에는 실제·가상 대기자가 함께 나온다. 입장 후 **체험 계정으로 바로 시작 → 좌석 보기**로 실제 운행편의 좌석을 확인할 수 있다. 같은 origin의 메뉴를 열면 브라우저가 관제에 표시하는 내 표식도 공유된다. 관리자 화면에서 **중지**를 눌러 시연을 마친다.

## 다시 실행

기존 승인 booking 앱의 PostgreSQL, Kafka, Redis와 서명 키 경로를 유지한다. 기본 포트는 booking 18280, queue 18281, crowd 62712, 통합 브라우저 62752다. 기존 5328 Vite가 18280과 18281을 가리키면 그 프로세스는 그대로 둔다. 18281과 62752를 넘기기 전에 그 포트를 사용하던 시연 프로세스만 정상 종료한다. 공용 컨테이너는 그대로 둔다.

1. 승인용 현재 queue-app에서 사용하는 환경 변수를 권한 `0600`의 JSON 파일에 준비한다. 기존 Redis 포트, 입장권 비밀과 개인·공개 키 경로 및 키 ID를 사용한다. 예약 앱은 같은 공개 키를 계속 검증한다.

   | 변수 | 값의 출처 |
   | --- | --- |
   | `TOURIST_REDIS_PORT` | 승인용 예약·대기열 시연에서 사용하던 Redis |
   | `TOURIST_QUEUE_TICKET_SECRET`, `TOURIST_QUEUE_JWT_{KID,PRIVATE_KEY_PATH,PUBLIC_KEY_PATH}` | 해당 queue-app의 기존 보안 설정 |
   | `TOURIST_KAFKA_BOOTSTRAP_SERVERS`, `TOURIST_QUEUE_ADMISSION_CONSUMER_GROUP` | 기존 예약 이벤트 연결과 소비자 그룹 |
   | `TOURIST_QUEUE_CROWD_TOKEN` | 이 연결에 새로 지정할 별도 임의 서비스 토큰 |

2. 통합 브랜치에서 JDK 21로 queue-app을 빌드하고 기존 시연의 공개 토스 클라이언트 키를 지정해 프런트를 빌드한다. 서비스 자격증명은 로그나 저장소에 두지 않는다.

   ```sh
   (cd backend && ./gradlew :queue-app:bootJar)
   npm ci --prefix frontend
   VITE_HOLIDAY_TRAFFIC_DEMO=true npm run build --prefix frontend
   uv sync --locked --project crowd
   ```

3. booking 앱이 실행 중일 때 통합 시연을 띄운다. 두 경로는 같은 loopback 프런트에서 열린다.

   ```sh
   uv run --locked --project crowd python deploy/local/holiday-traffic-demo.py \
     --queue-env "$QUEUE_DEMO_ENV" --state-dir "$QUEUE_DEMO_STATE"
   ```

기동 전 승인 행사가 열려 있는지 확인한다. 실행 중에는 booking 카탈로그 전체를 전달하고 열린 승인 행사의 입장 정원과 처리 한도만 20,000명, 회차당 36명으로 바꾼다. 승인 행사가 닫히거나 사라져도 다른 행사 갱신과 종료·삭제 처리는 계속된다.

생성기와 대기열 처리기는 각각 한 회차를 수행한 뒤 약 1초를 기다린다. **보통**은 한 회차에 최대 15명을 추가하므로 대기 인원이 주기 사이에 0명이 될 수 있다. **혼잡**은 800명을 목표로 한 회차에 최대 45명을 추가한다. 목표에 가까워지면 남은 자리만 채운다. **오픈 직후**는 비어 있는 대기열에 최대 1,500명을 한 번에 추가한다. 관제 상단에서 실제로 실행 중인 프리셋 이름을 확인할 수 있다. 관제의 입장 속도는 직전 완료 초에 발급한 입장권 수다. 대기 순번을 전진시킨 수와 가상·실제 방문자 중 입장권을 발급받은 수는 이탈과 처리 시점 때문에 차이가 난다.

처리 한도를 30명에서 36명으로 높여 혼잡 상태의 대기는 유지하면서 순번이 더 빨리 줄도록 했다. 대기 인원은 혼잡 프리셋의 목표 800명을 넘겨 채우지 않는다.

실제 행사 데이터, 운행편, 좌석 정원, 예약과 결제는 기존 booking 앱을 사용한다. 시연을 중지하면 연결한 queue-app과 crowd가 함께 종료된다. 다시 실행할 때는 이전 명령이 종료되고 62752, 18281, 62712 포트가 해제된 뒤 같은 명령을 실행한다.

## 격리 브라우저 검증

저장소 루트에서 Playwright를 설치한다. 서비스 앱 빌드용 프런트엔드 의존성은 앞의 절차에서 설치한다.

```sh
npm ci
npx playwright install chromium
```

승인 환경과 다른 Redis, 상태 디렉터리, 프런트 62753, queue 62811, crowd 62812를 사용한다. 브라우저 시험은 기존 로컬 booking에 시험용 체험 계정과 세션을 만든다. 운행편과 좌석 조회까지만 진행한다. 아래 예는 승인용 환경 파일을 읽고 Redis 포트만 새 컨테이너로 바꾼 비공개 사본을 만든다. `QUEUE_DEMO_ENV`는 앞에서 준비한 승인용 환경 파일의 경로다.

```sh
isolated_dir=$(mktemp -d "${TMPDIR:-/tmp}/tourist-holiday-check.XXXXXX")
isolated_redis=$(docker run --detach --rm --publish 127.0.0.1::6379 redis:7.4-alpine)
redis_address=$(docker port "$isolated_redis" 6379/tcp)
redis_port=${redis_address##*:}
(
  umask 077
  python3 - "$QUEUE_DEMO_ENV" "$isolated_dir/queue-env.json" "$redis_port" <<'PYTHON'
import json
import sys
from pathlib import Path

source, destination, port = sys.argv[1:]
environment = json.loads(Path(source).read_text())
environment["TOURIST_REDIS_PORT"] = port
environment.pop("TOURIST_QUEUE_ADMISSION_CONSUMER_GROUP", None)
with Path(destination).open("x") as target:
    json.dump(environment, target)
PYTHON
)
uv run --locked --project crowd python deploy/local/holiday-traffic-demo.py \
  --queue-env "$isolated_dir/queue-env.json" --state-dir "$isolated_dir/state" \
  --web-port 62753 --queue-port 62811 --crowd-port 62812 --queue-profiles local
```

`--queue-profiles local`은 입장 종료 Kafka 소비자를 띄우지 않는다. 이벤트 소비 자체를 검증할 때는 `local,reservation-events`를 사용하고 격리 환경 파일에 별도의 `TOURIST_QUEUE_ADMISSION_CONSUMER_GROUP`을 지정한다. 승인 queue의 소비자 그룹은 그대로 둔다.

별도 터미널에서 검증을 실행한다. 혼잡 시작 후 15초부터 120초까지 관제를 표본으로 확인하고, 30초, 65초, 125초에 **명절 예매 열기** 버튼으로 새 승객 탭을 열어 첫 행사 조회, 순번 갱신, 입장과 좌석 조회를 검사한다. 런처의 `--event`를 바꾼 경우 검증 명령에도 같은 행사 ID를 전달한다.

```sh
node frontend/e2e/t08-t09-shared-queue.pw.mjs \
  http://127.0.0.1:62753 /tmp/tourist-shared-queue-captures t08-task7-approval
```

검증 중 실패하면 스크립트는 자신이 시작한 실행 ID로 중지를 시도한다. 공개 계정의 수동 중지 뒤에는 5분 대기와 기존 번호표가 남는다. 새 검증은 빈 Redis와 기존 실행 기록이 없는 상태 디렉터리에서 시작한다. 검증을 마치면 런처를 종료하고 이 검증에서 생성한 Redis 컨테이너만 `docker stop "$isolated_redis"`로 정리한다.
