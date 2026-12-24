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
    if [ "$mode" = --hmr ]; then
        set -- -f compose.test-hmr.yaml "$@"
    fi
    docker compose -p "$project" -f compose.test.yaml "$@"
}

mode=${1:-}
trap 'compose_test down' EXIT
trap 'exit 1' HUP INT TERM
if [ "$mode" = --hmr ]; then
    compose_test build browser-api browser-web gateway gateway-tls browsers
    compose_test up -d --wait test-db test-cache
    compose_test up -d --wait browser-web
    compose_test run -T --rm --no-deps browsers
    exit 0
fi
compose_test build api web browser-api browser-web gateway browsers tls-proof gateway-tls
compose_test run -T --rm --no-deps tls-proof
compose_test up -d --wait test-db test-cache
compose_test run -T --rm --no-deps api
compose_test run -T --rm --no-deps web sh -c 'npm test && npm run typecheck'
compose_test up -d --wait browser-web
compose_test run -T --rm --no-deps browsers
# Never echo the collected logs, including on a failed assertion.
logs=$(compose_test logs --no-color browser-api browser-web gateway)
case "$logs" in *'/api/v1/users/me'*) ;; *) echo 'Missing API log control' >&2; exit 1 ;; esac
case "$logs" in *FrapeBoundaryCanary*) echo 'Profile data reached service logs' >&2; exit 1 ;; esac
echo 'Service log privacy check passed'
