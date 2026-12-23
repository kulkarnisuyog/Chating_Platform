#!/bin/sh
# This entry point runs only in a disposable, network-isolated Linux container.
set -eu
test -f /.dockerenv
. /tool/ca.sh
for ca in restricted control; do
    mkdir "$ca"
    (
        cd "$ca"
        if [ "$ca" = control ]; then constraints=''; fi
        hierarchy
        for id in good dns sub ipv4 ipv6; do
            case "$id" in
                good) extra='' ;;
                dns) extra=',DNS:unrelated.invalid' ;;
                sub) extra=',DNS:sub.localhost' ;;
                ipv4) extra=',IP:127.0.0.2' ;;
                ipv6) extra=',IP:2001:db8::1' ;;
            esac
            leaf "$extra"
            mv leaf.key "$id.key"
            mv leaf.crt "$id.crt"
        done
        install -m 644 root.crt "/tmp/$ca.crt"
    )
done

export NODE_PATH=/tests/node_modules
node /tool/test/endpoint.cjs &
pid=$!
trap 'kill "$pid"' EXIT
# No private material is accessible to the unprivileged browser processes.
browser() {
    : > /work/requests
    runuser -u pwuser -- env HOME=/home/pwuser TMPDIR=/tmp node /tool/test/browser.cjs "$1"
    if [ "$1" != trusted ]; then test ! -s /work/requests; fi
    if grep -E '^restricted-(dns|sub|ipv4|ipv6)$' /work/requests; then exit 1; fi
}
browser untrusted
for ca in restricted control; do
    install -m 644 "/tmp/$ca.crt" "/usr/local/share/ca-certificates/$ca.crt"
done
update-ca-certificates
for db in /home/pwuser/.local/share/pki/nssdb /home/pwuser/firefox-trusted; do
    runuser -u pwuser -- mkdir -p "$db"
    if [ ! -f "$db/cert9.db" ]; then
        runuser -u pwuser -- certutil -N -d "sql:$db" --empty-password
    fi
    for ca in restricted control; do
        runuser -u pwuser -- certutil -A -d "sql:$db" -t 'C,,' -n "$ca" -i "/tmp/$ca.crt"
    done
done
browser trusted
for ca in restricted control; do
    rm "/usr/local/share/ca-certificates/$ca.crt"
    for db in /home/pwuser/.local/share/pki/nssdb /home/pwuser/firefox-trusted; do
        runuser -u pwuser -- certutil -D -d "sql:$db" -n "$ca"
    done
done
update-ca-certificates --fresh
browser removed
