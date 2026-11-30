#!/usr/bin/env bash
set +x
set -euo pipefail

case "${1:-}" in
    booking-app|queue-app) app=$1; shift ;;
    *) printf 'Usage: %s {booking-app|queue-app} [Spring Boot arguments...]\n' "$0" >&2; exit 2 ;;
esac

local_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root=$(cd "$local_dir/../.." && pwd)
# shellcheck source=deploy/local/otel-app-env.sh
source "$local_dir/otel-app-env.sh"
configure_otel_app "$app" "$local_dir"

if [[ $app == booking-app ]]; then
    source "$local_dir/runtime-db.sh"
    configure_booking_database
    set -- "$@" --spring.profiles.active=local-readonly --tourist.migration.enabled=false
    key=${TOURIST_JWT_PRIVATE_KEY_PATH:-deploy/local/keys/local-1.pem}
    [[ $key == /* ]] || key="$root/$key"
    export TOURIST_JWT_PRIVATE_KEY_PATH="$key"
    export TOURIST_JWT_KID="${TOURIST_JWT_KID:-local-1}"
fi

agent=$("$local_dir/fetch-otel-javaagent.sh")
cd "$root/backend"
./gradlew ":${app}:bootJar"
cd "$app"
exec "${JAVA_HOME:+$JAVA_HOME/bin/}java" "-javaagent:$agent" \
    -jar "build/libs/$app.jar" "$@"
