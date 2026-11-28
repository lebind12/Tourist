import csv
import json
import subprocess
import sys

from tourist_collector.config import PROJECT


def test_build_station_coordinates_reuses_tago_ids_and_skips_ambiguous_points(tmp_path):
    raw = tmp_path / "raw"
    inputs = tmp_path / "inputs/raw"
    inputs.mkdir(parents=True)

    def response(source, operation, file, rows, params=None):
        path = raw / source / operation
        path.mkdir(parents=True, exist_ok=True)
        payload = {"response": {"body": {"items": {"item": rows}}}}
        (path / f"{file}.json").write_text(json.dumps(payload))
        if params:
            (path / f"{file}.request.json").write_text(json.dumps(params))

    response("tago_rail", "GetCtyCodeList", "cities", [
        {"citycode": 11, "cityname": "서울특별시"},
        {"citycode": 21, "cityname": "부산광역시"},
    ])
    response("tago_rail", "GetCtyAcctoTrainSttnList", "seoul", [
        {"nodeid": "NAT1", "nodename": "공통"}, {"nodeid": "NATH30000", "nodename": "수서"},
    ], {"cityCode": 11})
    response("tago_rail", "GetCtyAcctoTrainSttnList", "busan", [{"nodeid": "NAT2", "nodename": "공통"}], {"cityCode": 21})
    response("tago_bus", "GetExpBusTrminlList", "terminals", [
        {"terminalId": "NAEK1", "terminalNm": "부산"},
        {"terminalId": "NAEK2", "terminalNm": "공통"},
        {"terminalId": "NAEK3", "terminalNm": "제주"},
        {"terminalId": "NAEK4", "terminalNm": "지도"},
    ])

    (inputs / "rail-stations-krnetwork.csv").write_text(
        "역이름,주소,위도좌표,경도좌표\n공통역,서울특별시,37.5,127.0\n공통역,부산광역시,35.1,129.0\n",
        encoding="cp949",
    )
    (inputs / "transfer-centers.csv").write_text(
        "여객자동차터미널명,시도명,운영유무,위도,경도\n"
        "부산종합버스터미널,부산광역시,Y,35.28,129.09\n"
        "공통버스터미널,부산광역시,Y,35.2,129.1\n공통버스터미널,서울특별시,Y,37.6,127.1\n",
        encoding="cp949",
    )
    osm = tmp_path / "stations.osm"
    osm.write_text("""
        <osm version="0.6" generator="test">
          <node id="1" lat="36.0" lon="128.0">
            <tag k="amenity" v="bus_station"/><tag k="name" v="지도버스터미널"/>
          </node>
          <node id="2" lat="37.485" lon="127.104">
            <tag k="railway" v="station"/><tag k="name" v="수서"/><tag k="ref:KROIS" v="H30000"/>
          </node>
          <node id="3" lat="37.488" lon="127.101">
            <tag k="railway" v="station"/><tag k="name" v="수서"/>
          </node>
        </osm>
        """.strip())
    result = subprocess.run(
        [sys.executable, str(PROJECT / "scripts/build-station-coordinates.py"),
         "--data-dir", str(tmp_path), "--osm-file", str(osm)],
        check=True, capture_output=True, text=True,
    )
    with (tmp_path / "inputs/stations.csv").open(newline="") as stream:
        rows = list(csv.DictReader(stream))
    assert [(r["source_id"], r["lat"], r["city_code"]) for r in rows] == [
        ("NAEK1", "35.280000", ""), ("NAEK4", "36.000000", ""),
        ("NAT1", "37.500000", "11"), ("NAT2", "35.100000", "21"),
        ("NATH30000", "37.485000", "11"),
    ]
    assert "rail: 3/3" in result.stdout and "bus: 2/3" in result.stdout
    assert "NAEK2" in result.stdout and "NAEK3" not in result.stdout
