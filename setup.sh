#!/bin/sh
set -eu
cd "$(dirname "$0")"

if [ ! -e .env ]; then
    password=$(od -An -N32 -tx1 /dev/urandom | tr -d '[:space:]')
    [ "${#password}" -eq 64 ] || exit 1
    (umask 077; set -C; sed "s/^POSTGRES_PASSWORD=$/POSTGRES_PASSWORD=$password/" .env.example > .env)
fi

docker compose up -d --build --wait --wait-timeout 180
docker compose ps
