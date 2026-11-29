#!/usr/bin/env bash
set +x
set -euo pipefail

local_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
compose=(docker compose --file "$local_dir/compose.yaml" --profile observability)

quiet_compose() {
    local status
    # Compose can include resolved environment values in diagnostics.
    "${compose[@]}" "$@" >/dev/null 2>&1 || {
        status=$?
        printf 'Docker Compose %s failed (exit %s).\n' "$1" "$status" >&2
        return "$status"
    }
}

if [[ ${1:-} == config && ($# == 1 || ($# == 2 && $2 == --quiet)) ]]; then
    unset OTEL_EXPORTER_OTLP_ENDPOINT TOURIST_OTEL_AUTHORIZATION
    compose+=(--env-file /dev/null)
    quiet_compose config --quiet --no-env-resolution
    exit
elif [[ $# == 1 && ($1 == logs || $1 == down) ]]; then
    unset OTEL_EXPORTER_OTLP_ENDPOINT TOURIST_OTEL_AUTHORIZATION
    exec "${compose[@]}" --env-file /dev/null "$1" otel-collector
elif [[ $# != 3 || $1 != up || $2 != -d || $3 != otel-collector ]]; then
    printf 'Usage: %s {config [--quiet]|up -d otel-collector|logs|down}\n' "$0" >&2
    exit 2
fi

root=$(cd "$local_dir/../.." && pwd)
env_file=${TOURIST_ROOT_ENV_FILE:-"$root/.env"}
if [[ ! -f $env_file && -z ${TOURIST_ROOT_ENV_FILE:-} ]]; then
    common_dir=$(git -C "$root" rev-parse --path-format=absolute --git-common-dir)
    env_file="$(dirname "$common_dir")/.env"
fi
if [[ ! -r $env_file ]]; then
    printf 'Set TOURIST_ROOT_ENV_FILE to the readable repository .env file.\n' >&2
    exit 1
fi

unset OTEL_EXPORTER_OTLP_ENDPOINT OTEL_EXPORTER_OTLP_HEADERS OTEL_EXPORTER_OTLP_PROTOCOL
set +a
# shellcheck source=/dev/null
if ! source "$env_file" >/dev/null 2>&1; then
    printf 'Could not read the repository .env as shell assignments.\n' >&2
    exit 1
fi
if [[ ${OTEL_EXPORTER_OTLP_ENDPOINT:-} != https://* ||
      ${OTEL_EXPORTER_OTLP_PROTOCOL:-} != http/protobuf ]]; then
    printf 'Set an HTTPS OTLP endpoint and http/protobuf protocol in the repository .env.\n' >&2
    exit 1
fi
case "${OTEL_EXPORTER_OTLP_HEADERS:-}" in
    [Aa]uthorization=Basic\ *|[Aa]uthorization=Basic%20*) ;;
    *)
        printf 'Set the OTLP Authorization Basic header in the repository .env.\n' >&2
        exit 1
        ;;
esac
export OTEL_EXPORTER_OTLP_ENDPOINT
authorization=${OTEL_EXPORTER_OTLP_HEADERS#*=}
export TOURIST_OTEL_AUTHORIZATION="${authorization//%20/ }"

case "${TOURIST_OTEL_EXPERIMENT:-0}" in
    0) unset TOURIST_OTEL_TRACE_PROCESSORS ;;
    1) export TOURIST_OTEL_TRACE_PROCESSORS='[memory_limiter, attributes/drop_url_queries, batch]' ;;
    *) printf 'TOURIST_OTEL_EXPERIMENT must be 0 or 1.\n' >&2; exit 1 ;;
esac
case "${TOURIST_OTEL_DEBUG:-0}" in
    0) export TOURIST_OTEL_EXPORTERS='[otlp_http/grafana]' ;;
    1) export TOURIST_OTEL_EXPORTERS='[otlp_http/grafana, debug]' ;;
    *) printf 'TOURIST_OTEL_DEBUG must be 0 or 1.\n' >&2; exit 1 ;;
esac

quiet_compose up -d otel-collector
