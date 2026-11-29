#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
python=$(uv run --locked --project "$root/crowd" python -c 'import sys; print(sys.executable)')
java=java
if [[ -n "${JAVA_HOME:-}" ]]; then
    java="$JAVA_HOME/bin/java"
fi
(cd "$root/backend" && ./gradlew :queue-app:bootJar --console=plain)

read -r queue_port crowd_port < <("$python" -c '
from contextlib import closing
from socket import socket
with closing(socket()) as queue, closing(socket()) as crowd:
    queue.bind(("127.0.0.1", 0))
    crowd.bind(("127.0.0.1", 0))
    print(queue.getsockname()[1], crowd.getsockname()[1])
')
scratch=$(mktemp -d "${TMPDIR:-/tmp}/tourist-t09.XXXXXX")
queue_pid=
crowd_pid=
redis_id=
state_file=
cleanup() {
    for pid in "$crowd_pid" "$queue_pid"; do
        if [[ -n "$pid" ]]; then
            kill "$pid" 2>/dev/null || true
            wait "$pid" 2>/dev/null || true
        fi
    done
    if [[ -n "$redis_id" ]]; then
        docker stop "$redis_id" >/dev/null
    fi
    if [[ -n "$state_file" ]]; then
        if [[ -f "$state_file" ]]; then
            cp "$state_file" "$scratch/run.json"
        fi
        "$python" -c '
from pathlib import Path
import sys
state = Path(sys.argv[1])
state.unlink(missing_ok=True)
state.with_name(state.name + ".lock").unlink(missing_ok=True)
if state.parent.exists():
    state.parent.rmdir()
' "$state_file"
    fi
    rm -f "$scratch/queue.pem" "$scratch/queue.pub.pem"
    printf 'Logs: %s\n' "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

redis_id=$(docker run --detach --rm --publish 127.0.0.1::6379 redis:7.4-alpine)
redis_port=$(docker port "$redis_id" 6379/tcp | cut -d: -f2)
openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out "$scratch/queue.pem"
openssl pkey -in "$scratch/queue.pem" -pubout -out "$scratch/queue.pub.pem"
TOURIST_QUEUE_TICKET_SECRET=$(openssl rand -base64 32)
export TOURIST_QUEUE_JWT_KID=t09-local
export TOURIST_QUEUE_JWT_PRIVATE_KEY_PATH="$scratch/queue.pem"
export TOURIST_QUEUE_JWT_PUBLIC_KEY_PATH="$scratch/queue.pub.pem"
TOURIST_QUEUE_LOCAL_ADMIN_TOKEN=$(openssl rand -hex 24)
TOURIST_QUEUE_CROWD_TOKEN=$(openssl rand -hex 24)
CROWD_ADMIN_TOKEN=$(openssl rand -hex 24)
CROWD_PUBLIC_TOKEN=$(openssl rand -hex 24)
export TOURIST_QUEUE_TICKET_SECRET TOURIST_QUEUE_LOCAL_ADMIN_TOKEN TOURIST_QUEUE_CROWD_TOKEN
export CROWD_ADMIN_TOKEN CROWD_PUBLIC_TOKEN
state_candidate=$("$python" -c 'import sys; from tourist_crowd.__main__ import state_file_for; print(state_file_for(sys.argv[1]))' "$queue_port")
if [[ -e "$(dirname "$state_candidate")" ]]; then
    printf 'The temporary queue port already has a state directory. Run the check again.\n' >&2
    exit 1
fi
state_file=$state_candidate
export CROWD_STATE_FILE="$scratch/legacy-run.json"
export CROWD_MAX_WAITING=1500
export CROWD_QUEUE_INTERNAL_URL="http://127.0.0.1:$queue_port/internal/queue"

"$java" -jar "$root/backend/queue-app/build/libs/queue-app.jar" \
    --server.address=127.0.0.1 --server.port="$queue_port" --spring.profiles.active=local \
    --spring.data.redis.url="redis://127.0.0.1:$redis_port" \
    --tourist.queue.monitor-event-id=seollal --tourist.queue.catalog-enabled=false \
    '--tourist.queue.events[0].id=seollal' '--tourist.queue.events[0].opens-at=2020-01-01T00:00:00Z' \
    '--tourist.queue.events[0].capacity=1000' '--tourist.queue.events[0].max-per-second=2' \
    >"$scratch/queue.log" 2>&1 &
queue_pid=$!
"$python" -m tourist_crowd --port "$crowd_port" >"$scratch/crowd.log" 2>&1 &
crowd_pid=$!
printf 'Loopback ports: queue-app=%s, crowd=%s, Redis=%s\n' "$queue_port" "$crowd_port" "$redis_port"
"$python" "$root/crowd/tests/local_traffic_check.py" "$queue_port" "$crowd_port"
