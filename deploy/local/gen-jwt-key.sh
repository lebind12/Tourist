#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# -ne 1 || ! $1 =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
    echo 'Usage: gen-jwt-key.sh <kid> (letters, digits, dots, underscores, and hyphens)' >&2
    exit 1
fi

kid=$1
key_dir=$(cd -- "$(dirname -- "$0")" && pwd)/keys
mkdir -p -- "$key_dir"
private_key="$key_dir/$kid.pem"
public_key="$key_dir/$kid.pub.pem"
staging="$key_dir/.$kid.lock"
if ! mkdir -- "$staging"; then
    echo "If no key generator is running, remove the leftover lock directory: $staging" >&2
    exit 1
fi
trap 'rm -f -- "$staging/private.pem" "$staging/public.pem"; rmdir -- "$staging"' EXIT

if [[ -e $private_key || -L $private_key || -e $public_key || -L $public_key ]]; then
    echo "Signing key already exists for kid $kid" >&2
    exit 1
fi

openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:prime256v1 \
    -pkeyopt ec_param_enc:named_curve -out "$staging/private.pem"
if ! openssl pkey -in "$staging/private.pem" -text -noout |
    awk '/ASN1 OID: prime256v1/ { found = 1 } END { exit !found }'; then
    echo "Generated private key must use the named prime256v1 curve" >&2
    exit 1
fi
openssl pkey -in "$staging/private.pem" -pubout -out "$staging/public.pem"
chmod 600 "$staging/private.pem" "$staging/public.pem"
ln -- "$staging/private.pem" "$private_key"
if ! ln -- "$staging/public.pem" "$public_key"; then
    rm -f -- "$private_key"
    exit 1
fi
