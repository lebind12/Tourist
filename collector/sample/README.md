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
| `timetables.jsonl`, `route_shapes.geojson` | 서울↔부산 철도·버스 시각표 26건. 서울→부산 방향의 수단별 직선 예시 2개, 모두 `approximate=true` |

- 관광지·축제·숙소 11곳 및 숙소 상세는 한국관광공사 2026-11-29 수집 응답에서 골랐다. 관광지와 숙소의 일부 개요는 표본용으로 짧게 작성했다. 숙소 23곳은 행정안전부 지역 파일의 정상 영업 행을 WGS84 좌표로 변환해 골랐다. [TourAPI](https://www.data.go.kr/data/15101578/openapi.do), [숙박업 공개 파일](https://file.localdata.go.kr/file/lodgings/info)
- 혼잡률은 2026-11-28~12-27의 기록값을 사용한다. 표본의 `sample load`는 비율을 보존하면서 날짜를 서울 기준 실행일이나 `--on`의 날짜로 옮긴다. 감천문화마을은 예측 생략 시연을 위해 예측 표본을 싣지 않았다. [관광데이터랩 집중률 API](https://www.data.go.kr/data/15128555/openapi.do)
- 시각표 요일은 TAGO의 2026-11-30, 2026-12-01 두 관측 날짜를 사용했다. 철도역 좌표는 국가철도공단 표의 역명과 대조했다. 버스 터미널은 정차 시설의 대표 좌표를 사용한다. [열차정보](https://www.data.go.kr/data/15098552/openapi.do), [고속버스정보](https://www.data.go.kr/data/15098522/openapi.do), [철도역 정보](https://www.data.go.kr/data/15067652/fileData.do)
