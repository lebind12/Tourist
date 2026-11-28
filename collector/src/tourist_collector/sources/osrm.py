import gzip
import hashlib
import json
import time
import zlib
from collections.abc import Callable
from contextlib import nullcontext
from math import isfinite
from pathlib import Path
from threading import Lock

import httpx

from ..quota import atomic_write, file_lock

DEMO_URL = "https://router.project-osrm.org"
ROUTE_PARAMS = {
    "geometries": "geojson", "overview": "full", "steps": "false",
    "alternatives": "false", "generate_hints": "false",
}


def _decode_route(raw: bytes) -> tuple[list[tuple[float, float]], float] | None:
    try:
        payload = json.loads(raw)
        if payload["code"] != "Ok":
            return None
        route = payload["routes"][0]
        geometry = route["geometry"]
        if geometry["type"] != "LineString":
            return None
        points = [(float(lng), float(lat)) for lng, lat in geometry["coordinates"]]
        distance = float(route["distance"])
        if (len(points) < 2 or distance < 0 or not isfinite(distance)
                or any(not (-180 <= x <= 180 and -90 <= y <= 90) for x, y in points)):
            return None
        return points, distance
    except (KeyError, IndexError, TypeError, ValueError):
        return None


class OsrmClient:
    def __init__(self, client: httpx.Client, url: str = DEMO_URL, *,
                 cache_dir: Path | None = None,
                 clock: Callable[[], float] = time.monotonic,
                 sleep: Callable[[float], None] = time.sleep):
        self.client = client
        self.url = url.rstrip("/")
        self.cache_dir = cache_dir
        self.clock = clock
        self.sleep = sleep
        self.last_started = None
        self.lock = Lock()

    def _request(self, url: httpx.URL) -> bytes | None:
        with self.lock:
            if self.last_started is not None:
                wait = 1.0 - (self.clock() - self.last_started)
                if wait > 0:
                    self.sleep(wait)
            self.last_started = self.clock()
            try:
                response = self.client.get(url, headers={"User-Agent": "Tourist-collector/0.1"})
                response.raise_for_status()
                return response.content
            except httpx.HTTPError:
                return None

    def route(self, start: tuple[float, float], end: tuple[float, float]
              ) -> tuple[list[tuple[float, float]], float] | None:
        coordinates = ";".join(f"{lng:.6f},{lat:.6f}" for lat, lng in (start, end))
        url = httpx.URL(f"{self.url}/route/v1/driving/{coordinates}", params=ROUTE_PARAMS)
        digest = hashlib.sha256(str(url).encode()).hexdigest()
        path = self.cache_dir / f"{digest}.json.gz" if self.cache_dir is not None else None
        with file_lock(path.with_suffix(".lock")) if path is not None else nullcontext():
            if path is not None and path.is_file():
                try:
                    cached = _decode_route(gzip.decompress(path.read_bytes()))
                except (OSError, EOFError, zlib.error):
                    cached = None
                if cached is not None:
                    return cached
            raw = self._request(url)
            if raw is None:
                return None
            route = _decode_route(raw)
            if route is not None and path is not None:
                atomic_write(path, gzip.compress(raw, mtime=0))
            return route
