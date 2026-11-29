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
