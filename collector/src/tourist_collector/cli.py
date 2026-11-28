import typer

app = typer.Typer(no_args_is_help=True)


def main() -> None:
    app()


for command in ("collect", "normalize", "load", "generate", "daily", "shapes", "sample"):
    app.add_typer(typer.Typer(no_args_is_help=True), name=command)


if __name__ == "__main__":
    main()
