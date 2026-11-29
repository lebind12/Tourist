#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
alloy_image=$(awk '/^[[:space:]]+image: grafana\/alloy:/ { print $2 }' alloy.yaml)
sandbox="tourist-alloy-net-$$"
alloy="tourist-alloy-test-$$"
cleanup() {
  docker rm -f "$alloy" "$sandbox" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker run --pull never -d --name "$sandbox" --network none --entrypoint python \
  "${ALLOY_TEST_PYTHON_IMAGE:-python:3.12-slim-bookworm}" -c 'import time; time.sleep(120)' >/dev/null
docker run --pull never -d --name "$alloy" --network "container:$sandbox" \
  --read-only --tmpfs /tmp:mode=1777 --cap-drop ALL --security-opt=no-new-privileges --user 473:473 \
  -v "$PWD/config.alloy:/etc/alloy/config.alloy:ro" \
  -e OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4319/otlp \
  -e OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic%20dGVzdDp0b2tlbg== \
  -e TOURIST_TRACE_SAMPLE_PERCENT=10 "$alloy_image" \
  run --server.http.listen-addr=0.0.0.0:12345 --storage.path=/tmp/alloy /etc/alloy/config.alloy >/dev/null

if ! docker exec -i "$sandbox" python - <platform/test-alloy.py; then
  docker logs "$alloy" >&2
  exit 1
fi
