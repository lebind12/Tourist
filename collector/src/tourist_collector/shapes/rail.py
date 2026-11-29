from dataclasses import dataclass
from itertools import pairwise

import networkx as nx
from pyproj import Transformer

from ..normalize.attractions import distance_m

MAX_STATION_SNAP_M = 600
TO_METERS = Transformer.from_crs(4326, 5179, always_xy=True)


@dataclass(frozen=True)
class RouteShape:
    coordinates: list[tuple[float, float]]
    length_km: float
    approximate: bool = False


def straight_line(start: tuple[float, float], end: tuple[float, float]) -> RouteShape:
    return RouteShape([start[::-1], end[::-1]], distance_m(start, end) / 1000, approximate=True)


def _deviation_squared(point, start, end) -> float:
    x, y = point
    x0, y0 = start
    dx, dy = end[0] - x0, end[1] - y0
    denominator = dx * dx + dy * dy
    position = ((x - x0) * dx + (y - y0) * dy) / denominator if denominator else 0
    position = max(0, min(1, position))
    return (x - x0 - position * dx) ** 2 + (y - y0 - position * dy) ** 2


def simplify(points: list[tuple[float, float]], tolerance_m: float = 30) -> list[tuple[float, float]]:
    lngs, lats = zip(*points, strict=True)
    metric = list(zip(*TO_METERS.transform(lngs, lats), strict=True))
    kept = {0, len(points) - 1}
    segments = [(0, len(points) - 1)]
    while segments:
        start, end = segments.pop()
        deviation, index = max(
            ((_deviation_squared(metric[index], metric[start], metric[end]), index)
             for index in range(start + 1, end)),
            default=(0, start),
        )
        if deviation > tolerance_m ** 2:
            kept.add(index)
            segments.extend(((start, index), (index, end)))
    return [points[index] for index in sorted(kept)]


class RailRouter:
    def __init__(self, graph: nx.Graph):
        self.graph = graph
        self.nodes = dict(graph.nodes.data("point"))
        self.components = {node: component for component, nodes in enumerate(nx.connected_components(graph))
                           for node in nodes}
        self.snaps = {}

    def _candidates(self, point: tuple[float, float]):
        if point not in self.snaps:
            candidates = {}
            for node, station in self.nodes.items():
                distance = distance_m(point, station)
                if distance <= MAX_STATION_SNAP_M:
                    component = self.components[node]
                    match = (distance, node)
                    candidates[component] = min(match, candidates.get(component, match))
            self.snaps[point] = candidates
        return self.snaps[point]

    def route(self, start: tuple[float, float], end: tuple[float, float]) -> RouteShape | None:
        origins, destinations = self._candidates(start), self._candidates(end)
        connected = origins.keys() & destinations.keys()
        pairs = [(origins[group][0] + destinations[group][0], origins[group][1], destinations[group][1])
                 for group in connected if origins[group][1] != destinations[group][1]]
        if not pairs:
            return None
        _, origin, destination = min(pairs)
        try:
            path = nx.shortest_path(self.graph, origin, destination, weight="distance")
        except nx.NetworkXNoPath:
            return None
        length = sum(self.graph.edges[a, b]["distance"] for a, b in pairwise(path))
        return RouteShape(simplify([self.nodes[node][::-1] for node in path]), length / 1000)
