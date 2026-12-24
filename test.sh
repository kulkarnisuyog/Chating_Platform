#!/bin/sh
set -eu
cd "$(dirname "$0")"

random_id() {
    value=$(od -An -N16 -tx1 /dev/urandom | tr -d '[:space:]')
    [ "${#value}" -eq 32 ] || exit 1
    printf '%s' "$value"
}
project="relay-test-$(random_id)"
RELAY_TEST_PASSWORD=$(random_id)
export RELAY_TEST_PASSWORD
compose_test() {
    docker compose -p "$project" -f compose.test.yaml "$@"
}

compose_test build api web browser-api browser-web gateway browsers tls-proof gateway-tls
trap 'compose_test down' EXIT
trap 'exit 1' HUP INT TERM
compose_test run -T --rm --no-deps tls-proof
compose_test up -d --wait test-db test-cache
compose_test run -T --rm --no-deps api
compose_test run -T --rm --no-deps web sh -c 'npm test && npm run typecheck'
compose_test up -d --wait browser-web
compose_test run -T --rm --no-deps browsers
