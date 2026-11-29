#!/usr/bin/env python3
import argparse
import http.client
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[2]
DASHBOARD_DIR = Path(__file__).resolve().with_name("dashboards")
SETTINGS = {"GRAFANA_DASHBOARD_URL", "GRAFANA_DASHBOARD_TOKEN", "GRAFANA_FOLDER_UID"}


def load_dashboards(include_support=False):
    dashboards = {}
    for path in sorted(DASHBOARD_DIR.glob("*.json")):
        if path.name == "support-loop-lag.json" and not include_support:
            continue
        dashboard = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(dashboard, dict):
            raise ValueError(f"{path.name}: expected a JSON object")
        uid = dashboard.get("uid")
        title = dashboard.get("title")
        if not isinstance(uid, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,40}", uid):
            raise ValueError(f"{path.name}: invalid dashboard UID")
        if not isinstance(title, str) or not title or not dashboard.get("panels"):
            raise ValueError(f"{path.name}: dashboard requires a title and panels")
        if uid in dashboards:
            raise ValueError(f"{path.name}: duplicate dashboard UID {uid}")
        dashboards[uid] = dashboard

    if not dashboards:
        raise ValueError(f"No dashboards found in {DASHBOARD_DIR}")
    return dashboards


def env_path(explicit):
    if explicit:
        return explicit
    if os.environ.get("TOURIST_ROOT_ENV_FILE"):
        return Path(os.environ["TOURIST_ROOT_ENV_FILE"])
    candidate = ROOT / ".env"
    if candidate.is_file():
        return candidate

    common_dir = subprocess.check_output(
        ["git", "-C", ROOT, "rev-parse", "--path-format=absolute", "--git-common-dir"],
        text=True,
    ).strip()
    return Path(common_dir).parent / ".env"


def load_settings(path):
    settings = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        key, sep, value = line.strip().removeprefix("export ").partition("=")
        if not sep or key not in SETTINGS:
            continue
        fields = shlex.split(value, comments=True)
        if len(fields) > 1:
            raise ValueError(f"Invalid value for {key} in the repository .env")
        settings[key] = fields[0] if fields else ""

    for key in ("GRAFANA_DASHBOARD_URL", "GRAFANA_DASHBOARD_TOKEN"):
        if not settings.get(key):
            raise ValueError(f"Set {key} in the repository .env")
    if not re.fullmatch(r"[A-Za-z0-9._~+/\-]+=*", settings["GRAFANA_DASHBOARD_TOKEN"]):
        raise ValueError("GRAFANA_DASHBOARD_TOKEN must be a bearer token")
    return settings


def upload(dashboards, settings):
    url = urlsplit(settings["GRAFANA_DASHBOARD_URL"])
    if (
        url.scheme != "https"
        or not url.hostname
        or url.username is not None
        or url.query
        or url.fragment
    ):
        raise ValueError("GRAFANA_DASHBOARD_URL must be an HTTPS Grafana instance URL")

    headers = {
        "Authorization": f"Bearer {settings['GRAFANA_DASHBOARD_TOKEN']}",
        "Content-Type": "application/json",
    }
    endpoint = f"{url.path.rstrip('/')}/api/dashboards/db"
    connection = http.client.HTTPSConnection(url.hostname, url.port, timeout=15)
    try:
        for uid, dashboard in dashboards.items():
            body = {
                "dashboard": dashboard,
                "folderUid": settings.get("GRAFANA_FOLDER_UID", ""),
                "overwrite": True,
            }
            connection.request("POST", endpoint, json.dumps(body).encode(), headers)
            with connection.getresponse() as response:
                if response.status != 200:
                    raise RuntimeError(f"{uid}: Grafana HTTP {response.status}")
                result = json.load(response)
                if (
                    not isinstance(result, dict)
                    or result.get("uid") != uid
                    or result.get("status") != "success"
                ):
                    raise RuntimeError(f"{uid}: Grafana did not confirm the update")
            print(f"Uploaded {uid} (HTTP 200)", flush=True)
    finally:
        connection.close()


def main():
    parser = argparse.ArgumentParser(
        description="Preview or upload the Tourist dashboards."
    )
    parser.add_argument(
        "--apply", action="store_true", help="Upload after user approval."
    )
    parser.add_argument(
        "--env-file", type=Path, help="Repository .env path for --apply."
    )
    parser.add_argument("--include-support", action="store_true", help="Include the T10 dashboard.")
    args = parser.parse_args()

    dashboards = load_dashboards(include_support=args.include_support)
    if args.apply:
        upload(dashboards, load_settings(env_path(args.env_file)))
    else:
        for uid, dashboard in dashboards.items():
            print(f"{uid}  {dashboard['title']}")


if __name__ == "__main__":
    try:
        main()
    except (
        OSError,
        ValueError,
        RuntimeError,
        http.client.HTTPException,
        subprocess.SubprocessError,
    ) as error:
        print(f"Dashboard operation failed: {error}", file=sys.stderr)
        sys.exit(1)
