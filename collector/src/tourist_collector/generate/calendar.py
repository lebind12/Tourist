from datetime import date, timedelta
from pathlib import Path

import typer
import yaml

from ..config import PROJECT

HORIZON = 60
DEFAULT_HOLIDAYS = PROJECT / "config/holidays.yaml"


def last_inventory_day(start: date) -> date:
    return start + timedelta(days=HORIZON - 1)


def load_holidays(path: Path = DEFAULT_HOLIDAYS, *, start: date | None = None) -> set[date]:
    calendar = yaml.safe_load(path.read_text(encoding="utf-8"))
    dates = {date.fromisoformat(str(day)) for day in calendar["holidays"]}
    if start is not None:
        years = set(calendar.get("years", {day.year for day in dates}))
        end = last_inventory_day(start)
        if start.year not in years or end.year not in years:
            typer.echo(f"Warning: holiday calendar {path.name} does not cover all of {start}..{end}", err=True)
    return dates
