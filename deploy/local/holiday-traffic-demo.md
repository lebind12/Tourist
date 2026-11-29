# 명절 대기열과 관리자 트래픽 통합 시연

관리자와 승객에게 같은 대기열을 보여 주려면 브라우저의 대기열 요청, 트래픽 생성기, 관제가 같은 queue-app과 Redis를 사용해야 한다. 이 시연의 관제 행사와 승객 주소는 모두 `t08-task7-approval`이다.

| 화면 | 주소 |
| --- | --- |
| 관리자 트래픽 | http://127.0.0.1:62752/admin/traffic |
| 명절 예매 | http://127.0.0.1:62752/holiday/t08-task7-approval |
| 기존 명절 예매 북마크 | http://127.0.0.1:5328/holiday/t08-task7-approval |

자동 입력된 공개 관리자 계정으로 로그인한다. **혼잡 → 실행 → 대기열 관제로 바로 가기**를 누르고 가상 대기 인원이 쌓이는 것을 확인한다. 새 탭에서 명절 예매를 열어 **줄 서기**를 누른다. 새 승객의 순번이 1보다 크고 감소하는 동안 관제에는 실제·가상 대기자가 함께 나온다. 입장 후 **체험 계정으로 바로 시작 → 좌석 보기**로 실제 운행편의 좌석을 확인할 수 있다. 같은 origin의 메뉴를 열면 브라우저가 관제에 표시하는 내 표식도 공유된다. 관리자 화면에서 **중지**를 눌러 시연을 마친다.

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
   npm run build --prefix frontend
   uv sync --locked --project crowd
   ```

3. booking 앱이 실행 중일 때 통합 시연을 띄운다. 두 경로는 같은 loopback 프런트에서 열린다.

   ```sh
   uv run --locked --project crowd python deploy/local/holiday-traffic-demo.py \
     --queue-env "$QUEUE_DEMO_ENV" --state-dir "$QUEUE_DEMO_STATE"
   ```

이 명령은 booking의 행사 카탈로그를 읽어 로컬 queue-app에 전달한다. 승인 행사의 입장 정원과 초당 허용량만 각각 20,000명과 30명으로 바꾼다. 혼잡 프리셋은 초당 45명을 유입시키므로 승객 앞에 가상 대기열이 생기고, 같은 대기열에서 순번이 줄어든다. 실제 행사 데이터, 운행편, 좌석 정원, 예약과 결제는 기존 booking 앱을 사용한다. 시연을 중지하면 연결한 queue-app과 crowd가 함께 종료된다. 다시 실행할 때는 이전 명령이 종료되고 62752, 18281, 62712 포트가 해제된 뒤 같은 명령을 실행한다.

다른 사람의 대기열에 시험 번호표를 더하지 않으려면 검증에 별도 Redis·상태·포트를 사용한다. 실제 booking 앱을 기준으로 확인하되 테스트용 체험 계정으로 좌석 조회까지만 진행한다.

```sh
node frontend/e2e/t08-t09-shared-queue.pw.mjs \
  http://127.0.0.1:62753 http://127.0.0.1:62753 /tmp/tourist-shared-queue-captures
```
