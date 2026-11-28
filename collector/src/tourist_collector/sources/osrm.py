import time
from collections.abc import Callable
from math import isfinite
from threading import Lock

import httpx

DEMO_URL = "https://router.project-osrm.org"


class OsrmClient:
    def __init__(self, client: httpx.Client, url: str = DEMO_URL, *,
                 clock: Callable[[], float] = time.monotonic,
                 sleep: Callable[[float], None] = time.sleep):
        self.client = client
        self.url = url.rstrip("/")
        self.clock = clock
        self.sleep = sleep
        self.last_started = None
        self.lock = Lock()

    def route(self, start: tuple[float, float], end: tuple[float, float]
              ) -> tuple[list[tuple[float, float]], float] | None:
        coordinates = ";".join(f"{lng:.6f},{lat:.6f}" for lat, lng in (start, end))
        with self.lock:
            if self.last_started is not None:
                wait = 1.0 - (self.clock() - self.last_started)
                if wait > 0:
                    self.sleep(wait)
            self.last_started = self.clock()
            try:
                response = self.client.get(f"{self.url}/route/v1/driving/{coordinates}", params={
                    "geometries": "geojson", "overview": "full", "steps": "false",
                    "alternatives": "false", "generate_hints": "false",
                }, headers={"User-Agent": "Tourist-collector/0.1"})
                response.raise_for_status()
                raw = response.json()
                if raw["code"] != "Ok":
                    return None
                route = raw["routes"][0]
                geometry = route["geometry"]
                if geometry["type"] != "LineString":
                    return None
                points = [(float(lng), float(lat)) for lng, lat in geometry["coordinates"]]
                distance = float(route["distance"])
                if (len(points) < 2 or distance < 0 or not isfinite(distance)
                        or any(not (-180 <= x <= 180 and -90 <= y <= 90) for x, y in points)):
                    return None
                return points, distance
            except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError):
                return None
