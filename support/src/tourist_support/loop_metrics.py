import asyncio
from collections import deque
from math import ceil


class LoopMonitor:
    def __init__(self, interval: float = 0.05):
        self.interval = interval
        self.samples: deque[float] = deque(maxlen=1200)

    async def record(self) -> None:
        loop = asyncio.get_running_loop()
        while True:
            due = loop.time() + self.interval
            await asyncio.sleep(self.interval)
            self.samples.append(max(0.0, loop.time() - due))

    def report(self) -> dict:
        ordered = sorted(self.samples)
        return {
            "latestSeconds": self.samples[-1] if ordered else 0.0,
            "p95Seconds": ordered[ceil(len(ordered) * 0.95) - 1] if ordered else 0.0,
            "maxSeconds": max(ordered, default=0.0),
            "samples": len(ordered),
        }

    def prometheus(self) -> str:
        result = self.report()
        values = {
            "tourist_support_event_loop_lag_seconds": result["latestSeconds"],
            "tourist_support_event_loop_lag_p95_seconds": result["p95Seconds"],
            "tourist_support_event_loop_lag_max_seconds": result["maxSeconds"],
            "tourist_support_event_loop_lag_samples": result["samples"],
        }
        return "".join(f"# TYPE {name} gauge\n{name} {value}\n" for name, value in values.items())
