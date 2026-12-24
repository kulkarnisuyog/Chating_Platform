#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
action=${1:-status}
if [ "$action" = isolated ]; then : "${FRAPE_TLS_DIR:?Set a fresh directory for isolated tests}"; fi
base=${FRAPE_TLS_DIR:-$HOME/.frape/tls}
case "$base" in /*) ;; *) echo 'Use an absolute certificate directory.' >&2; exit 1 ;; esac
if [ -d "$base/root.crt" ]; then
    echo 'TLS setup failed: root.crt is a directory. Expected a certificate file. Inspect the TLS directory before retrying.' >&2
    exit 1
fi
if [ "$action" = setup ] && [ -d "$base" ] && [ ! -e "$base/root.crt" ] && [ -n "$(ls -A "$base")" ]; then
    echo 'TLS setup failed: root.crt is missing from a nonempty directory. Inspect the existing files before retrying.' >&2
    exit 1
fi
if [ "$action" = setup ] || [ "$action" = isolated ]; then mkdir -p "$base"; fi
base=$(cd "$base" && pwd -P)
case "$base/" in "$(pwd -P)/"*) echo 'Keep certificates outside the checkout.' >&2; exit 1 ;; esac
test "$(ls -ld "$base" | cut -c1-10)" = drwx------ || { echo 'Expected owner-only directory mode 0700.' >&2; exit 1; }
test "$(ls -nd "$base" | awk '{print $3}')" = "$(id -u)" || { echo 'Wrong certificate directory owner.' >&2; exit 1; }
uid=$(id -u)
gid=$(id -g)
security=$(docker info --format '{{json .SecurityOptions}}')
case "$security" in *rootless*) uid=0; gid=0 ;; esac
issue() {
    op=$1
    shift
    docker run --rm "$@" --read-only --network none --memory 128m --memory-swap 128m \
        --user "$uid:$gid" --ulimit core=0 --tmpfs "/work:rw,noexec,nosuid,nodev,mode=0700,uid=$uid,gid=$gid" \
        --mount "type=bind,src=$PWD/infrastructure/tls,dst=/tool,readonly" \
        --mount "type=bind,src=$base,dst=/out" --entrypoint sh \
        "$(cat infrastructure/tls/image)" /tool/issue.sh "$op"
}
interactive() {
    test -t 0 && test -t 1 || { echo 'Certificate setup requires an interactive terminal.' >&2; exit 1; }
}
root=$base/root.crt
case "$action" in
    isolated) issue isolated; exit ;;
    renew) interactive; issue renew -it; exit ;;
    status) issue status; exit ;;
    setup)
        if [ ! -e "$root" ]; then interactive; issue init -it; else issue prepare; fi ;;
    uninstall) test -f "$root" ;;
    *) echo 'Expected setup, status, isolated, renew or uninstall.' >&2; exit 1 ;;
esac
fingerprint=$(openssl x509 -in "$root" -noout -fingerprint -sha256 | cut -d= -f2 | tr -d :)
test "${#fingerprint}" = 64
openssl x509 -in "$root" -noout -subject -enddate
echo "Root SHA-256 $fingerprint. Undo trust with ./certificates.sh uninstall."
trusted=no
case "$(uname -s)" in
    Darwin)
        store="$HOME/Library/Keychains/login.keychain-db"
        if security find-certificate -a -Z "$store" | grep -qi "$fingerprint"; then
            trusted=yes
            if [ "$action" = setup ]; then
                security verify-cert -c "$base/server/chain.crt" -c "$base/issuer.crt" -p ssl -s localhost
            fi
        fi ;;
    Linux)
        if command -v update-ca-certificates >/dev/null; then
            store="/usr/local/share/ca-certificates/frape-$fingerprint.crt"
            update() { sudo update-ca-certificates; }
        elif command -v update-ca-trust >/dev/null; then
            store="/etc/pki/ca-trust/source/anchors/frape-$fingerprint.crt"
            update() { sudo update-ca-trust extract; }
        else echo 'Install your distribution CA trust tools.' >&2; exit 1; fi
        if [ -e "$store" ]; then
            cmp "$root" "$store"
            trusted=yes
            if [ "$action" = setup ]; then openssl verify "$root"; fi
        fi ;;
    *) echo 'Use certificates.ps1 on Windows.' >&2; exit 1 ;;
esac
case "$action:$trusted" in setup:yes|uninstall:no) exit 0 ;; esac
interactive
verb=TRUST
if [ "$action" = uninstall ]; then verb=REMOVE; fi
printf 'Type %s to change this exact root in %s (Linux affects all users): ' "$verb" "$store"
read -r answer
[ "$answer" = "$verb" ] || { echo 'Trust change declined.' >&2; exit 1; }
if [ "$(uname -s)" = Darwin ]; then
    if [ "$action" = uninstall ]; then
        security remove-trusted-cert "$root"
        security delete-certificate -Z "$fingerprint" "$store"
    else
        security add-trusted-cert -r trustRoot -p ssl -k "$store" "$root"
    fi
elif [ "$action" = uninstall ]; then
    sudo rm -- "$store"
    update
else
    sudo install -m 0644 "$root" "$store"
    if ! update || ! openssl verify "$root"; then
        sudo rm -- "$store"
        update
        exit 1
    fi
fi
