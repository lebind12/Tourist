import asyncio
import json
import logging
import math
import os
import uuid
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from hmac import compare_digest
from http import HTTPStatus
from pathlib import Path
from tempfile import NamedTemporaryFile

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from .access import AdminRole, ProductionAccess, UpstreamUnavailable
from .generator import MAX_ARRIVALS_PER_SECOND, MAX_WAITING, Limits

MAX_DURATION_SECONDS = 600
COOLDOWN = timedelta(minutes=5)
FAILURE_COOLDOWN = timedelta(seconds=30)
DEFAULT_ABANDONMENT = 0.1
RUNS = "/admin/traffic/runs"
LOG = logging.getLogger("uvicorn.error")


class ApiError(Exception):
    def __init__(self, status: int, code: str, detail: str | None = None):
        self.status = status
        self.code = code
        self.detail = detail
        super().__init__(code)


class RunStatus(StrEnum):
    RUNNING = "RUNNING"
    STOPPED = "STOPPED"
    FINISHED = "FINISHED"


class EndReason(StrEnum):
    MANUAL = "MANUAL"
    FINISHED = "FINISHED"
    FAILED = "FAILED"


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
    if purchase:
        raise ApiError(400, "INVALID_REQUEST", "1단계에서는 가상 구매를 실행할 수 없어요.")
    if arrivals > MAX_ARRIVALS_PER_SECOND:
        raise ApiError(400, "INVALID_REQUEST", f"초당 유입은 최대 {MAX_ARRIVALS_PER_SECOND}명이에요.")
    if target > MAX_WAITING:
        raise ApiError(400, "INVALID_REQUEST", f"목표 대기 인원은 최대 {MAX_WAITING}명이에요.")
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
    end_reason: EndReason | None = None

    def record(self) -> dict:
        return {
            "id": self.id,
            "plan": asdict(self.plan),
            "started_at": self.started_at.isoformat(),
            "ends_at": self.ends_at.isoformat(),
            "status": self.status,
            **({"end_reason": self.end_reason} if self.end_reason else {}),
        }

    @classmethod
    def restore(cls, record: dict) -> "Run":
        plan = record["plan"]
        reason = record.get("end_reason")
        return cls(
            record["id"],
            RunPlan(plan["preset"], Limits(**plan["limits"]), plan["duration"]),
            datetime.fromisoformat(record["started_at"]),
            datetime.fromisoformat(record["ends_at"]),
            deadline=0,
            status=RunStatus(record["status"]),
            end_reason=EndReason(reason) if reason is not None else None,
        )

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
            **({"endReason": self.end_reason} if self.status != RunStatus.RUNNING and self.end_reason else {}),
        }


class RunManager:
    def __init__(
        self,
        generate: Callable[[Limits], Awaitable[None]],
        *,
        state_file: Path,
        legacy_state_file: Path | None = None,
        max_waiting: int = MAX_WAITING,
        now=lambda: datetime.now(UTC),
    ):
        self._generate = generate
        self._now = now
        self._max_waiting = min(max_waiting, MAX_WAITING)
        self._state_file = state_file
        self._run = self._load(legacy_state_file)
        self._task: asyncio.Task | None = None
        self._lock = asyncio.Lock()

    async def start(self, plan: RunPlan, *, public: bool) -> dict:
        if plan.limits.target_waiting > self._max_waiting:
            raise ApiError(400, "INVALID_REQUEST", f"목표 대기 인원은 최대 {self._max_waiting}명이에요.")
        async with self._lock:
            if self._run is not None and self._run.status == RunStatus.RUNNING:
                raise ApiError(409, "TRAFFIC_ALREADY_RUNNING")
            if public and self._cooldown_until() is not None:
                raise ApiError(429, "TRAFFIC_COOLDOWN")
            now = self._now()
            deadline = asyncio.get_running_loop().time() + plan.duration
            run = Run(str(uuid.uuid4()), plan, now, now + timedelta(seconds=plan.duration), deadline)
            self._save(run)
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
            await self._stop_if_running(EndReason.MANUAL)
            self._save(self._run)
            return self._run.response()

    async def shutdown(self) -> None:
        async with self._lock:
            await self._stop_if_running()

    async def _stop_if_running(self, reason: EndReason | None = None) -> None:
        if self._run is not None and self._run.status == RunStatus.RUNNING:
            assert self._task is not None
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
            if self._run.status == RunStatus.RUNNING:
                self._mark_ended(self._run, reason)
                self._save(self._run)

    def _load(self, legacy_state_file: Path | None) -> Run | None:
        source = self._state_file
        try:
            raw = source.read_text(encoding="utf-8")
        except FileNotFoundError:
            if legacy_state_file is None:
                return None
            try:
                source = legacy_state_file
                raw = source.read_text(encoding="utf-8")
            except FileNotFoundError:
                return None
        run = Run.restore(json.loads(raw))
        interrupted = run.status == RunStatus.RUNNING
        if interrupted:
            self._mark_ended(run, None)
        if interrupted or source != self._state_file:
            self._save(run)
        return run

    def _save(self, run: Run) -> None:
        directory = self._state_file.parent
        directory.mkdir(parents=True, exist_ok=True)
        path = None
        try:
            with NamedTemporaryFile(mode="w", encoding="utf-8", dir=directory, delete=False) as temporary:
                path = Path(temporary.name)
                json.dump(run.record(), temporary)
                temporary.flush()
                os.fsync(temporary.fileno())
            path.replace(self._state_file)
        finally:
            if path is not None:
                path.unlink(missing_ok=True)

    def _cooldown_until(self) -> datetime | None:
        if self._run is None or self._run.status == RunStatus.RUNNING:
            return None
        delay = FAILURE_COOLDOWN if self._run.end_reason == EndReason.FAILED else COOLDOWN
        until = self._run.ends_at + delay
        return until if until > self._now() else None

    def _mark_ended(self, run: Run, reason: EndReason | None, *, at_deadline: bool = False) -> None:
        run.status = RunStatus.FINISHED if reason == EndReason.FINISHED else RunStatus.STOPPED
        run.end_reason = reason
        if not at_deadline:
            run.ends_at = max(run.started_at, min(run.ends_at, self._now()))

    async def _drive(self, run: Run) -> None:
        deadline = asyncio.timeout_at(run.deadline)
        reason = EndReason.FINISHED
        try:
            async with deadline:
                await self._generate(run.plan.limits)
        except Exception as failure:
            task = asyncio.current_task()
            if task is not None and task.cancelling() > 0:
                raise asyncio.CancelledError from failure
            if not (isinstance(failure, TimeoutError) and deadline.expired()):
                LOG.exception("Traffic run %s failed", run.id)
                reason = EndReason.FAILED
        self._mark_ended(run, reason, at_deadline=reason == EndReason.FINISHED and deadline.expired())
        try:
            self._save(run)
        except OSError:
            LOG.exception("Could not save traffic run %s", run.id)


def create_app(
    manager: RunManager, *, admin_token: str = "", public_token: str = "", production: ProductionAccess | None = None,
) -> Starlette:
    if production is None and (not admin_token.strip() or not public_token.strip() or admin_token == public_token):
        raise ValueError("Set distinct local admin and public bearer tokens")
    admin = admin_token.encode()
    public = public_token.encode()
    cache_headers = {"Cache-Control": "no-store"} if production is not None else {}

    async def public_role(request: Request) -> bool:
        authorization = request.headers.getlist("Authorization")
        scheme, _, token = (authorization[0] if len(authorization) == 1 else "").partition(" ")
        if scheme.lower() == "bearer" and token and "," not in token:
            if production is not None:
                role = await production.role(token)
                if role is None:
                    raise ApiError(401, "ADMIN_AUTH_REQUIRED")
                return role == AdminRole.DEMO
            credential = token.encode()
            if compare_digest(credential, admin):
                return False
            if compare_digest(credential, public):
                return True
        raise ApiError(401, "ADMIN_AUTH_REQUIRED")

    async def start(request: Request) -> JSONResponse:
        demo = await public_role(request)
        try:
            body = await request.json()
        except (json.JSONDecodeError, UnicodeDecodeError):
            raise ApiError(400, "INVALID_REQUEST") from None
        result = await manager.start(parse_plan(body, public=demo), public=demo)
        return JSONResponse(result, status_code=201, headers=cache_headers)

    async def current(request: Request) -> JSONResponse:
        return JSONResponse(await manager.current(public=await public_role(request)), headers=cache_headers)

    async def stop(request: Request) -> JSONResponse:
        await public_role(request)
        return JSONResponse(await manager.stop(str(request.path_params["run_id"])), headers=cache_headers)

    async def monitor(request: Request) -> JSONResponse:
        await public_role(request)
        assert production is not None
        snapshot = await production.monitor(request.scope["query_string"])
        if snapshot is None:
            raise ApiError(503, "QUEUE_CATALOG_UNAVAILABLE")
        return JSONResponse(snapshot, headers=cache_headers)

    async def problem(_request: Request, error: ApiError) -> JSONResponse:
        body = {"type": "about:blank", "title": HTTPStatus(error.status).phrase,
                "status": error.status, "code": error.code}
        if error.detail is not None:
            body["detail"] = error.detail
        return JSONResponse(
            body,
            status_code=error.status,
            headers=cache_headers | ({"WWW-Authenticate": "Bearer"} if error.status == 401 else {}),
            media_type="application/problem+json",
        )

    async def unavailable(request: Request, _error: UpstreamUnavailable) -> JSONResponse:
        return await problem(request, ApiError(502, "UPSTREAM_UNAVAILABLE"))

    @asynccontextmanager
    async def lifespan(_app):
        try:
            yield
        finally:
            try:
                await manager.shutdown()
            finally:
                if production is not None:
                    await production.close()

    stop_path = "/{run_id:uuid}" if production is not None else "/{run_id}"
    routes = [
        Route(RUNS, start, methods=["POST"]),
        Route(RUNS + "/current", current, methods=["GET"]),
        Route(RUNS + stop_path, stop, methods=["DELETE"]),
    ]
    if production is not None:
        routes.append(Route("/admin/queue", monitor, methods=["GET"]))
        for route in routes:
            route.methods.discard("HEAD")
    app = Starlette(
        routes=routes,
        exception_handlers={ApiError: problem, UpstreamUnavailable: unavailable},
        lifespan=lifespan,
    )
    app.router.redirect_slashes = production is None
    return app
