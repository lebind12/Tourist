import csv
from collections import Counter
from itertools import chain
from pathlib import Path

from ..sources.tago_bus import bus_stations
from ..sources.tago_rail import rail_stations
from .attractions import distance_m, location_error, read_jsonl, text, write_jsonl


def load_coordinates(files: list[Path]) -> dict:
    coordinates = {}
    for path in files:
        with path.open(encoding="utf-8-sig", newline="") as source:
            reader = csv.DictReader(source)
            required = {"kind", "source_id", "lat", "lng"}
            if not required.issubset(reader.fieldnames or ()):
                raise ValueError(f"{path.name} must contain kind, source_id, lat, and lng columns")
            for row in reader:
                key = (row["kind"], row["source_id"])
                if key in coordinates and coordinates[key] != row:
                    raise ValueError(f"Conflicting coordinates for {key[1]}")
                coordinates[key] = row
    return coordinates


def normalize_stations(raw: Path, coordinate_files: list[Path], attractions: Path,
                       output: Path, *, overrides: Path | None = None) -> dict[str, int]:
    coordinates = load_coordinates(coordinate_files)
    if overrides is not None:
        coordinates.update(load_coordinates([overrides]))
    stats = Counter()
    stations = {}
    for station in chain(rail_stations(raw / "tago_rail"), bus_stations(raw / "tago_bus")):
        key = (station["kind"], station["source_id"])
        point = coordinates.get(key, {})
        city = station["city_code"] or text(point.get("city_code"))
        lat, lng = point.get("lat"), point.get("lng")
        error = location_error(lat, lng, address=station["name"])
        if error:
            stats[error] += 1
            continue
        if key in stations:
            stats["duplicate"] += 1
            continue
        stations[key] = {**station, "lat": round(float(lat), 6), "lng": round(float(lng), 6),
                         "city_code": city}
    rows = [stations[key] for key in sorted(stations)]
    write_jsonl(output / "stations.jsonl", rows)
    links = []
    for attraction in read_jsonl(attractions):
        if location_error(attraction["lat"], attraction["lng"], attraction.get("area_code")):
            continue
        point = (attraction["lat"], attraction["lng"])
        for kind, count in (("rail", 2), ("bus", 1)):
            nearest = sorted(
                (distance_m(point, (row["lat"], row["lng"])), row["source_id"])
                for row in rows if row["kind"] == kind
            )
            links.extend({
                "attraction_source_id": attraction["source_id"], "kind": kind,
                "station_source_id": station, "distance_m": round(distance),
            } for distance, station in nearest[:count] if distance <= 30_000)
    write_jsonl(output / "attraction_stations.jsonl", links)
    stats.update(stations=len(rows), links=len(links))
    return dict(stats)
