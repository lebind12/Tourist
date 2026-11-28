import json
from pathlib import Path

from ..normalize.attractions import distance_m, location_error, read_jsonl
from ..quota import atomic_write
from ..sources.osm import load_rail_graph
from ..sources.osrm import OsrmClient
from ..sources.tago_rail import load_routes, resolve_routes
from .rail import RailRouter, RouteShape, straight_line


def bus_shape(router: OsrmClient | None, start: tuple[float, float],
              end: tuple[float, float]) -> RouteShape:
    route = router.route(start, end) if router else None
    if route is None:
        return straight_line(start, end)
    points, meters = route
    return RouteShape(points, meters / 1000)


def build_shapes(stations: Path, routes_path: Path, output: Path, osm_file: Path,
                 osrm: OsrmClient | None) -> dict:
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
        rail = RailRouter(load_rail_graph(osm_file)) if kind == "rail" else None
        for origin, destination in pairs:
            start, end = by_id[origin], by_id[destination]
            if rail is not None:
                shape = rail.route(start, end) or straight_line(start, end)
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
