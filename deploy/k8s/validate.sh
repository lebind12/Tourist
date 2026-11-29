#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT

helm template envoy-gateway oci://docker.io/envoyproxy/gateway-helm \
  --version v1.9.4 --namespace envoy-gateway-system --kube-version 1.35.0 --include-crds >"$work/envoy.yaml"
helm template cert-manager oci://quay.io/jetstack/charts/cert-manager \
  --version v1.21.3 --namespace cert-manager --kube-version 1.35.0 --include-crds \
  -f platform/cert-manager-values.yaml >"$work/cert-manager.yaml"
helm template strimzi oci://quay.io/strimzi-helm/strimzi-kafka-operator \
  --version 1.3.1 --namespace tourist --kube-version 1.35.0 --include-crds >"$work/strimzi.yaml"
node platform/schemas.mjs "$work" "$work/envoy.yaml" "$work/cert-manager.yaml" "$work/strimzi.yaml"
kubectl kustomize . >"$work/tourist.yaml"
node check-render.mjs <"$work/tourist.yaml"

kubeconform -strict -summary -kubernetes-version 1.35.0 -skip CustomResourceDefinition \
  -schema-location default \
  -schema-location "$work/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json" \
  "$work/tourist.yaml" "$work/envoy.yaml" "$work/cert-manager.yaml" "$work/strimzi.yaml"
