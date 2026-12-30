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
RELAY_AUTHORITY_PASSWORD=$(random_id)
export RELAY_TEST_PASSWORD RELAY_AUTHORITY_PASSWORD
compose_test() {
    if [ "$mode" = --hmr ]; then
        set -- -f compose.test-hmr.yaml "$@"
    fi
    docker compose -p "$project" -f compose.test.yaml "$@"
}

mode=${1:-}
trap 'compose_test down -v' EXIT
trap 'exit 1' HUP INT TERM
compose_test build authority
compose_test up -d --wait authority-db
compose_test run -T --rm --no-deps authority python -m checkpoints.durable provision
compose_test up -d --wait authority
compose_test exec -T authority python -m checkpoints.durable seed
compose_test stop authority authority-db
compose_test up -d --force-recreate --wait authority-db
compose_test up -d --force-recreate --wait authority
compose_test exec -T authority python -m checkpoints.durable verify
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
