from pathlib import Path

from .attractions import normalize_list
from .themes import DEFAULT_THEMES


def normalize_festivals(raw: Path, output: Path, themes: Path = DEFAULT_THEMES) -> dict[str, int]:
    return normalize_list(raw, output / "festivals.jsonl", operation="searchFestival2",
                          types=("15",), themes_path=themes)
