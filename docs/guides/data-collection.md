---
title: 공공데이터 수집·적재 실행 안내
date: 2026-11-29
type: guide
area: [data, service]
status: accepted
related: [docs/plans/2026-11-29-t04-data.md, docs/plans/2026-11-27-tourist-progress.md]
---

# 공공데이터 수집·적재 실행 안내

## 키 없이 부산 표본 확인

JDK 21, Docker Compose, uv가 필요하다. [README 로컬 실행 절차](../../README.md#로컬-실행)에 따라 PostgreSQL을 띄우고 예약 앱 환경 변수와 서명 키를 준비한다. 이 표본을 운영 DB와 분리된 로컬 DB에서 사용한다.

예약 앱을 한 번 시작하면 Flyway가 서비스별 스키마를 준비한다. HTTP 서버를 열기 전에 마이그레이션만 실행하려면 예약 앱 환경 변수를 불러온 셸에서 다음 명령을 실행한다.

```sh
cd backend
./gradlew :booking-app:bootJar
java -jar booking-app/build/libs/booking-app.jar --spring.main.web-application-type=none
```

저장소 루트에서 다음 명령을 실행한다. 관광지·축제·숙소·교통을 적재하고 서울 날짜 기준으로 60일의 가상 객실·좌석을 생성한다. 표본 집중률의 날짜는 실행일을 시작으로 옮기므로 시연 시점에 예측이 보인다. `--on 2026-11-29`로 날짜를 고정할 수 있다. 원본 수집이 필요한 일반 `load`는 공급자 날짜를 보존한다. [표본의 범위와 출처](../../collector/sample/README.md)

```sh
cd collector
uv run tourist-collector sample load
```

예약 앱을 HTTP 모드로 시작한 뒤 조회한다. 기본 백엔드 주소는 `http://localhost:8080`이다. 브라우저 프록시는 앞에 `/api`를 붙이고 앱에는 제거해 전달한다. 검색에 나온 관광지 ID를 상세 요청의 `1` 자리에 넣는다.

```sh
base=http://localhost:8080
curl -fsS -G "$base/tour/attractions" --data-urlencode 'q=해운대'
curl -fsS "$base/tour/attractions/1"
curl -fsS "$base/tour/attractions/in-bounds?minLat=35.14&minLng=129.14&maxLat=35.17&maxLng=129.18&limit=20"
curl -fsS "$base/tour/recommendations?kind=rising&limit=5"
curl -fsS "$base/tour/recommendations?kind=quiet&limit=5"
```

해운대 상세에서 예측·주변 경관·역을 확인한다. 검색어를 `감천문화마을`로 바꿔 얻은 상세에서는 `crowdForecast` 키 자체가 생략되어야 한다.

## 공공데이터 신청과 로컬 환경

공공데이터포털에서 다음 서비스에 활용신청한 뒤 발급받은 **디코딩 키**를 `deploy/local/.env`의 `DATA_GO_KR_SERVICE_KEY`에 넣는다. 스키마별 적재·생성은 같은 파일의 `MEMBER_APP_PASSWORD`, `LODGING_APP_PASSWORD`, `TRANSPORT_APP_PASSWORD`와 `TOURIST_PG_PORT`를 사용한다. 포털에서 서비스별 승인 상태와 일 한도를 확인한다.

- 지역·관광지·축제·숙소 기본 정보와 숙소 소개·객실·사진·개요를 조회한다. [한국관광공사 국문 관광정보 서비스](https://www.data.go.kr/data/15101578/openapi.do)
- 관광지별 집중률 예측을 조회한다. 방문자수 API는 별도 원본을 확인할 때 사용한다. [관광지 집중률 방문자 추이 예측](https://www.data.go.kr/data/15128555/openapi.do), [지역별 방문자수](https://www.data.go.kr/data/15101972/openapi.do)
- 열차 역·등급·시간표와 고속버스 터미널·시간표를 조회한다. [TAGO 열차정보](https://www.data.go.kr/data/15098552/openapi.do), [TAGO 고속버스정보](https://www.data.go.kr/data/15098522/openapi.do)
- 숙박업 인허가는 공개 사이트에서 지역별 CSV 파일을 내려받을 수 있다. API로 소량 확인할 때는 별도 활용신청을 한다. [숙박업 지역별 CSV](https://file.localdata.go.kr/file/lodgings/info), [숙박업 API](https://www.data.go.kr/data/15155124/openapi.do)

## 전체 수집 순서

저장소의 `collector/`에서 실행한다. 기본 데이터 디렉터리는 `collector/data/`이며, 환경을 나눌 때는 각 명령에 같은 `--data-dir`을 준다. 기준 날짜는 서울 날짜다.

```sh
uv run tourist-collector collect tourapi
uv run tourist-collector normalize attractions
uv run tourist-collector normalize festivals
uv run tourist-collector collect bigdata
uv run tourist-collector normalize crowd

uv run tourist-collector collect tourapi-lodgings
uv run tourist-collector collect license /path/to/lodgings.csv
uv run tourist-collector normalize lodgings
uv run tourist-collector collect lodging-details
uv run tourist-collector normalize lodging-details

uv run tourist-collector collect tago-rail 2026-11-30
uv run tourist-collector collect tago-bus 2026-11-30
uv run tourist-collector normalize transport 2026-11-30 --coordinates /path/to/stations.csv
uv run tourist-collector shapes download-osm
uv run tourist-collector shapes build

uv run tourist-collector load all
uv run tourist-collector generate
```

- TAGO 명령의 날짜를 실제로 조회할 주의 시작일로 바꾼다. 같은 값으로 정제한다. `--coordinates`는 내부 CSV 형식 `kind,source_id,lat,lng,city_code`다. 열차·터미널 ID와 이름을 해당 공공 좌표 자료에 연결한다. 좌표가 없는 역이나 터미널은 연결·시각표에서 제외되고 건수가 출력된다. [국가철도공단 철도역 정보](https://www.data.go.kr/data/15067652/fileData.do), [전국환승센터표준데이터](https://www.data.go.kr/data/15034541/standard.do)
- 인허가 CSV는 CP949와 UTF-8을 받아 필요한 열만 보존한다. 실제 지역 파일의 `최종수정시점`과 API의 `최종수정일자`는 중복 정리에 사용한다. 전국 기관 코드와 시군구 연결은 아래 입력 파일 설명을 따른다.
- 숙소 상세는 TourAPI 숙소별로 소개·객실 반복정보·이미지·공통 상세를 수집한다. 원천에 없는 값은 비어 있을 수 있다. 이후 기본 숙소만 다시 적재해도 이전 상세값을 보존한다.
- OSM 추출본은 로컬에 보관한다. 버스는 OSRM 도로 경로를 사용하며 성공 응답은 재사용한다. 시연 서버를 쓰기 곤란한 환경에서는 `shapes build --offline`으로 버스의 직선 대체를 쓸 수 있다. 철도 그래프가 연결되지 않을 때도 직선이며 `approximate=true`로 보인다.
- 적재는 출처 식별자로 삽입·갱신한다. 원천에서 사라진 숙소·관광지·시각표는 적재로 삭제되지 않는다. 적재나 생성이 작업 중간에 실패하면 같은 데이터로 다시 실행한다. 생성 로그의 `committed`는 해당 서비스의 7일 구간이 커밋되었다는 뜻이다.

## 전국 수집 하루 실행과 macOS 예약

저장소 루트에서 `collector/scripts/daily-collect.sh`를 실행한다. 스크립트는 `deploy/local/.env`를 읽고 위 순서대로 실행한다. `uv`가 PATH에 없으면 미리 설치된 `collector/.venv`의 수집기를 사용한다. 정제 중간 결과는 혼잡·숙소 상세·경로 수집에도 사용된다. TAGO 첫 실행 때 서울 기준 다음 날을 7일 시각표의 시작일로 저장하고, 한도 중단 뒤에도 같은 날짜를 사용한다.

- 인허가 CSV는 `collector/data/inputs/lodgings.csv`에 두거나 `TOURIST_LICENSE_CSV`에 절대 경로를 지정한다. 전국 파일은 공개 다운로드 페이지의 전국 파일 옵션으로 받는다. 좌표 보강 CSV는 `collector/data/inputs/stations.csv`에 두거나 `TOURIST_STATION_COORDINATES`에 절대 경로를 지정한다. 예약 실행에도 적용할 경로는 `.env`에 넣는다. 각 파일에 도달했을 때 파일이 없거나 비어 있으면 해당 단계 이름과 함께 오류를 기록한다. [숙박업 공개 다운로드](https://file.localdata.go.kr/file/lodgings/info)
- 완료한 단계는 `collector/data/state/national/`의 표시로 건너뛴다. CLI가 코드 75를 반환하면 그날 전체 실행을 성공 코드 0으로 마치고, 다음 서울 날짜에 수집기의 체크포인트에서 이어받는다. 같은 서울 날짜에 다시 실행하면 한도 중단 상태를 유지한다. 오류는 해당 단계와 종료 코드를 기록하고 스크립트가 1을 반환한다.
- 최종 적재에는 실행 중인 Docker와 JDK 21이 필요하다. 스크립트가 일반 로컬 Compose의 PostgreSQL을 시작하고 Flyway를 실행한 뒤 전체 적재와 가상 재고 생성을 마친다. 최종 표시는 `collector/data/state/national-done`이다. 개별 단계의 로컬 결과를 수동으로 지우기 전에 해당 단계 표시와 후속 표시도 함께 확인한다.
- 일별 출력은 서울 날짜의 `collector/data/logs/YYYY-MM-DD.log`, 소스별 호출 시도 수와 이어받기 상태는 `collector/data/state/quota.json`에서 본다.

제공한 plist는 현재 작업 공간의 절대 경로를 사용하며 macOS 현지 시각 매일 00:20에 실행한다. 서울 날짜의 한도 초기화 직후에 실행하려면 Mac 시간대를 서울로 맞춘다. 설치를 결정한 뒤 작업 공간 루트에서 아래 명령을 실행한다.

```sh
agent="$HOME/Library/LaunchAgents/dev.tourist.collect.plist"
mkdir -p "$HOME/Library/LaunchAgents" collector/data/logs
cp collector/scripts/dev.tourist.collect.plist "$agent"
launchctl bootstrap "gui/$(id -u)" "$agent"
```

### 운영 Supabase로 이어서 적재

운영 배포에서는 기존 `dev.tourist.collect`의 원본과 한도 기록을 사용한다. 승인한 수집 코드를 고정한 디렉터리의 `daily-collect.sh`를 같은 에이전트에 연결한다. `TOURIST_COLLECTION_ROOT`에는 기존 수집 작업 공간을, `TOURIST_PUBLISH_ENV_FILE`에는 저장소 밖 권한 600 파일을 지정한다. 파일에는 `collector-runtime`의 DB 접속 변수와 세 스키마별 암호, `PGSSLMODE=verify-full`, Supabase CA를 가리키는 `PGSSLROOTCERT`를 넣는다.

이 모드에서는 전국 수집 체크포인트를 유지하고 한도에 도달한 날에도 확보한 응답·정제본을 적재한다. 기존 Postgres 앱 역할의 스키마 범위로 쓰며, 같은 출처 키와 기존 상세를 보존한다. 실측 운행일의 TAGO 응답과 유효한 경로 형상이 있는 경우에만 운행을 추가한다. 서울 날짜 기준 당일과 다음 날에 대해 설정된 64방향을 조회한다. 같은 요청의 응답이 캐시에 있으면 재사용하며, 운행이 확인된 방향의 형상이 없으면 거절 기준을 적용해 선로망·도로망에서 생성한다. [운영 경로 확인표](transport-route-coverage.md)

설정을 적용한 뒤 `launchctl kickstart "gui/$(id -u)/dev.tourist.collect"`로 한 번 실행한다. 기존 일지의 `Production cache publication` 건수와 공개 검색을 확인하고, 같은 입력으로 재실행했을 때 신규 행이 0인지 확인한다. Mac 에이전트가 운영 적재를 맡는 동안 AKS의 `collector-daily`와 `collector-roll`은 중지 상태로 둔다. `daily roll`은 요일 패턴으로 시연 운행과 재고를 만들기 때문에 운영 TAGO 시간표에 연결하지 않는다.

예약을 해제하려면 아래 명령을 실행한다. 수집 장부와 완료 표시는 작업 공간의 데이터 디렉터리에 남는다.

```sh
launchctl bootout "gui/$(id -u)/dev.tourist.collect"
rm "$HOME/Library/LaunchAgents/dev.tourist.collect.plist"
```

### 전국 입력 파일의 좌표와 지역 코드

- 인허가 파일 `collector/data/inputs/lodgings.csv`는 CP949 또는 UTF-8 CSV를 사용한다. `collect license`가 만들 UTF-8 원본 보관본에는 허용 열만 남는다. `config/license-regions.csv`는 지역별 인허가 기관 코드와 시군구 코드를 연결한다. 2026-11-29 전국 파일의 230개 기관 코드를 행정표준코드의 기관 전체자료에서 찾아 전체기관명이 같은 현존 법정동 코드와 연결했다. 제주 기관 코드는 주소가 비어 있어도 제외한다. 세종은 실제 TourAPI 응답과 같이 36110으로 저장한다. [기관코드 전체자료](https://www.code.go.kr/stdcode/orgCodeL.do), [법정동 코드 전체자료](https://www.code.go.kr/stdcode/regCodeL.do)
- 철도와 버스 목록이 `collector/data/raw/tago_rail/`, `collector/data/raw/tago_bus/`에 있는 상태에서 아래 명령으로 `collector/data/inputs/stations.csv`를 다시 만든다. 공급자 좌표 원본 두 파일은 `collector/data/inputs/raw/`에 둔다. 스크립트는 공급자 ID를 보존하고, 같은 이름을 여러 철도 도시 코드가 쓰면 시도를 대조한다. 여러 위치로 갈리는 이름은 미연결로 기록하고 노선 설정의 미연결 이름·ID도 출력한다. [국가철도공단 철도역 정보](https://www.data.go.kr/data/15067652/fileData.do), [전국대중교통환승센터표준데이터](https://www.data.go.kr/data/15034541/standard.do)
- 환승센터·철도역 CSV에서 좌표가 빠진 곳은 설치된 Geofabrik 대한민국 추출본의 철도역과 버스터미널 지점으로 보강한다. 지도 자료는 OpenStreetMap 기여자 제공, ODbL이다. `shapes download-osm`으로 추출본을 확보하고 경로 생성 단계에서 재사용한다. [Geofabrik 대한민국 추출본](https://download.geofabrik.de/asia/south-korea.html), [OpenStreetMap 저작권](https://www.openstreetmap.org/copyright)

```sh
cd collector
uv run tourist-collector shapes download-osm
uv run python scripts/build-station-coordinates.py
```

2026-11-29 실행에서 TAGO 철도역 349곳 중 299곳, 고속버스 터미널 457곳 중 154곳을 연결했다. 노선 설정에서 TAGO ID를 확인한 곳에는 모두 좌표가 있다. 노선 설정의 대전복합·동대구·전주·청주는 TAGO ID를 별도로 확인해야 한다.

미연결 역·터미널을 추가로 확인하려면 국가교통DB의 **대중교통 GTFS 기반정보(2025년 3월 기준) 정차지정보** 또는 **교통망 GIS DB → 대중교통 → 시외버스·철도**의 노드 자료를 검토한다. 국가교통DB 신청 절차가 있으며, 정차지 식별자는 TAGO ID와 따로 대조해야 한다. [GTFS 자료 안내](https://www.ktdb.go.kr/www/selectBbsNttView.do?bbsNo=2&key=45&nttNo=3825), [교통분석자료 신청](https://ktdb.go.kr/www/newAddPbldataReqstData.do?clTy=1&key=202)

## 호출 한도와 소요 일수

`data/state/quota.json`은 서울 날짜·소스별 시도 건수와 아직 남은 작업을 저장한다. 기본 한도는 TourAPI·빅데이터·TAGO·인허가 API 각각 하루 1,000회이며, 95%인 950회까지 시도한다. 철도와 고속버스는 같은 TAGO 한도, 관광지와 숙소 상세는 같은 TourAPI 한도를 쓴다.

정상 완료는 종료 코드 `0`, 오류는 `1`, 한도 중단은 `75`다. 95%에 도달했거나 서버가 HTTP 429 또는 공공데이터 코드 22를 반환하면, 중단된 호출 위치를 저장한다. 다음 서울 날짜에 같은 명령을 실행해 이어받는다. 같은 위치를 이어받을 때 수집 첫날의 축제 시작일을 보존한다. 구역·입력 목록이 바뀌면 새 목록에서 원본 캐시를 재사용하고 `--refresh`를 무시한다는 경고가 나온다. `--refresh`는 새로운 수집의 원본을 강제로 갱신할 때 사용한다.

2026-11-29 장부에 해운대·사하 실제 확인이 TourAPI 18회, 빅데이터 11회, TAGO 17회, 인허가 API 5회였다. 숙소 2곳의 상세 확인에 TourAPI 10회를 추가로 썼다. 여기에는 이미지 요청의 처음 실패 2회와 조건을 고쳐 재요청한 2회가 포함된다. 두 지역 목록의 숙소 규모는 약 36곳으로 잡았다. 다음은 구역 230곳, 숙소 4,140곳, 설정에 등록된 교통 노선 32개를 가정한 예산이다.

| 소스 | 실제 사용량에서 환산한 계산 | 950회/일 기준 |
| --- | --- | --- |
| TourAPI | 기본 `18 ÷ 2 × 230` + 상세 `10 ÷ 2 × 4,140` = 22,770회 | 24일 |
| 빅데이터 | `11 ÷ 2 × 230` = 1,265회 | 2일 |
| TAGO | 방향별 64쌍 × 7일 = 시각표 448회 + 탐색 고정 비용 + 추가 페이지·재시도 | 기본 약 1일 |
| 인허가 CSV | 지역 파일을 내려받아 적재한다. | API 사용 없음 |

TAGO의 탐색 고정 비용은 철도 도시 목록 1회, 철도 도시별 역 목록, 고속버스 터미널 목록의 합계다. 소량 확인에서 본 도시 16곳과 목록별 첫 페이지만 가정하면 탐색 18회, 시각표를 포함해 최소 466회다. 시각표 요청의 평균이 두 페이지이고 탐색이 18회라면 914회다. 950회를 넘으면 다음 날 이어받는다. 장부에 기록된 소량 확인 17회에는 탐색 요청과 표본 조회가 섞여 있어 전국 방향별·일별 단가로 환산하지 않는다.

기본 한도에서 소스가 겹쳐 진행되면 약 24일, 순차 실행이면 약 27일을 잡는다. TourAPI의 24일은 상세의 실패를 포함한다. 상세가 숙소당 4회로 끝나면 TourAPI 예상은 20일이다. 관광 밀집도와 추가 페이지에 따라 실제 소요가 달라지므로 첫날 장부와 목록 건수로 다시 추산한다. 파일 다운로드·OSRM·적재 시간은 별도다.

운영계정은 포털의 서비스별 활용사례 등록과 트래픽 증가 신청 절차를 따르고, 승인된 일 한도를 확인한 뒤 수집기 설정도 그 한도에 맞춘다. 현재 CLI 기본 한도는 1,000회다. 예를 들어 세 소스에 하루 10,000회가 승인되고 수집기도 그 값으로 실행하면 95%인 9,500회 기준으로 TourAPI 약 3일, 빅데이터 1일, TAGO 1일이다. 약 3일(겹쳐 실행) 또는 5일(순차 실행)이며 승인 대기 기간은 별도다. [국문 관광정보](https://www.data.go.kr/data/15101578/openapi.do), [관광지 집중률 예측](https://www.data.go.kr/data/15128555/openapi.do), [TAGO 열차정보](https://www.data.go.kr/data/15098552/openapi.do), [TAGO 고속버스정보](https://www.data.go.kr/data/15098522/openapi.do)

2026-11-29 첫 전국 실행에서 TourAPI 950회에 도달했다. 이전 확인 29회를 장부에 합산했고 이날 전국 실행은 921회를 사용했다. 저장된 관광지 공통 상세 요청은 17,685건으로, 이 단계만 남은 기간이 최소 19일이다. 숙소 4,140곳과 숙소당 상세 4~5회를 기존과 같이 가정하면, 남은 TourAPI가 약 37~41일이고 빅데이터와 TAGO를 순서대로 처리하는 날까지 합쳐 약 37~44일이다. 숙소 목록·추가 페이지·재시도 건수에 따라 다시 계산한다.

## 매일 작업과 좌석 데이터

```sh
uv run tourist-collector daily roll
uv run tourist-collector daily festival
uv run tourist-collector daily crowd
```

`roll`은 60일 구간을 채우고 지난 가용 재고를 정리한다. 홀드·판매 재고는 보존한다. `festival`은 진행 중인 행사 정보를, `crowd`는 완료된 30일 집중률 예측을 갱신한다. 두 갱신 명령에는 정제 표본으로 검증할 때 쓰는 `--from-normalized`가 있다. 매일 수집이 다음 날짜로 넘어가면 새 날짜의 스냅숏을 다시 받는다. T12에서 CronJob으로 옮긴다. 공휴일 파일은 2026~2027년을 포함하고 생성 범위가 그 밖을 포함하면 경고한다.

좌석 배치 JSON에는 호차, 등급, 행·열, 창가와 통로가 있다. 진행 방향은 배치 전체의 값 하나로 표현하고, 역방향 좌석·행 간격·일반 열차의 특수 좌석 정보는 표현하지 않는다. 버스 우등과 일반은 좌석의 `class`가 둘 다 `standard`이며 편의 `layout_code`로 구분한다. 프리미엄 버스 표본은 우등 28석 배치를 재사용한다. 표본의 객실·좌석 수와 요금은 가상이다.

## 결과 확인 SQL

읽기 권한이 있는 예약 앱 계정으로 실행한다. 제주 및 좌표 오류 건수는 모두 0이어야 한다.

```sql
SELECT source, count(*) FROM member.attraction GROUP BY source;
SELECT source, count(*), count(checkin_time) AS with_checkin
FROM lodging.lodging GROUP BY source;
SELECT source, count(*) FROM transport.station GROUP BY source;
SELECT kind, count(*) FROM transport.timetable GROUP BY kind;

WITH points AS (
    SELECT 'attractions' AS dataset, area_code, address, lat, lng FROM member.attraction
    UNION ALL SELECT 'festivals', area_code, address, lat, lng FROM member.festival
    UNION ALL SELECT 'lodgings', area_code, address, lat, lng FROM lodging.lodging
    UNION ALL SELECT 'stations', NULL, name, lat, lng FROM transport.station
)
SELECT dataset, min(lat), max(lat), min(lng), max(lng),
       count(*) FILTER (WHERE area_code IN ('39', '50') OR address LIKE '제주%') AS jeju,
       count(*) FILTER (WHERE lat <= 33.6 OR lat > 39 OR lng NOT BETWEEN 124 AND 132) AS outside
FROM points GROUP BY dataset ORDER BY dataset;

SELECT count(DISTINCT attraction_id), min(date), max(date) FROM member.crowd_forecast;
SELECT min(date), max(date), count(*) FROM lodging.room_inventory;
SELECT status, class, count(*) FROM transport.seat_inventory GROUP BY status, class;
```
