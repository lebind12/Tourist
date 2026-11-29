from contextlib import nullcontext
from datetime import date
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import networkx as nx

from tourist_collector.shapes.rail import RailRouter
from tourist_collector.sources.tago_rail import resolve_routes

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = Path(__file__).parent / "fixtures"
DAY = date(2026, 11, 30)


def test_configured_terminal_id_wins_over_repeated_display_name():
    config = {"rail": {}, "bus": {"출발": ["도착"]}, "station_ids": {"bus": {"도착": "2"}}}
    stations = [{"source_id": "1", "name": "출발"}, {"source_id": "2", "name": "도착"},
                {"source_id": "3", "name": "도착"}]
    assert resolve_routes(config, "bus", stations) == ([("1", "2"), ("2", "1")], [])


def test_rail_shape_bypasses_a_disconnected_track_close_to_the_station():
    graph = nx.Graph()
    graph.add_node(1, point=(37.0000, 127.0000))
    graph.add_node(2, point=(37.0030, 127.0000))
    graph.add_node(3, point=(37.0300, 127.0100))
    graph.add_node(4, point=(37.0600, 127.0600))
    graph.add_edge(2, 3, distance=3100)
    graph.add_edge(3, 4, distance=5500)
    forward = RailRouter(graph).route((37.0, 127.0), (37.06, 127.06))
    assert forward is not None
    assert forward.coordinates[0] == (127.0, 37.003)
    assert forward.coordinates[-1] == (127.06, 37.06)


def test_scheduled_refresh_queries_configured_pairs_without_published_shapes(monkeypatch):
    spec = spec_from_file_location("publish_collected", ROOT / "scripts/publish-collected.py")
    publisher = module_from_spec(spec)
    spec.loader.exec_module(publisher)
    monkeypatch.setattr(publisher, "load_routes", lambda: {
        "rail": {"서울": ["부산"]}, "bus": {"서울경부": ["부산"]},
        "station_ids": {"bus": {"서울경부": "NAEK010", "부산": "NAEK700"}},
    }, raising=False)
    monkeypatch.setattr(publisher, "rail_stations", lambda _: [
        {"source_id": "NAT010000", "name": "서울"}, {"source_id": "NAT014445", "name": "부산"}], raising=False)
    monkeypatch.setattr(publisher, "bus_stations", lambda _: [
        {"source_id": "NAEK010", "name": "서울"}, {"source_id": "NAEK700", "name": "부산"}], raising=False)
    calls = []
    monkeypatch.setattr(publisher, "PublicApi", lambda _: nullcontext(object()))
    monkeypatch.setattr(publisher, "collect_pages", lambda _api, source, _command, jobs, **_: calls.extend(
        (source, j["params"]["depPlandTime"]) for j in jobs))
    publisher.collect_observed_services(FIXTURES, DAY)
    assert sorted(calls) == [
        (source, day) for source in ("tago_bus", "tago_rail") for day in ("20261130", "20261130", "20261201", "20261201")
    ]


def test_rail_route_relation_uses_only_its_own_track_members(tmp_path):
    from tourist_collector.sources.osm import load_rail_graph

    osm = tmp_path / "rel.osm"
    original = (FIXTURES / "osm/busan-rail.osm").read_text()
    osm.write_text(original.replace("</osm>", """
      <relation id="77" version="1">
        <member type="way" ref="101" role=""/>
        <member type="way" ref="102" role=""/>
        <tag k="type" v="route"/><tag k="route" v="train"/>
      </relation>
    </osm>"""))
    graph = load_rail_graph(osm, relation_id=77)
    assert set(graph.nodes) == {1, 2, 3, 4, 5}
    assert RailRouter(graph).route((35.115188, 129.041445), (35.181798, 129.1768)) is not None
