import hashlib
import json
from contextlib import contextmanager
from datetime import date
from pathlib import Path
from typing import Annotated

import httpx
import psycopg
import typer

from .config import PROJECT, Settings
from .daily import update_crowd, update_festivals
from .generate.calendar import DEFAULT_HOLIDAYS, load_holidays
from .generate.inventory import generate_inventory
from .generate.reviews import generate_reviews
from .http import PublicApi, PublicApiError
from .load.cache import publish_cache
from .load.db import DbSettings
from .load.lodging import load_lodging
from .load.member import load_member
from .load.transport import load_transport
from .normalize.attractions import normalize_attractions, read_jsonl
from .normalize.crowd import normalize_crowd, statutory_district
from .normalize.festivals import normalize_festivals
from .normalize.lodging_details import normalize_lodging_details
from .normalize.lodgings import normalize_lodgings
from .normalize.stations import normalize_stations
from .normalize.timetables import normalize_timetables
from .quota import QuotaPaused, seoul_today
from .shapes.bus import build_shapes
from .sources.bigdata import collect_forecasts, collect_visitors
from .sources.license import collect_license, import_csv
from .sources.osm import OSM_FILENAME, download_osm
from .sources.osrm import DEMO_URL, OsrmClient
from .sources.tago_bus import collect_bus
from .sources.tago_rail import DEFAULT_ROUTES, collect_rail, load_routes
from .sources.tourapi import collect_lodging_details, collect_tourapi

app = typer.Typer(no_args_is_help=True)
collect = typer.Typer(
    no_args_is_help=True,
    epilog="Exit codes: 0 completed, 1 collection error, 75 quota paused. Rerun to resume.",
)
normalize = typer.Typer(no_args_is_help=True)
shapes = typer.Typer(no_args_is_help=True)
daily = typer.Typer(no_args_is_help=True)
sample = typer.Typer(no_args_is_help=True)
app.add_typer(collect, name="collect")
app.add_typer(normalize, name="normalize")
app.add_typer(shapes, name="shapes")
app.add_typer(daily, name="daily")
DATA_DIR = PROJECT / "data"

app.add_typer(sample, name="sample")
LOADERS = {"member": load_member, "lodging": load_lodging, "transport": load_transport}


@contextmanager
def collection_session(data_dir: Path):
    try:
        with PublicApi(Settings.load(data_dir)) as api:
            yield api
    except QuotaPaused as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(75) from None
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


@collect.command("lodging-details")
def lodging_details(data_dir: Path = DATA_DIR, refresh: bool = False):
    path = data_dir / "normalized/lodgings.jsonl"
    if not path.is_file():
        raise typer.BadParameter("Normalize lodgings before collecting their details")
    with collection_session(data_dir) as api:
        collect_lodging_details(
            api, (row["source_id"] for row in read_jsonl(path) if row["source"] == "tourapi"), refresh=refresh,
        )


@collect.command("license")
def license_csv(files: list[Path], data_dir: Path = DATA_DIR):
    for source in files:
        try:
            path = import_csv(source, data_dir / "raw/license")
        except (OSError, ValueError) as error:
            raise typer.BadParameter(str(error)) from None
        typer.echo(path)


@collect.command("license-api")
def license_api(district: Annotated[list[str], typer.Option()], data_dir: Path = DATA_DIR,
                refresh: bool = False):
    with collection_session(data_dir) as api:
        collect_license(api, district, refresh=refresh)


@collect.command("bigdata")
def bigdata(data_dir: Path = DATA_DIR, district: list[str] | None = None, refresh: bool = False):
    input_digest = None
    if district is None:
        path = data_dir / "normalized/attractions.jsonl"
        if not path.is_file():
            raise typer.BadParameter("Normalize attractions or supply --district")
        snapshot = path.read_bytes()
        input_digest = hashlib.sha256(snapshot).hexdigest()
        rows = (json.loads(line) for line in snapshot.splitlines() if line.strip())
        district = [code for row in rows if (code := statutory_district(row))]
    with collection_session(data_dir) as api:
        collect_forecasts(api, district, refresh=refresh, input_digest=input_digest)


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


@normalize.command("lodging-details")
def lodging_detail_rows(data_dir: Path = DATA_DIR, raw_dir: Path | None = None):
    output = data_dir / "normalized"
    if not (output / "lodgings.jsonl").is_file():
        raise typer.BadParameter("Normalize lodgings before normalizing their details")
    show_stats(normalize_lodging_details(raw_dir or data_dir / "raw/tourapi", output))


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


@app.command("publish-cache")
def publish_cached_reference(data_dir: Path = DATA_DIR, raw_dir: Path | None = None, on: str | None = None):
    """Add validated reference rows from an incomplete collection snapshot."""
    with database_operation():
        start = date.fromisoformat(on) if on else seoul_today()
        show_stats(publish_cache(DbSettings.load(), data_dir / "normalized", raw_dir or data_dir / "raw", start))


@app.command("load")
def load(target: str, data_dir: Path = DATA_DIR):
    if target != "all" and target not in LOADERS:
        raise typer.BadParameter("Expected all, member, lodging, or transport")
    with database_operation():
        load_dataset(DbSettings.load(), data_dir / "normalized", target)


def load_dataset(settings: DbSettings, root: Path, target: str = "all", *, forecast_on: date | None = None):
    for schema in LOADERS if target == "all" else (target,):
        with settings.connect(schema) as db:
            if schema == "member":
                stats = load_member(db, root, forecast_on=forecast_on)
            else:
                stats = LOADERS[schema](db, root)
        show_stats(stats)


@shapes.command("download-osm")
def download_extract(data_dir: Path = DATA_DIR, refresh: bool = False):
    try:
        with httpx.Client(timeout=60, follow_redirects=True) as client:
            path = download_osm(client, data_dir / "raw/osm" / OSM_FILENAME, refresh=refresh)
    except (httpx.HTTPError, OSError, ValueError) as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(1) from None
    typer.echo(path)


@shapes.command("build")
def route_shapes(data_dir: Path = DATA_DIR, routes: Path = DEFAULT_ROUTES,
                 osm_file: Path | None = None, osrm_url: str = DEMO_URL, offline: bool = False):
    output = data_dir / "normalized"
    extract = osm_file or data_dir / "raw/osm" / OSM_FILENAME
    try:
        with httpx.Client(timeout=20) as client:
            osrm = None if offline else OsrmClient(client, osrm_url, cache_dir=data_dir / "raw/osrm")
            stats = build_shapes(output / "stations.jsonl", routes, output / "route_shapes.geojson",
                                 extract, osrm)
    except (OSError, RuntimeError, ValueError) as error:
        typer.echo(str(error), err=True)
        if not extract.is_file():
            typer.echo("Use shapes download-osm or pass an existing --osm-file", err=True)
        raise typer.Exit(1) from None
    unresolved = stats.pop("unresolved")
    show_stats(stats)
    for station in unresolved:
        typer.echo(f"Unresolved {station}", err=True)


@contextmanager
def database_operation():
    try:
        yield
    except QuotaPaused as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(75) from None
    except (OSError, PublicApiError, ValueError, KeyError, psycopg.Error) as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(1) from None


@app.command("generate")
def generate(on: str | None = None, holidays: Path = DEFAULT_HOLIDAYS):
    with database_operation():
        day = date.fromisoformat(on) if on is not None else seoul_today()
        show_stats(generate_inventory(DbSettings.for_test(), day, load_holidays(holidays, start=day), progress=typer.echo))


@app.command("generate-reviews")
def generated_reviews():
    """Generate demo reviews from public information already loaded for lodging."""
    with database_operation():
        show_stats(generate_reviews(DbSettings.for_test()))


@sample.command("load")
def sample_load(on: str | None = None):
    """Load the bundled demo dataset, inventory, and generated reviews."""
    with database_operation():
        day = date.fromisoformat(on) if on else seoul_today()
        settings = DbSettings.for_test()
        load_dataset(settings, PROJECT / "sample", forecast_on=day)
        show_stats(generate_inventory(settings, day, load_holidays(start=day), progress=typer.echo))
        show_stats(generate_reviews(settings))


@daily.command("roll")
def daily_roll(on: str | None = None, holidays: Path = DEFAULT_HOLIDAYS):
    with database_operation():
        day = date.fromisoformat(on) if on is not None else seoul_today()
        show_stats(generate_inventory(
            DbSettings.for_test(), day, load_holidays(holidays, start=day), prune=True, progress=typer.echo,
        ))


@daily.command("festival")
def daily_festival(data_dir: Path = DATA_DIR, on: str | None = None, from_normalized: bool = False):
    with database_operation():
        day = date.fromisoformat(on) if on is not None else seoul_today()
        show_stats(update_festivals(DbSettings.load(), data_dir, day, from_normalized=from_normalized))


@daily.command("crowd")
def daily_crowd(data_dir: Path = DATA_DIR, on: str | None = None, from_normalized: bool = False):
    with database_operation():
        day = date.fromisoformat(on) if on is not None else seoul_today()
        show_stats(update_crowd(DbSettings.load(), data_dir, day, from_normalized=from_normalized))


def main() -> None:
    app()


if __name__ == "__main__":
    main()
