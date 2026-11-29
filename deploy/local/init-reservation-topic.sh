#!/bin/sh
set -eu

local_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)

kafka_topics() {
    docker compose -f "$local_dir/compose.yaml" --env-file "$local_dir/.env" exec -T kafka \
        /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 "$@"
}

for topic in tourist.lodging.reservation.v1 tourist.transport.reservation.v1 tourist.holiday.admission.v1; do
    kafka_topics --create --if-not-exists --topic "$topic" --partitions 3 --replication-factor 1
    description=$(kafka_topics --describe --topic "$topic")
    printf '%s\n' "$description"
    if ! printf '%s\n' "$description" |
        grep -Eq 'PartitionCount:[[:space:]]*3[[:space:]]+ReplicationFactor:[[:space:]]*1([[:space:]]|$)'; then
        printf 'Expected topic %s with 3 partitions and replication factor 1.\n' "$topic" >&2
        exit 1
    fi
done
