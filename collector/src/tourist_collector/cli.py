from pathlib import Path

import typer

from .config import PROJECT, Settings
from .http import PublicApi, PublicApiError
from .normalize.attractions import normalize_attractions
from .normalize.festivals import normalize_festivals
from .quota import QuotaPaused, seoul_today
from .sources.tourapi import collect_tourapi

app = typer.Typer(no_args_is_help=True)
collect = typer.Typer(no_args_is_help=True)
normalize = typer.Typer(no_args_is_help=True)
app.add_typer(collect, name="collect")
app.add_typer(normalize, name="normalize")
DATA_DIR = PROJECT / "data"

for command in ("load", "generate", "daily", "shapes", "sample"):
    app.add_typer(typer.Typer(no_args_is_help=True), name=command)


@collect.command("tourapi")
def tourapi(data_dir: Path = DATA_DIR, areas: str = "all-except-jeju", refresh: bool = False,
            legacy_codes: bool = False):
    if areas != "all-except-jeju":
        raise typer.BadParameter("Expected all-except-jeju", param_hint="--areas")
    try:
        with PublicApi(Settings.load(data_dir)) as api:
            collect_tourapi(api, seoul_today(), refresh=refresh, legacy_codes=legacy_codes)
    except QuotaPaused as error:
        typer.echo(str(error))
    except PublicApiError as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(1) from None


def show_stats(stats: dict[str, int]) -> None:
    typer.echo(", ".join(f"{reason}={count}" for reason, count in sorted(stats.items())))


@normalize.command("attractions")
def attractions(data_dir: Path = DATA_DIR, raw_dir: Path | None = None):
    show_stats(normalize_attractions(raw_dir or data_dir / "raw/tourapi", data_dir / "normalized"))


@normalize.command("festivals")
def festivals(data_dir: Path = DATA_DIR, raw_dir: Path | None = None):
    show_stats(normalize_festivals(raw_dir or data_dir / "raw/tourapi", data_dir / "normalized"))


def main() -> None:
    app()


if __name__ == "__main__":
    main()
