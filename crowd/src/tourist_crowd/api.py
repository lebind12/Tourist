import asyncio
import json
import logging
import math
import uuid
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from hmac import compare_digest
from http import HTTPStatus

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from .generator import MAX_ARRIVALS_PER_SECOND, MAX_WAITING, Limits

MAX_DURATION_SECONDS = 600
COOLDOWN = timedelta(minutes=5)
DEFAULT_ABANDONMENT = 0.1
RUNS = "/admin/traffic/runs"
LOG = logging.getLogger("uvicorn.error")


class ApiError(Exception):
    def __init__(self, status: int, code: str):
        self.status = status
        self.code = code
        super().__init__(code)


class RunStatus(StrEnum):
    RUNNING = "RUNNING"
    STOPPED = "STOPPED"
    FINISHED = "FINISHED"


@dataclass(frozen=True)
class RunPlan:
    preset: str
    limits: Limits
    duration: int = MAX_DURATION_SECONDS


PRESETS = {
    "NORMAL": RunPlan("NORMAL", Limits(300, 15, DEFAULT_ABANDONMENT)),
    "BUSY": RunPlan("BUSY", Limits(800, 45, DEFAULT_ABANDONMENT)),
    "OPENING": RunPlan("OPENING", Limits(MAX_WAITING, MAX_WAITING, DEFAULT_ABANDONMENT, opening=True)),
}
CUSTOM_FIELDS = {"preset", "targetWaiting", "durationSeconds", "arrivalsPerSecond", "purchase", "abandonmentRate"}


def parse_plan(body: object, *, public: bool) -> RunPlan:
    invalid = ApiError(400, "INVALID_REQUEST")
    if not isinstance(body, dict) or not isinstance(preset := body.get("preset"), str):
        raise invalid

    if body.keys() == {"preset"} and preset in PRESETS:
        return PRESETS[preset]
    if preset != "CUSTOM" or body.keys() - CUSTOM_FIELDS:
        raise invalid

    duration = body.get("durationSeconds")
    target = body.get("targetWaiting")
    arrivals = body.get("arrivalsPerSecond", 15)
    abandonment = body.get("abandonmentRate", DEFAULT_ABANDONMENT)
    purchase = body.get("purchase", False)
    if (
        type(duration) is not int or not 1 <= duration <= MAX_DURATION_SECONDS
        or type(target) is not int or target < 1
        or type(arrivals) is not int or arrivals < 1
        or type(abandonment) not in (int, float) or not 0 <= abandonment <= 1
        or type(purchase) is not bool
    ):
        raise invalid
    if public:
        raise ApiError(403, "DEMO_FORBIDDEN")
    if purchase or target > MAX_WAITING or arrivals > MAX_ARRIVALS_PER_SECOND:
        raise invalid
    return RunPlan(preset, Limits(target, arrivals, abandonment), duration)


def iso(instant: datetime) -> str:
    return instant.isoformat(timespec="milliseconds").replace("+00:00", "Z")


@dataclass
class Run:
    id: str
    plan: RunPlan
    started_at: datetime
    ends_at: datetime
    deadline: float
    status: RunStatus = RunStatus.RUNNING

    def response(self) -> dict:
        remaining = self.deadline - asyncio.get_running_loop().time() if self.status == RunStatus.RUNNING else 0
        return {
            "id": self.id,
            "preset": self.plan.preset,
            "status": self.status,
            "targetWaiting": self.plan.limits.target_waiting,
            "arrivalsPerSecond": self.plan.limits.arrivals_per_second,
            "startedAt": iso(self.started_at),
            "endsAt": iso(self.ends_at),
            "remainingSeconds": max(0, math.ceil(remaining)),
        }


class RunManager:
    def __init__(self, generate: Callable[[Limits], Awaitable[None]], *, now=lambda: datetime.now(UTC)):
        self._generate = generate
        self._now = now
        self._run: Run | None = None
        self._task: asyncio.Task | None = None
        self._lock = asyncio.Lock()

    async def start(self, plan: RunPlan, *, public: bool) -> dict:
        async with self._lock:
            if self._run is not None and self._run.status == RunStatus.RUNNING:
                raise ApiError(409, "TRAFFIC_ALREADY_RUNNING")
            if public and self._cooldown_until() is not None:
                raise ApiError(429, "TRAFFIC_COOLDOWN")
            now = self._now()
            deadline = asyncio.get_running_loop().time() + plan.duration
            run = Run(str(uuid.uuid4()), plan, now, now + timedelta(seconds=plan.duration), deadline)
            self._run = run
            self._task = asyncio.create_task(self._drive(run))
            return run.response()

    async def current(self, *, public: bool) -> dict:
        async with self._lock:
            cooldown = self._cooldown_until() if public else None
            result = {"cooldownUntil": iso(cooldown) if cooldown else None}
            if self._run is not None:
                result["run"] = self._run.response()
            return result

    async def stop(self, run_id: str) -> dict:
        async with self._lock:
            if self._run is None or self._run.id != run_id:
                raise ApiError(404, "TRAFFIC_RUN_NOT_FOUND")
            await self._stop_if_running()
            return self._run.response()

    async def shutdown(self) -> None:
        async with self._lock:
            await self._stop_if_running()

    async def _stop_if_running(self) -> None:
        if self._run is not None and self._run.status == RunStatus.RUNNING:
            assert self._task is not None
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
            if self._run.status == RunStatus.RUNNING:
                self._mark_stopped(self._run)

    def _cooldown_until(self) -> datetime | None:
        if self._run is None or self._run.status == RunStatus.RUNNING:
            return None
        until = self._run.ends_at + COOLDOWN
        return until if until > self._now() else None

    def _mark_stopped(self, run: Run) -> None:
        run.status = RunStatus.STOPPED
        run.ends_at = max(run.started_at, min(run.ends_at, self._now()))

    async def _drive(self, run: Run) -> None:
        deadline = asyncio.timeout_at(run.deadline)
        try:
            async with deadline:
                await self._generate(run.plan.limits)
        except TimeoutError:
            if not deadline.expired():
                LOG.exception("Traffic run %s timed out", run.id)
        except Exception:
            LOG.exception("Traffic run %s failed", run.id)
        finally:
            if deadline.expired():
                run.status = RunStatus.FINISHED
            else:
                self._mark_stopped(run)


def create_app(manager: RunManager, *, admin_token: str, public_token: str) -> Starlette:
    if not admin_token.strip() or not public_token.strip() or admin_token == public_token:
        raise ValueError("Set distinct local admin and public bearer tokens")
    admin = admin_token.encode()
    public = public_token.encode()

    def public_role(request: Request) -> bool:
        scheme, _, token = request.headers.get("Authorization", "").partition(" ")
        if scheme.lower() == "bearer":
            credential = token.encode()
            if compare_digest(credential, admin):
                return False
            if compare_digest(credential, public):
                return True
        raise ApiError(401, "ADMIN_AUTH_REQUIRED")

    async def start(request: Request) -> JSONResponse:
        demo = public_role(request)
        try:
            body = await request.json()
        except (json.JSONDecodeError, UnicodeDecodeError):
            raise ApiError(400, "INVALID_REQUEST") from None
        result = await manager.start(parse_plan(body, public=demo), public=demo)
        return JSONResponse(result, status_code=201)

    async def current(request: Request) -> JSONResponse:
        return JSONResponse(await manager.current(public=public_role(request)))

    async def stop(request: Request) -> JSONResponse:
        public_role(request)
        return JSONResponse(await manager.stop(request.path_params["run_id"]))

    async def problem(_request: Request, error: ApiError) -> JSONResponse:
        return JSONResponse(
            {"type": "about:blank", "title": HTTPStatus(error.status).phrase,
             "status": error.status, "code": error.code},
            status_code=error.status,
            headers={"WWW-Authenticate": "Bearer"} if error.status == 401 else None,
            media_type="application/problem+json",
        )

    @asynccontextmanager
    async def lifespan(_app):
        try:
            yield
        finally:
            await manager.shutdown()

    return Starlette(
        routes=[
            Route(RUNS, start, methods=["POST"]),
            Route(RUNS + "/current", current, methods=["GET"]),
            Route(RUNS + "/{run_id}", stop, methods=["DELETE"]),
        ],
        exception_handlers={ApiError: problem},
        lifespan=lifespan,
    )
