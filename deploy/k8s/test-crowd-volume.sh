#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
image=${1:-}
rendered=${2:-}
own_render=0
if [[ -z "$rendered" ]]; then
  own_render=1
  rendered=$(mktemp)
  trap 'rm -f "$rendered"' EXIT
  kubectl kustomize . >"$rendered"
fi
settings=$(node --input-type=module - "$rendered" <<'JS'
import { readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';
const deployment = parseAllDocuments(readFileSync(process.argv[2], 'utf8'))
  .map((doc) => doc.toJSON()).find((object) => object.kind === 'Deployment' && object.metadata.name === 'crowd');
const pod = deployment.spec.template.spec;
const container = pod.containers[0];
const {runAsUser, runAsGroup, fsGroup} = pod.securityContext;
const {mountPath} = container.volumeMounts.find(({name}) => name === 'state');
const {containerPort} = container.ports[0];
const probe = container.readinessProbe.httpGet.path;
console.log([runAsUser, runAsGroup, fsGroup, mountPath, containerPort, probe, container.image].join(' '));
for (const {name, value} of container.env) {
  if (value !== undefined) console.log(name + '=' + value);
}
JS
)
IFS=' ' read -r uid gid fs_group mount port probe rendered_image <<<"${settings%%$'\n'*}"
image=${image:-$rendered_image}
env_args=()
while IFS= read -r setting; do
  env_args+=(--env "$setting")
done <<<"${settings#*$'\n'}"

docker image inspect "$image" >/dev/null
volume=$(docker volume create)
container=
cleanup() {
  if [[ -n "$container" ]]; then
    docker rm -f "$container" >/dev/null 2>&1 || true
  fi
  docker volume rm "$volume" >/dev/null
  if [[ "$own_render" == 1 ]]; then rm -f "$rendered"; fi
}
trap cleanup EXIT

docker run --pull never --rm --network none --user 0:0 --mount "type=volume,src=$volume,dst=$mount,volume-nocopy" \
  --entrypoint sh "$image" -ec 'chown "0:$1" "$2"; chmod 2775 "$2"' sh "$fs_group" "$mount"
container=$(docker run --pull never -d --network none --user "$uid:$gid" --group-add "$fs_group" \
  --read-only --cap-drop ALL --security-opt=no-new-privileges --mount "type=volume,src=$volume,dst=$mount,volume-nocopy" \
  --env TOURIST_QUEUE_CROWD_TOKEN=t12-local-test "${env_args[@]}" "$image")

for attempt in {1..20}; do
  if [[ $(docker inspect --format '{{.State.Running}}' "$container") != true ]]; then
    docker logs "$container" >&2
    exit 1
  fi
  if docker exec "$container" python -c '
import http.client, sys
port, path = int(sys.argv[1]), sys.argv[2]
connection = http.client.HTTPConnection("127.0.0.1", port, timeout=1)
connection.request("GET", path)
assert connection.getresponse().status == 200
' "$port" "$probe" 2>/dev/null; then
    docker exec "$container" test -f "$mount/state/run.json.lock"
    printf 'Crowd started as %s:%s with fsGroup %s on a setgid volume.\n' "$uid" "$gid" "$fs_group"
    exit 0
  fi
  sleep 1
done
docker logs "$container" >&2
exit 1
