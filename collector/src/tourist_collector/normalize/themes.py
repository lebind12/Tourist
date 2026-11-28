from pathlib import Path

import yaml

from ..config import PROJECT

DEFAULT_THEMES = PROJECT / "config/themes.yaml"


def load_themes(path: Path = DEFAULT_THEMES) -> dict[str, set[str]]:
    return {name: set(codes) for name, codes in yaml.safe_load(path.read_text()).items()}


def themes_for(row: dict, themes: dict[str, set[str]]) -> list[str]:
    codes = {row.get(key) for key in ("cat1", "cat2", "cat3", "lclsSystm1", "lclsSystm2", "lclsSystm3")}
    return [name for name, group in themes.items() if group & codes]
