import asyncio
import random as randomness
from dataclasses import asdict, dataclass
from heapq import heappop, heappush
from urllib.parse import urlsplit

import httpx

MAX_WAITING = 1500
MAX_ARRIVALS_PER_SECOND = 45
MAX_ADMISSIONS_PER_TICK = 100
INTERNAL_PATH = "/internal/queue"


def queue_origin(port: str) -> str:
    if not port.isascii() or not port.isdecimal() or len(port) > 5 or not 1 <= int(port) <= 65535:
        raise ValueError("Queue port must be an integer between 1 and 65535")
    return f"http://127.0.0.1:{int(port)}"


def queue_port(internal_url: str) -> str:
    if internal_url.startswith(("http://localhost:", "http://127.0.0.1:")):
        url = urlsplit(internal_url)
        port = url.netloc.split(":")[1]
        if internal_url in (
            f"http://localhost:{port}{INTERNAL_PATH}",
            f"http://127.0.0.1:{port}{INTERNAL_PATH}",
        ):
            queue_origin(port)
            return port
    raise ValueError("CROWD_QUEUE_INTERNAL_URL must address the local queue-app /internal/queue route")


@dataclass(frozen=True)
class Limits:
    target_waiting: int
    arrivals_per_second: int
    abandonment_rate: float = 0.0
    opening: bool = False

    def __post_init__(self) -> None:
        if not 1 <= self.target_waiting <= MAX_WAITING:
            raise ValueError("Target waiting must be between 1 and 1500")
        if self.opening:
            if self.target_waiting != MAX_WAITING or self.arrivals_per_second != MAX_WAITING:
                raise ValueError("The opening preset must use the 1500-person batch")
        elif not 1 <= self.arrivals_per_second <= MAX_ARRIVALS_PER_SECOND:
            raise ValueError("Arrivals per second must be between 1 and 45")
        if not 0 <= self.abandonment_rate <= 1:
            raise ValueError("Abandonment rate must be between 0 and 1")


@dataclass
class Metrics:
    introduced: int = 0
    waiting: int = 0
    admitted: int = 0
    abandoned: int = 0
    expired: int = 0


@dataclass(frozen=True, order=True)
class Ticket:
    sequence: int
    identity: str


class QueueClient:
    def __init__(self, client: httpx.AsyncClient):
        self._client = client

    @staticmethod
    def open(port: str, token: str, *, transport=None) -> httpx.AsyncClient:
        return QueueClient.connect(queue_origin(port), token, transport=transport)

    @staticmethod
    def connect(origin: str, token: str, *, transport=None) -> httpx.AsyncClient:
        if not token.strip():
            raise ValueError("A queue-app internal bearer token is required")
        return httpx.AsyncClient(
            base_url=origin,
            headers={"Authorization": f"Bearer {token}", "X-Tourist-Actor": "bot"},
            follow_redirects=False,
            trust_env=False,
            timeout=2.0,
            transport=transport,
        )

    async def state(self) -> tuple[int, int]:
        response = await self._client.get(INTERNAL_PATH + "/state")
        data = response.raise_for_status().json()
        return data["waitingActual"] + data["waitingSimulated"], data["pointer"]

    async def join(self, count: int, *, target_waiting: int, opening: bool) -> list[Ticket]:
        response = await self._client.post(
            INTERNAL_PATH + "/arrivals", json={"count": count, "targetWaiting": target_waiting, "opening": opening},
        )
        data = response.raise_for_status().json()
        return [Ticket(**ticket) for ticket in data["tickets"]]

    async def admit(self, tickets: list[Ticket]) -> tuple[int, list[Ticket]]:
        try:
            response = await self._client.post(
                INTERNAL_PATH + "/admissions", json={"tickets": [asdict(ticket) for ticket in tickets]},
            )
        except httpx.TransportError:
            return 0, tickets
        data = response.raise_for_status().json()
        return len(data["issued"]), [Ticket(**ticket) for ticket in data["retryable"]]


class Crowd:
    def __init__(self, queue: QueueClient, limits: Limits, *, random=randomness.random, sleep=asyncio.sleep):
        self.queue = queue
        self.limits = limits
        self.metrics = Metrics()
        self._waiting: list[Ticket] = []
        self._retryable: list[Ticket] = []
        self._opening_pending = limits.opening
        self._random = random
        self._sleep = sleep

    async def tick(self) -> None:
        waiting, pointer = await self.queue.state()
        self.metrics.waiting = waiting
        claims = self._retryable
        for _ in range(MAX_ADMISSIONS_PER_TICK - len(claims)):
            if not self._waiting or self._waiting[0].sequence > pointer:
                break
            ticket = heappop(self._waiting)
            if self._random() >= self.limits.abandonment_rate:
                claims.append(ticket)
            else:
                self.metrics.abandoned += 1
        if claims:
            admitted, self._retryable = await self.queue.admit(claims)
            self.metrics.admitted += admitted
            self.metrics.expired += len(claims) - admitted - len(self._retryable)

        if self.limits.opening and not self._opening_pending:
            return
        count = min(self.limits.target_waiting - waiting, self.limits.arrivals_per_second)
        if count <= 0:
            self._opening_pending = False
            return
        joined = await self.queue.join(count, target_waiting=self.limits.target_waiting, opening=self.limits.opening)
        for ticket in joined:
            heappush(self._waiting, ticket)
        self.metrics.introduced += len(joined)
        self.metrics.waiting += len(joined)
        if joined:
            self._opening_pending = False

    async def run(self) -> None:
        while True:
            await self.tick()
            await self._sleep(1)
