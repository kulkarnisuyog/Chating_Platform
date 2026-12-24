#!/bin/sh
set -eu
test -f /.dockerenv
# Only the disposable browser container receives this public test root.
root=/public/root.crt
install -m 644 "$root" /usr/local/share/ca-certificates/frape-test.crt
update-ca-certificates
export NODE_EXTRA_CA_CERTS="$root"
db="$HOME/.local/share/pki/nssdb"
mkdir -p "$db"
certutil -N -d "sql:$db" --empty-password
certutil -A -d "sql:$db" -n frape-test -t 'C,,' -i "$root"
# Each Playwright Firefox launch creates a new private profile.
firefox=$(node -p "require('playwright').firefox.executablePath()")
policies="$(dirname "$firefox")/distribution"
mkdir -p "$policies"
printf '{"policies":{"Certificates":{"Install":["%s"]}}}\n' "$root" > "$policies/policies.json"
if [ "${1:-}" = --hmr ]; then
    export NODE_PATH="$PWD/node_modules"
    exec node /tool/test/hmr.cjs
fi
exec ./node_modules/.bin/playwright test "$@"
