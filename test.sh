#!/bin/sh
set -eu
cd "$(dirname "$0")"

compose_test() {
    docker compose -f compose.yaml -f compose.test.yaml "$@"
}

compose_test build api web
compose_test run -T --rm --no-deps api
compose_test run -T --rm --no-deps web sh -c 'npm test && npm run typecheck'
