#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
compose=(docker compose -f "$script_dir/compose.yaml")

fail() {
    printf 'FAIL: %s\n' "$1" >&2
    exit 1
}

expect() {
    local label=$1 expected=$2 actual
    shift 2
    actual=$("$@") || fail "$label query failed"
    [[ $actual == "$expected" ]] || fail "$label expected '$expected', got '$actual'"
    printf '%s: %s\n' "$label" "$actual"
}

redis_appendonly() {
    "${compose[@]}" exec -T redis redis-cli --raw CONFIG GET appendonly | awk 'NR == 2'
}

services=$("${compose[@]}" ps --format '{{.Service}} {{.Health}}') || fail 'could not read Compose service status'
for service in redis kafka; do
    printf '%s\n' "$services" | grep -Fx -- "$service healthy" >/dev/null || fail "$service must be healthy"
done
printf '%s\n' 'redis, kafka: healthy'

expect 'Redis appendonly' yes redis_appendonly

"${compose[@]}" exec -T kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --list \
    || fail 'Kafka topic listing failed'
printf '%s\n' 'Kafka topic listing: OK'
