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

psql_query() {
    "${compose[@]}" exec -T postgres psql -X -U postgres -d tourist -v ON_ERROR_STOP=1 -Atc "$1"
}

redis_appendonly() {
    "${compose[@]}" exec -T redis redis-cli --raw CONFIG GET appendonly | awk 'NR == 2'
}

services=$("${compose[@]}" ps --format '{{.Service}} {{.Health}}') || fail 'could not read Compose service status'
for service in postgres redis kafka; do
    printf '%s\n' "$services" | grep -Fx -- "$service healthy" >/dev/null || fail "$service must be healthy"
done
printf '%s\n' 'postgres, redis, kafka: healthy'

expect 'PostgreSQL schemas' 4 psql_query \
    "select count(*) from pg_namespace where nspname in ('member','lodging','transport','support')"
expect 'PostgreSQL roles' 5 psql_query \
    "select count(*) from pg_roles where rolname in ('tourist_migrator','member_app','lodging_app','transport_app','support_app')"
expect 'PostgreSQL extension' vector psql_query \
    "select extname from pg_extension where extname='vector'"
expect 'Redis appendonly' yes redis_appendonly

"${compose[@]}" exec -T kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --list \
    || fail 'Kafka topic listing failed'
printf '%s\n' 'Kafka topic listing: OK'
