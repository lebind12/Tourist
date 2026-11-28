from datetime import date, timedelta
from pathlib import Path

import yaml

from ..config import PROJECT

HORIZON = 60
DEFAULT_HOLIDAYS = PROJECT / "config/holidays.yaml"


def last_inventory_day(start: date) -> date:
    return start + timedelta(days=HORIZON - 1)


def load_holidays(path: Path = DEFAULT_HOLIDAYS) -> set[date]:
    values = yaml.safe_load(path.read_text(encoding="utf-8"))["holidays"]
    return {date.fromisoformat(str(day)) for day in values}
