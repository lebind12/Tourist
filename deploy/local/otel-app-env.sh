#!/usr/bin/env bash

configure_otel_app() {
    local service_name=$1 local_dir=$2 variable
    if [[ -f $local_dir/.env ]]; then
        set -a
        # shellcheck source=/dev/null
        if ! source "$local_dir/.env" >/dev/null 2>&1; then
            printf 'Could not read deploy/local/.env as shell assignments.\n' >&2
            return 1
        fi
        set +a
    fi

    for variable in ${!OTEL_EXPORTER_OTLP_@}; do
        unset "$variable"
    done
    unset TOURIST_OTEL_AUTHORIZATION

    export OTEL_SERVICE_NAME="$service_name"
    export OTEL_RESOURCE_ATTRIBUTES="service.namespace=tourist,deployment.environment.name=local"
    export OTEL_EXPORTER_OTLP_ENDPOINT="http://127.0.0.1:${TOURIST_OTEL_HTTP_PORT:-4318}"
    export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
    export OTEL_TRACES_SAMPLER=always_on
    export OTEL_PROPAGATORS=tracecontext
    export OTEL_TRACES_EXPORTER=otlp OTEL_METRICS_EXPORTER=otlp OTEL_LOGS_EXPORTER=otlp
}
