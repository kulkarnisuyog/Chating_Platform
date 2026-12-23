#!/bin/sh
# Disposable CI project only. Do not enable the probe on a deployed stack.
set -eu
cd "$(dirname "$0")/.."
export COMPOSE_PROJECT_NAME="relay-probe-$$"
export WEB_HOST_PORT=13001 POSTGRES_HOST_PORT=15434 DOCS_HOST_PORT=18444
stack() {
    docker compose -f compose.yaml -f compose.ingress.yaml "$@"
}

cleanup() {
    if [ -n "${first:-}" ]; then docker stop -t 1 "$first" >/dev/null || true; fi
    stack down
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

stack build api web migrate nginx
stack up -d --no-build --pull never --wait --wait-timeout 120
for service in web api; do
    bindings=$(docker inspect --format '{{len .HostConfig.PortBindings}}' "$(stack ps -q "$service")")
    test "$bindings" = 0
done
first=$(stack run -d --rm --no-deps client python -c 'import time; time.sleep(90)')
a=$(docker exec "$first" python -m tests.probe_client first)
b=$(stack run --rm -T --no-deps client python -m tests.probe_client second)
test -n "$a" && test -n "$b" && test "$a" != "$b" || exit 1
echo "Verified separate addresses, quotas, Secure cookies, Origin rejection and refresh over HTTPS."
