import os
from dataclasses import dataclass


@dataclass(frozen=True)
class CrowdConfig:
    queue_internal_url: str
    max_waiting: int
    max_concurrent_actions: int


def load() -> CrowdConfig:
    queue_internal_url = os.environ.get(
        "CROWD_QUEUE_INTERNAL_URL", "http://localhost:8081/internal/queue"
    )
    if not queue_internal_url:
        raise ValueError("CROWD_QUEUE_INTERNAL_URL must not be empty")

    return CrowdConfig(
        queue_internal_url=queue_internal_url,
        max_waiting=_positive_int("CROWD_MAX_WAITING", 1500),
        max_concurrent_actions=_positive_int("CROWD_MAX_CONCURRENT_ACTIONS", 50),
    )


def _positive_int(name: str, default: int) -> int:
    raw = os.environ.get(name, str(default))
    try:
        value = int(raw)
    except ValueError as error:
        raise ValueError(f"{name} must be a positive integer, got {raw!r}") from error
    if value <= 0:
        raise ValueError(f"{name} must be positive")
    return value
