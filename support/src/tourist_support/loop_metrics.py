import asyncio
from collections import deque
from math import ceil


class LoopMonitor:
    def __init__(self, interval: float = 0.05):
        self.interval = interval
        self.samples: deque[float] = deque(maxlen=1200)
        self.sequence = 0

    def observe(self, lag: float) -> None:
        self.samples.append(lag)
        self.sequence += 1

    async def record(self) -> None:
        loop = asyncio.get_running_loop()
        while True:
            due = loop.time() + self.interval
            await asyncio.sleep(self.interval)
            self.observe(max(0.0, loop.time() - due))

    def report(self, after: int | None = None) -> dict:
        samples = list(self.samples)
        if after is not None:
            start = max(0, after - (self.sequence - len(samples)))
            samples = samples[start:]
        ordered = sorted(samples)
        return {
            "latestSeconds": samples[-1] if ordered else 0.0,
            "p95Seconds": ordered[ceil(len(ordered) * 0.95) - 1] if ordered else 0.0,
            "maxSeconds": max(ordered, default=0.0),
            "samples": len(ordered),
            "sequence": self.sequence,
        }

    def prometheus(self, after: int | None = None) -> str:
        result = self.report(after)
        values = {
            "tourist_support_event_loop_lag_seconds": result["latestSeconds"],
            "tourist_support_event_loop_lag_p95_seconds": result["p95Seconds"],
            "tourist_support_event_loop_lag_max_seconds": result["maxSeconds"],
            "tourist_support_event_loop_lag_samples": result["samples"],
            "tourist_support_event_loop_lag_sequence": result["sequence"],
        }
        return "".join(f"# TYPE {name} gauge\n{name} {value}\n" for name, value in values.items())
