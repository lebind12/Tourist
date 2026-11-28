#!/usr/bin/env python3
"""Build the collector's WGS84 station CSV from public files and cached TAGO IDs."""

import argparse
import csv
import io
import re
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path

import osmium

from tourist_collector.config import PROJECT
from tourist_collector.normalize.attractions import distance_m, location_error
from tourist_collector.quota import atomic_write
from tourist_collector.sources.osm import OSM_FILENAME
from tourist_collector.sources.tago_bus import bus_stations
from tourist_collector.sources.tago_rail import (
    RAIL_CITIES,
    load_routes,
    rail_stations,
    resolve_routes,
)
from tourist_collector.sources.tourapi import operation_rows

REGIONS = {
    "서울": "서울", "부산": "부산", "대구": "대구", "인천": "인천", "광주": "광주", "대전": "대전",
    "울산": "울산", "세종": "세종", "경기": "경기", "강원": "강원", "충북": "충북", "충청북": "충북",
    "충남": "충남", "충청남": "충남", "전북": "전북", "전라북": "전북", "전남": "전남", "전라남": "전남",
    "경북": "경북", "경상북": "경북", "경남": "경남", "경상남": "경남", "제주": "제주",
}
BUS_ALIASES = {
    "서울경부": "서울고속버스터미널",
    "센트럴시티서울": "센트럴시티터미널",
    "부산": "부산종합버스터미널",
    "청주고속": "청주고속버스터미널",
}
BUS_SUFFIX = re.compile(r"(?:고속시외|시외고속|고속|시외|종합|공영)?(?:버스)?(?:터미널|정류소|정류장)$")


@dataclass(frozen=True)
class Point:
    latitude: float
    longitude: float
    region: str | None

    @property
    def coordinates(self) -> tuple[float, float]:
        return self.latitude, self.longitude


def region(value: str) -> str | None:
    return next((key for prefix, key in REGIONS.items() if value.strip().startswith(prefix)), None)


def point(lat, lng, place: str = "") -> Point | None:
    if location_error(lat, lng, address=place):
        return None
    return Point(float(lat), float(lng), region(place))


def compact(value: str) -> str:
    return re.sub(r"[\W_]", "", unicodedata.normalize("NFKC", value).casefold())


def name_keys(kind: str, value: str) -> list[str]:
    name = compact(value)
    base = compact(re.sub(r"\([^)]*\)", "", value))
    if kind == "rail":
        variants = [name.removesuffix("역"), base.removesuffix("역")]
    else:
        official = compact(BUS_ALIASES.get(name, ""))
        variants = [name, official, base, BUS_SUFFIX.sub("", name), BUS_SUFFIX.sub("", base)]
    return list(dict.fromkeys(filter(None, variants)))


def read_csv(path: Path):
    raw = path.read_bytes()
    try:
        content = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        content = raw.decode("cp949")
    return csv.DictReader(io.StringIO(content))


def index_point(index: dict[str, set[Point]], kind: str, names: list[str], position: Point | None) -> None:
    if position:
        for name in names:
            for key in name_keys(kind, name):
                index[key].add(position)


def primary_index(inputs: Path) -> dict[str, dict[str, set[Point]]]:
    rail, bus = defaultdict(set), defaultdict(set)
    for row in read_csv(inputs / "rail-stations-krnetwork.csv"):
        index_point(rail, "rail", [row["역이름"]], point(row["위도좌표"], row["경도좌표"], row["주소"]))
    for row in read_csv(inputs / "transfer-centers.csv"):
        if row["운영유무"].strip().upper() != "N":
            index_point(bus, "bus", [row["여객자동차터미널명"]], point(row["위도"], row["경도"], row["시도명"]))
    return {"rail": rail, "bus": bus}


def osm_index(path: Path) -> dict[str, dict[str, set[Point]]]:
    index = {"rail": defaultdict(set), "bus": defaultdict(set)}
    if not path.is_file():
        return index
    features = osmium.FileProcessor(path).with_locations().with_filter(
        osmium.filter.TagFilter(("amenity", "bus_station"), ("railway", "station"))
    )
    for feature in features:
        tags = feature.tags
        kind = "bus" if tags.get("amenity") == "bus_station" else "rail"
        if kind == "rail" and (tags.get("station") in {"subway", "light_rail", "tram"} or tags.get("subway") == "yes"):
            continue
        names = [name for key in ("name", "name:ko", "official_name", "alt_name")
                 for name in tags.get(key, "").split(";")]
        place = tags.get("addr:province") or tags.get("addr:city") or ""
        if feature.is_node() and feature.location.valid():
            position = point(feature.location.lat, feature.location.lon, place)
        elif feature.is_way() and (nodes := [node.location for node in feature.nodes if node.location.valid()]):
            lat = [node.lat for node in nodes]
            lng = [node.lon for node in nodes]
            position = point((min(lat) + max(lat)) / 2, (min(lng) + max(lng)) / 2, place)
        else:
            continue
        index_point(index[kind], kind, names, position)
        if kind == "rail" and position and (reference := tags.get("ref:KROIS")):
            # TAGO rail IDs prefix the Korean rail operating station code with NAT.
            index[kind][f"id:NAT{reference}"].add(position)
    return index


def match(index: dict[str, set[Point]], keys: list[str], expected_region: str | None,
          shared_name: bool) -> Point | None:
    for key in keys:
        candidates = index.get(key, set())
        if expected_region:
            local = {p for p in candidates if p.region == expected_region}
            candidates = local or {p for p in candidates if p.region is None and not shared_name}
        if not candidates:
            continue
        # OSM can describe a single station as both a node and a building.
        first = min(candidates, key=lambda p: p.coordinates)
        if all(distance_m(first.coordinates, other.coordinates) <= 200 for other in candidates):
            return first
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=PROJECT / "data")
    parser.add_argument("--osm-file", type=Path, help="Optional Geofabrik extract. Defaults to data/raw/osm.")
    args = parser.parse_args()
    raw = args.data_dir / "raw"
    inputs = args.data_dir / "inputs"
    primary = primary_index(inputs / "raw")
    osm = osm_index(args.osm_file or raw / "osm" / OSM_FILENAME)
    cities = {
        str(row["citycode"]): region(row["cityname"]) for row in operation_rows(raw / "tago_rail", RAIL_CITIES)
    }
    provider = {
        "bus": {s["source_id"]: s for s in bus_stations(raw / "tago_bus") if not s["name"].startswith("제주")},
        "rail": {s["source_id"]: s for s in rail_stations(raw / "tago_rail") if not s["name"].startswith("제주")},
    }
    if not all(provider.values()):
        parser.error("Cached TAGO rail and bus lists are required")
    output = io.StringIO(newline="")
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(("kind", "source_id", "lat", "lng", "city_code"))
    routes = load_routes()
    for kind, stations in provider.items():
        seen = Counter(keys[0] for s in stations.values() if (keys := name_keys(kind, s["name"])))
        misses = []
        matched = Counter()
        for identifier, row in sorted(stations.items()):
            name = row["name"]
            city = str(row["city_code"] or "")
            keys = name_keys(kind, name)
            expected = cities.get(city) if kind == "rail" else None
            for label, catalog in (("public file", primary), ("OSM", osm)):
                index = catalog[kind]
                result = match(index, [f"id:{identifier}"], expected, False)
                if not result:
                    result = match(index, keys, expected, bool(keys and seen[keys[0]] > 1))
                if result:
                    matched[label] += 1
                    writer.writerow((kind, identifier, f"{result.latitude:.6f}", f"{result.longitude:.6f}", city))
                    break
            else:
                misses.append(identifier)
        total = len(stations)
        count = total - len(misses)
        print(f"{kind}: {count}/{total} ({count / total:.1%}), public file={matched['public file']}, OSM={matched['OSM']}")
        print(f"{kind} unmatched ({len(misses)}):")
        for identifier in misses:
            row = stations[identifier]
            print(f"  {identifier}: {row['name']} ({row['city_code'] or '-'})")
        pairs, unresolved = resolve_routes(routes, kind, stations.values())
        missing_points = sorted({i for pair in pairs for i in pair} & set(misses))
        print(f"{kind} route names without a unique TAGO ID: {', '.join(unresolved) or '-'}")
        print(f"{kind} route IDs without coordinates: {', '.join(missing_points) or '-'}")
    destination = inputs / "stations.csv"
    atomic_write(destination, output.getvalue().encode())
    print(destination)


if __name__ == "__main__":
    main()
