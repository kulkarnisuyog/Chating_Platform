#!/bin/sh
set -eu
cd "$(dirname "$0")"

if [ -f .env.development ]; then
    export COMPOSE_ENV_FILES=.env.development,.env
fi

check_health() {
    docker compose exec -T api python check_health.py "$1"
}

restore_redis() {
    result=$?
    trap - EXIT
    docker compose start --wait redis || result=1
    exit "$result"
}

trap restore_redis EXIT
trap 'exit 1' HUP INT TERM
check_health 200
docker compose stop redis
check_health 503
docker compose start --wait redis
trap - EXIT HUP INT TERM
check_health 200
