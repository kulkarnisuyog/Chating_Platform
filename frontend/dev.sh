#!/bin/sh
set -eu
if [ "${APP_ENV:-}" != development ]; then
    echo 'Hot reload requires APP_ENV=development' >&2
    exit 1
fi
exec npm run dev -- --hostname 127.0.0.1 --port 3000
