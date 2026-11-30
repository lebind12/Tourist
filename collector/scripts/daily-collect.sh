#!/bin/bash
set +x
set -euo pipefail
umask 077
export TZ=Asia/Seoul
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"

implementation="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
root="${TOURIST_COLLECTION_ROOT:-$implementation}"
runtime_dir="${TOURIST_RUNTIME_DIR:-$HOME/.local/share/tourist/release-cloud-rollout}"
publish_env="${TOURIST_PUBLISH_ENV_FILE:-$runtime_dir/collector-publish.env}"
collector="$root/collector"
data="$collector/data"
state="$data/state"
stages="$state/national"
env_file="$root/deploy/local/.env"
day="$(date +%F)"

run_publisher() {
    PYTHONPATH="$implementation/collector/src" "$collector/.venv/bin/python" \
        "$implementation/collector/scripts/publish-collected.py" "$data" "$publish_env" "$@"
}

case "${1:-}" in
    --check-db) run_publisher --check-db; exit ;;
    "") ;;
    *) printf 'Usage: %s [--check-db]\n' "$0" >&2; exit 2 ;;
esac

mkdir -p "$data/logs" "$stages"
log="$data/logs/$day.log"

setup_error() {
    printf '%s ERROR %s\n' "$(date +%FT%T%z)" "$1" | tee -a "$log" >&2
    exit 1
}
[[ -r "$publish_env" ]] || setup_error "Cannot read the Supabase publisher credentials file"
[[ -r "$env_file" ]] || setup_error 'deploy/local/.env is required'
set -a
# This is the same local shell-compatible environment file used to launch the booking app.
if ! source "$env_file" >/dev/null 2>&1; then
    setup_error 'Could not read deploy/local/.env'
fi
set +a
[[ -n "${DATA_GO_KR_SERVICE_KEY:-}" ]] || setup_error 'DATA_GO_KR_SERVICE_KEY is missing'
if command -v uv >/dev/null 2>&1; then
    cli=(uv run --locked tourist-collector)
elif [[ -x "$collector/.venv/bin/tourist-collector" ]]; then
    cli=("$collector/.venv/bin/tourist-collector")
else
    setup_error 'Install uv or prepare collector/.venv with uv sync --locked'
fi

lock="$state/national.lock"
if ! /usr/bin/shlock -f "$lock" -p "$$"; then
    if [[ -f "$lock" ]]; then
        printf '%s Another national collection is already running\n' "$(date +%FT%T%z)" | tee -a "$log"
        exit 0
    fi
    setup_error 'Could not acquire the national collection lock'
fi
trap 'rm -f -- "$lock"' EXIT

timestamp() { date +%FT%T%z; }

redact() {
    python3 -u -c '
import os
import re
import sys
from urllib.parse import quote, quote_plus

key = os.environ["DATA_GO_KR_SERVICE_KEY"]
representations = {key, quote(key, safe=""), quote_plus(key)}
for line in sys.stdin:
    for value in sorted(representations, key=len, reverse=True):
        line = line.replace(value, "***")
    sys.stdout.write(re.sub(r"(?i)(servicekey=)[^&\s]+", r"\1***", line))
'
}

run_step() {
    local step="$1" status
    shift
    if [[ -f "$stages/$step.done" ]]; then
        return
    fi
    printf '%s START %s\n' "$(timestamp)" "$step"
    if "$@"; then
        : >"$stages/$step.done"
        printf '%s DONE %s\n' "$(timestamp)" "$step"
    else
        status=$?
        if [[ "$status" -eq 75 ]]; then
            date +%F >"$stages/paused-on"
            printf '%s PAUSED %s (quota)\n' "$(timestamp)" "$step"
            exit 0
        fi
        printf '%s ERROR %s (exit %s)\n' "$(timestamp)" "$step" "$status" >&2
        exit 1
    fi
}

required_input() {
    if [[ ! -s "$1" ]]; then
        printf 'Required input is missing or empty: %s\n' "$1" >&2
        return 1
    fi
}

main() {
    cd "$collector"
    if [[ -f "$state/national-done" ]]; then
        printf '%s National collection and load already complete\n' "$(timestamp)"
        return
    fi

    if [[ -f "$stages/paused-on" && "$(cat "$stages/paused-on")" == "$day" ]]; then
        printf '%s Already paused on quota for this Seoul date\n' "$(timestamp)"
        return
    fi

    run_step 01-tourapi "${cli[@]}" collect tourapi
    run_step 02-attractions "${cli[@]}" normalize attractions
    run_step 03-festivals "${cli[@]}" normalize festivals
    run_step 04-bigdata "${cli[@]}" collect bigdata
    run_step 05-crowd "${cli[@]}" normalize crowd
    run_step 06-tourapi-lodgings "${cli[@]}" collect tourapi-lodgings
    license_csv="${TOURIST_LICENSE_CSV:-$data/inputs/lodgings.csv}"
    run_step 07-license-input required_input "$license_csv"
    run_step 08-license "${cli[@]}" collect license "$license_csv"
    run_step 09-lodgings "${cli[@]}" normalize lodgings
    run_step 10-lodging-details "${cli[@]}" collect lodging-details
    run_step 11-normalize-details "${cli[@]}" normalize lodging-details

    if [[ ! -s "$stages/tago-start" ]]; then
        date -v+1d +%F >"$stages/tago-start.tmp"
        mv -- "$stages/tago-start.tmp" "$stages/tago-start"
    fi
    tago_start="$(cat "$stages/tago-start")"
    run_step 12-tago-rail "${cli[@]}" collect tago-rail "$tago_start"
    run_step 13-tago-bus "${cli[@]}" collect tago-bus "$tago_start"
    coordinates="${TOURIST_STATION_COORDINATES:-$data/inputs/stations.csv}"
    run_step 14-coordinate-input required_input "$coordinates"
    run_step 15-transport "${cli[@]}" normalize transport "$tago_start" --coordinates "$coordinates"
    run_step 16-osm "${cli[@]}" shapes download-osm
    run_step 17-shapes "${cli[@]}" shapes build

}

run_collection() {
    (main)
    run_publisher
}

# Keep the pipeline's status and wait for the redacted log to flush before exiting.
set +e
(set -e; run_collection) 2>&1 | redact | tee -a "$log"
pipeline_status=$?
exit "$((pipeline_status != 0))"
