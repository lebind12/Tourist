import os
from itertools import pairwise
from pathlib import Path
from tempfile import NamedTemporaryFile

import httpx
import networkx as nx
import osmium

from ..normalize.attractions import distance_m, location_error
from ..quota import file_lock

OSM_FILENAME = "south-korea-latest.osm.pbf"
OSM_URL = f"https://download.geofabrik.de/asia/{OSM_FILENAME}"


def download_osm(client: httpx.Client, destination: Path, *, refresh: bool = False) -> Path:
    with file_lock(destination.with_suffix(".lock")):
        if destination.is_file() and not refresh:
            return destination
        with client.stream("GET", OSM_URL) as response:
            response.raise_for_status()
            with NamedTemporaryFile(dir=destination.parent, delete=False) as output:
                temporary = Path(output.name)
                try:
                    for chunk in response.iter_bytes():
                        output.write(chunk)
                    if output.tell() == 0:
                        raise ValueError("Geofabrik returned an empty extract")
                    output.flush()
                    os.fsync(output.fileno())
                    output.close()
                    temporary.replace(destination)
                finally:
                    temporary.unlink(missing_ok=True)
    return destination


class _RailWays(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.graph = nx.Graph()

    def way(self, way) -> None:
        if way.tags.get("railway") != "rail" or "service" in way.tags:
            return
        for start, end in pairwise(way.nodes):
            if not start.location.valid() or not end.location.valid():
                continue
            origin = (start.lat, start.lon)
            target = (end.lat, end.lon)
            if location_error(*origin) or location_error(*target):
                continue
            self.graph.add_node(start.ref, point=origin)
            self.graph.add_node(end.ref, point=target)
            self.graph.add_edge(start.ref, end.ref, distance=distance_m(origin, target))


def load_rail_graph(path: Path) -> nx.Graph:
    handler = _RailWays()
    handler.apply_file(str(path), locations=True)
    return handler.graph
