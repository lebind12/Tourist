#!/usr/bin/env bash
set +x
set -euo pipefail

if [[ ${1:-} == config && ($# == 1 || ($# == 2 && $2 == --quiet)) ]]; then
    compose_args=(config --quiet)
elif [[ $# == 3 && $1 == up && $2 == -d && $3 == otel-collector ]]; then
    compose_args=(up -d otel-collector)
else
    printf 'Usage: %s {config [--quiet]|up -d otel-collector}\n' "$0" >&2
    exit 2
fi

local_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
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
    0) export TOURIST_OTEL_SAMPLE_PERCENT=10 ;;
    1) export TOURIST_OTEL_SAMPLE_PERCENT=100 ;;
    *) printf 'TOURIST_OTEL_EXPERIMENT must be 0 or 1.\n' >&2; exit 1 ;;
esac
case "${TOURIST_OTEL_DEBUG:-0}" in
    0) export TOURIST_OTEL_EXPORTERS='[otlp_http/grafana]' ;;
    1) export TOURIST_OTEL_EXPORTERS='[otlp_http/grafana, debug]' ;;
    *) printf 'TOURIST_OTEL_DEBUG must be 0 or 1.\n' >&2; exit 1 ;;
esac

# Compose can include resolved environment values in diagnostics.
docker compose --file "$local_dir/compose.yaml" --profile observability "${compose_args[@]}" >/dev/null 2>&1 || {
    status=$?
    printf 'Docker Compose %s failed (exit %s).\n' "${compose_args[0]}" "$status" >&2
    exit "$status"
}
