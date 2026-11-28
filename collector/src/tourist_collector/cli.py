from contextlib import contextmanager
from datetime import date
from pathlib import Path
from typing import Annotated

import typer

from .config import PROJECT, Settings
from .http import PublicApi, PublicApiError
from .normalize.attractions import normalize_attractions, read_jsonl
from .normalize.crowd import normalize_crowd, statutory_district
from .normalize.festivals import normalize_festivals
from .normalize.lodgings import normalize_lodgings
from .normalize.stations import normalize_stations
from .normalize.timetables import normalize_timetables
from .quota import QuotaPaused, seoul_today
from .sources.bigdata import collect_forecasts, collect_visitors
from .sources.license import import_csv
from .sources.tago_bus import collect_bus
from .sources.tago_rail import DEFAULT_ROUTES, collect_rail, load_routes
from .sources.tourapi import collect_tourapi

app = typer.Typer(no_args_is_help=True)
collect = typer.Typer(no_args_is_help=True)
normalize = typer.Typer(no_args_is_help=True)
app.add_typer(collect, name="collect")
app.add_typer(normalize, name="normalize")
DATA_DIR = PROJECT / "data"

for command in ("load", "generate", "daily", "shapes", "sample"):
    app.add_typer(typer.Typer(no_args_is_help=True), name=command)


@contextmanager
def collection_session(data_dir: Path):
    try:
        with PublicApi(Settings.load(data_dir)) as api:
            yield api
    except QuotaPaused as error:
        typer.echo(str(error))
    except (PublicApiError, ValueError) as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(1) from None


@collect.command("tourapi")
def tourapi(data_dir: Path = DATA_DIR, areas: str = "all-except-jeju", refresh: bool = False,
            legacy_codes: bool = False):
    if areas != "all-except-jeju":
        raise typer.BadParameter("Expected all-except-jeju", param_hint="--areas")
    with collection_session(data_dir) as api:
        collect_tourapi(api, seoul_today(), refresh=refresh, legacy_codes=legacy_codes)


@collect.command("tourapi-lodgings")
def tourapi_lodgings(data_dir: Path = DATA_DIR, refresh: bool = False, legacy_codes: bool = False):
    with collection_session(data_dir) as api:
        collect_tourapi(api, seoul_today(), refresh=refresh, legacy_codes=legacy_codes, lodgings_only=True)


@collect.command("license")
def license_csv(files: list[Path], data_dir: Path = DATA_DIR):
    for source in files:
        try:
            path = import_csv(source, data_dir / "raw/license")
        except (OSError, ValueError) as error:
            raise typer.BadParameter(str(error)) from None
        typer.echo(path)


@collect.command("bigdata")
def bigdata(data_dir: Path = DATA_DIR, district: list[str] | None = None, refresh: bool = False):
    if district is None:
        path = data_dir / "normalized/attractions.jsonl"
        if not path.is_file():
            raise typer.BadParameter("Normalize attractions or supply --district")
        district = [code for row in read_jsonl(path) if (code := statutory_district(row))]
    with collection_session(data_dir) as api:
        collect_forecasts(api, district, refresh=refresh)


@collect.command("bigdata-visitors")
def bigdata_visitors(start: str, end: str, data_dir: Path = DATA_DIR, refresh: bool = False):
    with collection_session(data_dir) as api:
        collect_visitors(api, date.fromisoformat(start), date.fromisoformat(end), refresh=refresh)


@collect.command("tago-rail")
def tago_rail(start: str, data_dir: Path = DATA_DIR, routes: Path = DEFAULT_ROUTES, refresh: bool = False):
    with collection_session(data_dir) as api:
        missing = collect_rail(api, date.fromisoformat(start), load_routes(routes), refresh=refresh)
        if missing:
            typer.echo("Unresolved rail stations: " + ", ".join(missing), err=True)


@collect.command("tago-bus")
def tago_bus(start: str, data_dir: Path = DATA_DIR, routes: Path = DEFAULT_ROUTES, refresh: bool = False):
    with collection_session(data_dir) as api:
        missing = collect_bus(api, date.fromisoformat(start), load_routes(routes), refresh=refresh)
        if missing:
            typer.echo("Unresolved bus terminals: " + ", ".join(missing), err=True)


def show_stats(stats: dict[str, int]) -> None:
    typer.echo(", ".join(f"{reason}={count}" for reason, count in sorted(stats.items())))


@normalize.command("attractions")
def attractions(data_dir: Path = DATA_DIR, raw_dir: Path | None = None):
    show_stats(normalize_attractions(raw_dir or data_dir / "raw/tourapi", data_dir / "normalized"))


@normalize.command("festivals")
def festivals(data_dir: Path = DATA_DIR, raw_dir: Path | None = None):
    show_stats(normalize_festivals(raw_dir or data_dir / "raw/tourapi", data_dir / "normalized"))


@normalize.command("crowd")
def crowd(data_dir: Path = DATA_DIR, raw_dir: Path | None = None):
    output = data_dir / "normalized"
    show_stats(normalize_crowd(raw_dir or data_dir / "raw/bigdata",
                              output / "attractions.jsonl", output))


@normalize.command("lodgings")
def lodgings(data_dir: Path = DATA_DIR, raw_dir: Path | None = None,
             license_dir: Path | None = None):
    show_stats(normalize_lodgings(raw_dir or data_dir / "raw/tourapi",
                                 license_dir or data_dir / "raw/license",
                                 data_dir / "normalized"))


@normalize.command("transport")
def transport(start: str, coordinates: Annotated[list[Path], typer.Option()], data_dir: Path = DATA_DIR,
              raw_dir: Path | None = None):
    output = data_dir / "normalized"
    raw = raw_dir or data_dir / "raw"
    try:
        day = date.fromisoformat(start)
        show_stats(normalize_stations(raw, coordinates, output / "attractions.jsonl", output))
        show_stats(normalize_timetables(raw, output / "stations.jsonl", output, day))
    except (OSError, ValueError) as error:
        raise typer.BadParameter(str(error)) from None


def main() -> None:
    app()


if __name__ == "__main__":
    main()
