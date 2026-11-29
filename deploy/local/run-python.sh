#!/usr/bin/env bash
set +x
set -euo pipefail

app=${1:-}
case "$app" in
    support|collector) shift ;;
    *) printf 'Usage: %s {support|collector} [arguments...]\n' "$0" >&2; exit 2 ;;
esac

local_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/local/otel-app-env.sh
source "$local_dir/otel-app-env.sh"
configure_otel_app "$app" "$local_dir"

case "$app" in
    support)
        instrumentation=opentelemetry-instrumentation-fastapi==0.66b2
        command=(uvicorn tourist_support.app:app --port "${TOURIST_SUPPORT_PORT:-8090}" "$@")
        ;;
    collector)
        instrumentation=opentelemetry-instrumentation-psycopg==0.66b2
        command=(tourist-collector "$@")
        ;;
esac

export OTEL_PYTHON_LOG_AUTO_INSTRUMENTATION=true
cd "$local_dir/../../$app"
exec uv run --locked \
    --with opentelemetry-distro==0.66b2 \
    --with opentelemetry-exporter-otlp-proto-http==1.45.2 \
    --with opentelemetry-instrumentation-logging==0.66b2 \
    --with opentelemetry-instrumentation-system-metrics==0.66b2 \
    --with "$instrumentation" \
    opentelemetry-instrument "${command[@]}"
