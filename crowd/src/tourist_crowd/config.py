import os
from dataclasses import dataclass
from pathlib import Path

from .generator import INTERNAL_PATH

JWKS_PATH = "/member/.well-known/jwks.json"


@dataclass(frozen=True)
class Production:
    queue_origin: str
    jwks_url: str
    state_file: Path


@dataclass(frozen=True)
class CrowdConfig:
    queue_internal_url: str
    max_waiting: int
    max_concurrent_actions: int
    bind_host: str
    production: Production | None


def load() -> CrowdConfig:
    profile = os.environ.get("CROWD_PROFILE", "local")
    if profile not in {"local", "production"}:
        raise ValueError("CROWD_PROFILE must be local or production")
    is_production = profile == "production"
    bind_host = os.environ.get("CROWD_BIND_HOST", "0.0.0.0" if is_production else "127.0.0.1")
    if bind_host != "127.0.0.1" and not (is_production and bind_host == "0.0.0.0"):
        raise ValueError("CROWD_BIND_HOST must be 127.0.0.1, or 0.0.0.0 in production")
    queue_internal_url = os.environ.get(
        "CROWD_QUEUE_INTERNAL_URL", f"http://{'queue-app' if is_production else 'localhost'}:8081{INTERNAL_PATH}"
    )
    if not queue_internal_url:
        raise ValueError("CROWD_QUEUE_INTERNAL_URL must not be empty")

    production = None
    if is_production:
        queue_origin = _service_origin("CROWD_QUEUE_INTERNAL_URL", queue_internal_url, "queue-app", 8081, INTERNAL_PATH)
        jwks_url = os.environ.get("CROWD_JWKS_URL", f"http://booking-app:8080{JWKS_PATH}")
        _service_origin("CROWD_JWKS_URL", jwks_url, "booking-app", 8080, JWKS_PATH)
        state_file = Path(os.environ.get("CROWD_STATE_FILE", ""))
        if not state_file.is_absolute() or not state_file.name:
            raise ValueError("CROWD_STATE_FILE must be an absolute state file path in production")
        production = Production(queue_origin, jwks_url, state_file)
    return CrowdConfig(
        queue_internal_url=queue_internal_url,
        max_waiting=_positive_int("CROWD_MAX_WAITING", 1500),
        max_concurrent_actions=_positive_int("CROWD_MAX_CONCURRENT_ACTIONS", 50),
        bind_host=bind_host,
        production=production,
    )


def _service_origin(name: str, url: str, service: str, port: int, path: str) -> str:
    allowed = (service, f"{service}.tourist.svc.cluster.local")
    for host in allowed:
        origin = f"http://{host}:{port}"
        if url == origin + path:
            return origin
    raise ValueError(f"{name} must address the in-cluster {service} Service at {path}")


def _positive_int(name: str, default: int) -> int:
    raw = os.environ.get(name, str(default))
    try:
        value = int(raw)
    except ValueError as error:
        raise ValueError(f"{name} must be a positive integer, got {raw!r}") from error
    if value <= 0:
        raise ValueError(f"{name} must be positive")
    return value
