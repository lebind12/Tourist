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

services=$("${compose[@]}" ps --format json) || fail 'could not read Compose service status'
if ! printf '%s\n' "$services" | node -e '
    const raw = require("node:fs").readFileSync(0, "utf8").trim();
    const services = raw.startsWith("[")
        ? JSON.parse(raw)
        : raw.split("\n").filter(Boolean).map(line => JSON.parse(line));
    const healthy = services.filter(service => service.Health === "healthy");
    process.exitCode = ["postgres", "redis", "kafka"]
        .every(name => healthy.some(service => service.Service === name)) ? 0 : 1;
'; then
    fail 'postgres, redis, and kafka must all be healthy'
fi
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
