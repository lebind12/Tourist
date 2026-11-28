import os
from dataclasses import dataclass, field
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]
DEFAULT_LIMITS = {"tourapi": 1000, "bigdata": 1000, "tago": 1000, "license": 1000}


@dataclass(frozen=True)
class Settings:
    data_dir: Path = PROJECT / "data"
    service_key: str = field(default="", repr=False)
    limits: dict[str, int] = field(default_factory=lambda: DEFAULT_LIMITS.copy())

    @classmethod
    def load(cls, data_dir: Path = PROJECT / "data") -> "Settings":
        env_file = PROJECT.parent / "deploy/local/.env"
        values = {}
        if env_file.is_file():
            for line in env_file.read_text(encoding="utf-8").splitlines():
                name, separator, value = line.strip().partition("=")
                if separator and not name.startswith("#"):
                    values[name.strip()] = value.strip()
        return cls(data_dir, os.getenv("DATA_GO_KR_SERVICE_KEY", values.get("DATA_GO_KR_SERVICE_KEY", "")))
