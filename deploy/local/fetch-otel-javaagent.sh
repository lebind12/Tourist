#!/usr/bin/env bash
set -euo pipefail

local_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
version=2.33.1
sha256=e43a270df53c6f423e0ab157be9c27ccc01d5dc3232e162fe54777573db2f149
cache="$local_dir/.otel-cache"
agent="$cache/opentelemetry-javaagent-$version.jar"

verify() {
    printf '%s  %s\n' "$sha256" "$1" | shasum -a 256 -c -s
}

if [[ ! -f $agent ]] || ! verify "$agent"; then
    mkdir -p "$cache"
    temporary=$(mktemp "$cache/agent.XXXXXX")
    trap 'rm -f -- "$temporary"' EXIT
    curl --disable --fail --silent --show-error --location --retry 2 \
        --output "$temporary" \
        "https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/download/v$version/opentelemetry-javaagent.jar"
    if ! verify "$temporary"; then
        printf 'OpenTelemetry Java agent checksum did not match v%s.\n' "$version" >&2
        exit 1
    fi
    mv -f -- "$temporary" "$agent"
fi
printf '%s\n' "$agent"
