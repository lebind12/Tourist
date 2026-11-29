---
title: 부산 해운대·감천 표본
date: 2026-11-29
type: dataset
area: [data, service]
status: accepted
related: [docs/guides/data-collection.md]
---

# 부산 해운대·감천 표본

`cd collector && uv run tourist-collector sample load`로 적재·가상 재고·생성 리뷰를 한 번에 준비한다. API 키 없이 실행한다. 로컬 준비와 조회는 [실행 안내](../../docs/guides/data-collection.md)를 따른다. 적재한 숙소의 공개 정보로 생성 리뷰를 갱신하려면 `cd collector && uv run tourist-collector generate-reviews`를 실행한다.

| 파일 | 수록 내용 |
| --- | --- |
| `attractions.jsonl`, `festivals.jsonl` | 해운대구·사하구 관광지 26곳, 해운대 일대 행사 2건 |
| `crowd_forecast.jsonl` | 관광지 5곳의 30일 집중률 표본 150건 |
| `lodgings.jsonl`, `lodging_details.jsonl` | 숙소 34곳. 해운대의 TourAPI 숙소 2곳에 체크인·체크아웃, 객실·시설·사진 정보 포함 |
| `stations.jsonl`, `attraction_stations.jsonl` | TAGO 철도역 5곳과 고속버스 터미널 2곳, 관광지 연결 78건 |
| `timetables.jsonl`, `route_shapes.geojson` | 서울↔부산 철도·버스 시각표 26건과 양방향 철도망·도로망 경로 4개 |

- 관광지·축제·숙소 11곳 및 숙소 상세는 한국관광공사 2026-11-29 수집 응답에서 골랐다. 관광지와 숙소의 일부 개요는 표본용으로 짧게 작성했다. 숙소 23곳은 행정안전부 지역 파일의 정상 영업 행을 WGS84 좌표로 변환해 골랐다. [TourAPI](https://www.data.go.kr/data/15101578/openapi.do), [숙박업 공개 파일](https://file.localdata.go.kr/file/lodgings/info)
- 혼잡률은 2026-11-28~12-27의 기록값을 사용한다. 표본의 `sample load`는 비율을 보존하면서 날짜를 서울 기준 실행일이나 `--on`의 날짜로 옮긴다. 감천문화마을은 예측 생략 시연을 위해 예측 표본을 싣지 않았다. [관광데이터랩 집중률 API](https://www.data.go.kr/data/15128555/openapi.do)
- 시각표 요일은 TAGO의 2026-11-30, 2026-12-01 두 관측 날짜를 사용했다. 철도역 좌표는 국가철도공단 표의 역명과 대조했다. 버스 터미널은 정차 시설의 대표 좌표를 사용한다. [열차정보](https://www.data.go.kr/data/15098552/openapi.do), [고속버스정보](https://www.data.go.kr/data/15098522/openapi.do), [철도역 정보](https://www.data.go.kr/data/15067652/fileData.do)
- 경로는 T04의 `shapes build`로 사전 계산했다. 철도는 Geofabrik 대한민국 추출본(2026-11-27 21:21:21 UTC)의 영업 선로 그래프를 사용한다. 버스는 표본 터미널 좌표로 2026-11-29 OSRM 시연 서버의 자동차 경로를 방향별로 조회했다. 지도는 수단별 교통망에서 계산한 경로를 보여 주며, 열차 편별 통과 선로와 버스 사업자의 운행 경유지는 별도 자료가 필요하다. 경로 데이터 © OpenStreetMap contributors, ODbL 1.0. [Geofabrik 추출본](https://download.geofabrik.de/asia/south-korea.html), [OSRM 시연 서버](https://github.com/Project-OSRM/osrm-backend/wiki/Demo-server), [OpenStreetMap 저작권 및 라이선스](https://www.openstreetmap.org/copyright)

기존 T04·T06 시연 데이터베이스는 `sample load`를 다시 실행하면 같은 출처의 역·터미널 ID로 경로를 갱신한다. 목업도 같은 GeoJSON을 읽는다.

## 경로 원본 보관과 재생

이 작업 트리의 고정 원본은 저장소 루트 기준 `collector/data/route-shape-sources/2026-11-29/`에 있다. 다른 체크아웃에서 재계산하려면 같은 위치에 이 파일들을 복사한다. 일반 표본 적재에는 커밋된 `route_shapes.geojson`만 있으면 된다.

| 보관 경로 | SHA-256 |
| --- | --- |
| `south-korea-2026-11-27.osm.pbf` | `7f9deb852c60495fa3049a48747192ac41bab60d4a968c8ab6679a48f82f3de7` |
| `osrm/c278291ff7613a32be8d9ad93f05d8f35352f0bdf89ff28977e6c9d90eaddb66.json.gz` (서울 → 부산) | `1592e9e3de98d994213aca2f8da2aa72ede14bc4cd4d138d78b175a3bb8ae39d` |
| `osrm/c0f10f1642918772bc5838184f76f674fb93092efef62fc75c5fc91b97d45f69.json.gz` (부산 → 서울) | `9f4385a88076bd32ecd5407e589459677031c47e265eb2010c330da0d7876aa8` |

파일을 `shasum -a 256`으로 대조한 뒤 아래 명령을 저장소 루트에서 실행한다. 캐시를 임시 디렉터리에 복사하고 캐시에 없는 요청은 즉시 실패시킨다. CLI의 `--offline`은 OSRM 캐시도 건너뛰므로 이 재생에 사용하지 않는다.

```sh
cd collector
uv run python -c '
import json
from pathlib import Path
from shutil import copytree
from tempfile import TemporaryDirectory

import httpx
from tourist_collector.shapes.bus import build_shapes
from tourist_collector.sources.osrm import OsrmClient

def reject_cache_miss(request):
    raise AssertionError(f"OSRM cache miss: {request.url}")

archive = Path("data/route-shape-sources/2026-11-29")
with TemporaryDirectory() as directory, httpx.Client(transport=httpx.MockTransport(reject_cache_miss)) as http:
    scratch = Path(directory)
    cache = scratch / "osrm"
    copytree(archive / "osrm", cache)
    output = scratch / "route_shapes.geojson"
    build_shapes(Path("sample/stations.jsonl"), Path("config/routes.yaml"), output,
                 archive / "south-korea-2026-11-27.osm.pbf", OsrmClient(http, cache_dir=cache))
    assert json.loads(output.read_text()) == json.loads(Path("sample/route_shapes.geojson").read_text())
    print("4 route geometries and metadata match the sample")
'
```
