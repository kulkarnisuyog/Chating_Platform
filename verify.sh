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
    docker compose start redis || return 1
    redis_id=$(docker compose ps -q redis) || return 1
    [ -n "$redis_id" ] || return 1
    deadline=$(($(date +%s) + 60))
    while [ "$(date +%s)" -lt "$deadline" ]; do
        health=$(docker inspect --format '{{.State.Health.Status}}' "$redis_id") || return 1
        if [ "$health" = healthy ] && check_health 200; then
            return 0
        fi
        sleep 1
    done
    echo "Timed out after 60s waiting for healthy Redis and HTTP 200 readiness." >&2
    return 1
}

finish() {
    result=$?
    trap - EXIT
    if ! restore_redis; then
        echo "Redis recovery failed." >&2
        if [ "$result" -eq 0 ]; then result=1; fi
    fi
    exit "$result"
}

# One recovery attempt on both the success and failure paths.
trap finish EXIT
trap 'exit 1' HUP INT TERM
# Assert the effective permissions inside the running gateway.
docker compose exec -T nginx sh -ec 'test "$(stat -c %a /run/frape-key/leaf.key)" = 600; nginx -t; curl -fsS --cacert /run/frape-ca/root.crt https://127.0.0.1:8443/docs >/dev/null'
docker compose exec -T -u nginx nginx sh -ec 'test ! -r /run/frape-key/leaf.key; test ! -r /root/frape-server/leaf.key'
check_health 200
docker compose stop redis
check_health 503
