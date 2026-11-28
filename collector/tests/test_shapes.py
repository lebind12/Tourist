import gzip
import json
import zlib
from pathlib import Path

import httpx
import osmium
import pytest
from typer.testing import CliRunner

from tourist_collector.cli import app
from tourist_collector.normalize.attractions import write_jsonl
from tourist_collector.shapes.bus import build_shapes, bus_shape
from tourist_collector.shapes.rail import RailRouter
from tourist_collector.sources.osm import OSM_URL, download_osm, load_rail_graph
from tourist_collector.sources.osrm import OsrmClient

FIXTURE = Path(__file__).parent / "fixtures/osm"


def test_rail_graph_only_uses_railway_and_simplifies_shortest_path(tmp_path):
    pbf = tmp_path / "busan-rail.osm.pbf"
    with osmium.SimpleWriter(str(pbf)) as writer:
        for obj in osmium.FileProcessor(FIXTURE / "busan-rail.osm"):
            writer.add(obj)
    graph = load_rail_graph(pbf)
    assert 6 not in graph
    assert not graph.has_edge(1, 5)
    router = RailRouter(graph)
    start, end = (35.115180, 129.041450), (35.181800, 129.176800)
    shape = router.route(start, end)
    assert shape is not None
    assert shape.coordinates == [(129.041445, 35.115188), (129.058555, 35.145188),
                                 (129.112, 35.1575), (129.1768, 35.181798)]
    assert shape.length_km > 13
    assert router.route(start, (35.2, 129.21)) is None


def test_osrm_decodes_geojson_rate_limits_and_falls_back():
    calls = []
    waits = []
    now = 0.0

    def pause(seconds):
        nonlocal now
        waits.append(seconds)
        now += seconds

    def reply(request):
        calls.append(request)
        assert request.headers["user-agent"].startswith("Tourist")
        assert request.url.path.endswith("/route/v1/driving/127.005055,37.506460;129.095747,35.283374")
        assert request.url.params["geometries"] == "geojson"
        if len(calls) == 1:
            return httpx.Response(200, content=(FIXTURE / "road-route.json").read_bytes())
        if len(calls) == 2:
            return httpx.Response(503)
        raise httpx.ReadTimeout("fixture timed out")

    start, end = (37.50646, 127.005055), (35.283374, 129.095747)
    with httpx.Client(transport=httpx.MockTransport(reply)) as client:
        router = OsrmClient(client, clock=lambda: now, sleep=pause)
        shape = bus_shape(router, start, end)
        assert len(shape.coordinates) == 3 and shape.length_km == 410.8
        assert not shape.approximate
        for _ in range(2):
            fallback = bus_shape(router, start, end)
            assert fallback.approximate
            assert fallback.coordinates == [start[::-1], end[::-1]]
    assert waits == [1.0, 1.0]


def _stations_and_routes(tmp_path):
    stations = tmp_path / "normalized/stations.jsonl"
    write_jsonl(stations, [
        {"kind": "rail", "source_id": "r1", "name": "부산", "lat": 35.115188, "lng": 129.041445},
        {"kind": "rail", "source_id": "r2", "name": "신해운대", "lat": 35.181798, "lng": 129.176800},
        {"kind": "bus", "source_id": "b1", "name": "서울고속터미널", "lat": 37.50646, "lng": 127.005055},
        {"kind": "bus", "source_id": "b2", "name": "부산", "lat": 35.283374, "lng": 129.095747},
    ])
    routes = tmp_path / "routes.yaml"
    routes.write_text("""rail:
  부산: [신해운대, 테스트 미등록역]
bus:
  서울경부: [부산]
aliases:
  bus:
    서울경부: [서울고속터미널]
""")
    return stations, routes


def test_feature_collection_flags_routes_over_three_times_straight_line(tmp_path):
    stations, routes = _stations_and_routes(tmp_path)
    out = tmp_path / "route_shapes.geojson"
    demo = json.loads((FIXTURE / "road-route.json").read_bytes())
    demo["routes"][0]["distance"] = 1_200_000

    with httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=demo))) as client:
        stats = build_shapes(stations, routes, out, FIXTURE / "busan-rail.osm",
                             OsrmClient(client, clock=lambda: 0, sleep=lambda _: None))
    assert stats == {"written": 4, "approximate": 0, "suspicious": 2,
                     "unresolved": ["rail: 테스트 미등록역"]}
    result = json.loads(out.read_bytes())
    assert result["type"] == "FeatureCollection"
    features = result["features"]
    assert {(f["properties"]["kind"], f["properties"]["from_station"],
             f["properties"]["to_station"]) for f in features} == {
        ("rail", "r1", "r2"), ("rail", "r2", "r1"), ("bus", "b1", "b2"), ("bus", "b2", "b1"),
    }
    assert all(f["geometry"]["type"] == "LineString" for f in features)
    assert all(f["properties"]["suspicious"] == (f["properties"]["kind"] == "bus") for f in features)


def test_download_uses_geofabrik_and_keeps_cached_osm_on_failure(tmp_path):
    calls = []

    def reply(request):
        calls.append(str(request.url))
        return httpx.Response(200, content=b"fixture pbf") if len(calls) == 1 else httpx.Response(503)

    with httpx.Client(transport=httpx.MockTransport(reply)) as client:
        destination = tmp_path / "osm/korea.osm.pbf"
        assert download_osm(client, destination) == destination
        download_osm(client, destination)
        assert calls == [OSM_URL]
        with pytest.raises(httpx.HTTPStatusError):
            download_osm(client, destination, refresh=True)
        assert destination.read_bytes() == b"fixture pbf"


def test_shapes_cli_operates_offline_on_small_osm(tmp_path):
    _, routes = _stations_and_routes(tmp_path)
    result = CliRunner().invoke(app, [
        "shapes", "build", "--offline", "--routes", str(routes),
        "--data-dir", str(tmp_path), "--osm-file", str(FIXTURE / "busan-rail.osm"),
    ])
    assert result.exit_code == 0, result.output
    assert "approximate=2" in result.output
    assert "rail: 테스트 미등록역" in result.output
    assert (tmp_path / "normalized/route_shapes.geojson").is_file()


def test_osrm_cache_replays_success_but_retries_straight_line_fallback(tmp_path):
    raw = (FIXTURE / "road-route.json").read_bytes()
    calls = []

    def reply(request):
        calls.append(request.url.path)
        if len(calls) == 1:
            return httpx.Response(503)
        return httpx.Response(200, content=raw)

    start, end = (37.50646, 127.005055), (35.283374, 129.095747)
    cache = tmp_path / "raw/osrm"
    with httpx.Client(transport=httpx.MockTransport(reply)) as client:
        assert bus_shape(OsrmClient(client, cache_dir=cache), start, end).approximate
        assert not list(cache.glob("*.json.gz"))
        recovered = bus_shape(OsrmClient(client, cache_dir=cache), start, end)
        assert not recovered.approximate
        assert bus_shape(OsrmClient(client, cache_dir=cache), start, end) == recovered
        assert len(calls) == 2
        assert len(list(cache.glob("*.json.gz"))) == 1
        bus_shape(OsrmClient(client, cache_dir=cache), end, start)
        assert len(calls) == 3


def test_osrm_fetches_a_fresh_route_when_cached_deflate_is_invalid(tmp_path):
    raw = (FIXTURE / "road-route.json").read_bytes()
    calls = []

    def reply(request):
        calls.append(request.url.path)
        return httpx.Response(200, content=raw)

    start, end = (37.50646, 127.005055), (35.283374, 129.095747)
    with httpx.Client(transport=httpx.MockTransport(reply)) as client:
        expected = OsrmClient(client, cache_dir=tmp_path).route(start, end)
        [path] = tmp_path.glob("*.json.gz")
        broken = bytes.fromhex("1f8b0800000000000003070000000000000000")
        with pytest.raises(zlib.error):
            gzip.decompress(broken)
        path.write_bytes(broken)
        assert OsrmClient(client, cache_dir=tmp_path).route(start, end) == expected
        assert gzip.decompress(path.read_bytes()) == raw
    assert len(calls) == 2
