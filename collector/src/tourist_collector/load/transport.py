import json
from pathlib import Path

from psycopg.types.json import Jsonb

from ..normalize.attractions import location_error, read_jsonl
from .db import SOURCE_KEY, fields, upsert

DIRECTION = ("kind", "from_station_id", "to_station_id")
TIMETABLE_KEY = (*DIRECTION, "service_type", "number", "depart_time", "arrive_time", "base_fare")


def _route_geometry(geometry: dict) -> Jsonb:
    coordinates = geometry.get("coordinates")
    if (
        geometry.get("type") != "LineString"
        or not isinstance(coordinates, list)
        or len(coordinates) < 2
        or any(not isinstance(point, list) or len(point) != 2
               or location_error(point[1], point[0]) for point in coordinates)
    ):
        raise ValueError("Invalid mainland LineString in route_shapes.geojson")
    return Jsonb(geometry)


def load_transport(conn, root: Path) -> dict[str, int]:
    stations = list(read_jsonl(root / "stations.jsonl"))
    for row in stations:
        upsert(conn, "transport.station", fields(row, "kind source source_id name lat lng city_code"), SOURCE_KEY)
    ids = {}
    for kind, source_id, identifier in conn.execute("SELECT kind, source_id, id FROM transport.station"):
        key = (kind, source_id)
        ids[key] = identifier if key not in ids else None

    def direction(row: dict) -> dict:
        kind = row["kind"]
        origin, destination = (ids.get((kind, row[field])) for field in ("from_station", "to_station"))
        if origin is None or destination is None:
            raise ValueError(f"Unknown or ambiguous {kind} route endpoints")
        return {"kind": kind, "from_station_id": origin, "to_station_id": destination}

    count = 0
    for row in read_jsonl(root / "timetables.jsonl"):
        upsert(conn, "transport.timetable", {
            **direction(row),
            "service_type": row["train_or_bus_type"],
            **fields(row, "number depart_time arrive_time base_fare operating_days"),
        }, TIMETABLE_KEY)
        count += 1

    collection = json.loads((root / "route_shapes.geojson").read_bytes())
    if collection["type"] != "FeatureCollection":
        raise ValueError("Expected route_shapes.geojson to contain a FeatureCollection")
    for feature in collection["features"]:
        row = feature["properties"]
        upsert(conn, "transport.route_shape", {
            **direction(row), "geojson": _route_geometry(feature["geometry"]),
            **fields(row, "approximate length_km"), "suspicious": row.get("suspicious", False),
        }, DIRECTION)
    return {"stations": len(stations), "timetables": count, "shapes": len(collection["features"])}
