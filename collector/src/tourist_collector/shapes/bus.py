import json
from pathlib import Path

from ..normalize.attractions import distance_m, location_error, read_jsonl
from ..quota import atomic_write
from ..sources.osm import load_rail_graph
from ..sources.osrm import OsrmClient
from ..sources.tago_rail import load_routes, resolve_routes
from .rail import MAX_STATION_SNAP_M, RailRouter, RouteShape, straight_line


def bus_shape(router: OsrmClient | None, start: tuple[float, float],
              end: tuple[float, float]) -> RouteShape:
    route = router.route(start, end) if router else None
    if route is None:
        return straight_line(start, end)
    points, meters = route
    return RouteShape(points, meters / 1000)


def _shape_key(feature):
    props = feature["properties"]
    return props["kind"], props["from_station"], props["to_station"]


def shape_matches_endpoints(feature, start, end) -> bool:
    props = feature["properties"]
    geometry = feature["geometry"]
    points = geometry["coordinates"]
    return (
        geometry["type"] == "LineString" and len(points) >= 3
        and not props["approximate"] and not props.get("suspicious", False)
        and all(not location_error(lat, lng) for lng, lat in points)
        and distance_m(start, points[0][::-1]) <= MAX_STATION_SNAP_M
        and distance_m(end, points[-1][::-1]) <= MAX_STATION_SNAP_M
    )


def build_shapes(stations: Path, routes_path: Path, output: Path, osm_file: Path,
                 osrm: OsrmClient | None, *, observed: set[tuple[str, str, str]] | None = None,
                 reuse: bool = False) -> dict:
    previous = {}
    if reuse and output.is_file():
        previous = {_shape_key(item): item for item in json.loads(output.read_bytes())["features"]}
    routes = load_routes(routes_path)
    station_rows = [
        row for row in read_jsonl(stations)
        if not location_error(row.get("lat"), row.get("lng"), address=row["name"])
    ]
    features = []
    unresolved = []
    for kind in ("rail", "bus"):
        rows = [row for row in station_rows if row["kind"] == kind]
        by_id = {row["source_id"]: (row["lat"], row["lng"]) for row in rows}
        pairs, missing = resolve_routes(routes, kind, rows)
        unresolved.extend(f"{kind}: {name}" for name in missing)
        if not pairs:
            continue
        rail = None
        for origin, destination in pairs:
            start, end = by_id[origin], by_id[destination]
            key = (kind, origin, destination)
            cached = previous.get(key)
            if cached and shape_matches_endpoints(cached, start, end):
                features.append(cached)
                continue
            if observed is not None and key not in observed:
                continue
            if kind == "rail":
                if rail is None:
                    rail = RailRouter(load_rail_graph(osm_file))
                shape = rail.route(start, end)
                relation = routes.get("rail_relations", {}).get(f"{origin}>{destination}")
                if shape is None and relation:
                    shape = RailRouter(load_rail_graph(osm_file, relation_id=relation)).route(start, end)
                shape = shape or straight_line(start, end)
            else:
                shape = bus_shape(osrm, start, end)
            straight_km = distance_m(start, end) / 1000
            features.append({
                "type": "Feature",
                "geometry": {
                    "type": "LineString",
                    "coordinates": [[round(lng, 6), round(lat, 6)] for lng, lat in shape.coordinates],
                },
                "properties": {
                    "kind": kind, "from_station": origin, "to_station": destination,
                    "approximate": shape.approximate, "length_km": round(shape.length_km, 3),
                    "suspicious": shape.length_km > 3 * straight_km,
                },
            })

    collection = {"type": "FeatureCollection", "features": features}
    atomic_write(output, (json.dumps(collection, ensure_ascii=False, allow_nan=False) + "\n").encode())
    return {
        "written": len(features), "approximate": sum(f["properties"]["approximate"] for f in features),
        "suspicious": sum(f["properties"]["suspicious"] for f in features), "unresolved": unresolved,
    }
