import fcntl
import json
import os
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from datetime import date, datetime
from pathlib import Path
from tempfile import NamedTemporaryFile
from zoneinfo import ZoneInfo

SEOUL = ZoneInfo("Asia/Seoul")


def seoul_today() -> date:
    return datetime.now(SEOUL).date()


@contextmanager
def file_lock(path: Path) -> Iterator[None]:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as output:
        temp_path = Path(output.name)
        try:
            output.write(data)
            output.flush()
            os.fsync(output.fileno())
            output.close()
            temp_path.replace(path)
        finally:
            temp_path.unlink(missing_ok=True)


@dataclass(frozen=True)
class Checkpoint:
    command: str
    page: int
    remaining: list
    input_digest: str | None = None
    reuse_cache: bool = False


class QuotaPaused(RuntimeError):
    pass


class QuotaLedger:
    def __init__(self, path: Path, limits: dict[str, int], today: Callable[[], date] = seoul_today):
        if any(limit < 1 for limit in limits.values()):
            raise ValueError("Quota limits must be positive")
        self.path = path
        self.limits = limits.copy()
        self.today = today

    def _read(self) -> dict:
        if not self.path.exists():
            return {"usage": {}, "checkpoints": {}}
        return json.loads(self.path.read_text(encoding="utf-8"))

    def _write(self, state: dict) -> None:
        atomic_write(self.path, json.dumps(state, ensure_ascii=False).encode())

    def reserve(self, source: str, checkpoint: Checkpoint | None) -> None:
        with file_lock(self.path.with_suffix(".lock")):
            state = self._read()
            day = self.today().isoformat()
            usage = state["usage"].setdefault(day, {})
            count = usage.get(source, 0)
            if count >= self.limits[source] * 95 // 100:
                message = f"{source} daily quota reached on {day}"
                if checkpoint is not None:
                    state["checkpoints"].setdefault(source, {})[checkpoint.command] = asdict(checkpoint)
                    self._write(state)
                    message += f"; resume at page {checkpoint.page}"
                raise QuotaPaused(message)
            usage[source] = count + 1
            self._write(state)

    def save_checkpoint(self, source: str, checkpoint: Checkpoint) -> None:
        with file_lock(self.path.with_suffix(".lock")):
            state = self._read()
            state["checkpoints"].setdefault(source, {})[checkpoint.command] = asdict(checkpoint)
            self._write(state)

    def used(self, source: str, day: date) -> int:
        return self._read()["usage"].get(day.isoformat(), {}).get(source, 0)

    def checkpoint(self, source: str, command: str) -> Checkpoint | None:
        entry = self._read()["checkpoints"].get(source, {}).get(command)
        return Checkpoint(**entry) if entry is not None else None

    def clear_checkpoint(self, source: str, command: str) -> None:
        with file_lock(self.path.with_suffix(".lock")):
            state = self._read()
            checkpoints = state["checkpoints"].get(source, {})
            if command in checkpoints:
                del checkpoints[command]
                self._write(state)
