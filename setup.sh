#!/bin/sh
set -eu
cd "$(dirname "$0")"

new_secret() {
    value=$(od -An -N32 -tx1 /dev/urandom | tr -d '[:space:]')
    [ "${#value}" -eq 64 ] || exit 1
    printf '%s' "$value"
}

if [ ! -e .env ]; then
    db=$(new_secret)
    jwt=$(new_secret)
    otp=$(new_secret)
    (umask 077; set -C; sed -e "s/^POSTGRES_PASSWORD=$/POSTGRES_PASSWORD=$db/" \
        -e "s/^JWT_SIGNING_SECRET=$/JWT_SIGNING_SECRET=$jwt/" \
        -e "s/^OTP_SECRET=$/OTP_SECRET=$otp/" .env.example > .env)
elif [ "${1:-}" = --initialize-development ] && [ ! -e .env.development ]; then
    if grep -Eq '^[[:space:]]*APP_ENV[[:space:]]*=' .env &&
       ! grep -Eq '^APP_ENV=development[[:space:]]*$' .env; then
        echo 'Development initialization requires APP_ENV=development or an absent APP_ENV.' >&2
        exit 1
    fi
    (umask 077; set -C
    for key in APP_ENV OTP_PROVIDER JWT_SIGNING_SECRET OTP_SECRET; do
        if ! grep -Eq "^[[:space:]]*(export[[:space:]]+)?$key[[:space:]]*=" .env; then
            case "$key" in
                APP_ENV) value=development ;;
                OTP_PROVIDER) value=mock ;;
                *) value=$(new_secret) ;;
            esac
            printf '\n%s=%s\n' "$key" "$value"
        fi
    done > .env.development)
fi

if [ -f .env.development ]; then
    export COMPOSE_ENV_FILES=.env.development,.env
fi
docker compose up -d --build --wait --wait-timeout 180
docker compose ps
address=$(docker compose port nginx 8080)
echo "Frap-E http://$address/  API docs http://$address/docs"
