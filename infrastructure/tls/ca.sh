#!/bin/sh
# Sourced by the local issuer and by the isolated browser proof.
set -eu
umask 077
ulimit -c 0
export TMPDIR=/work
[ "$(stat -f -c %T /work)" = tmpfs ] && [ "$(stat -c %a /work)" = 700 ] ||
    { echo 'A private tmpfs is required.' >&2; exit 1; }
if [ "$(cat /sys/fs/cgroup/memory.swap.max 2>/dev/null || true)" != 0 ] &&
   [ "$(wc -l < /proc/swaps)" -gt 1 ]; then
    echo 'Cannot establish a swap-free signing environment.' >&2
    exit 1
fi
cd /work
constraints='nameConstraints=critical,permitted;DNS:localhost,excluded;DNS:.localhost,permitted;IP:127.0.0.1/255.255.255.255,permitted;IP:0:0:0:0:0:0:0:1/ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'

hierarchy() (
    # The directory and key are never bind-mounted. No signing key goes to stdout.
    trap 'rm -f root.key' EXIT
    title="Frap-E Local $(openssl rand -hex 8)"
    openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc \
        -keyout issuer.key -out issuer.csr -subj "/CN=$title Issuer"
    printf '%s\n' 'basicConstraints=critical,CA:TRUE,pathlen:0' \
        'keyUsage=critical,keyCertSign,cRLSign' 'subjectKeyIdentifier=hash' \
        'authorityKeyIdentifier=keyid:always' > issuer.cnf
    if [ -n "$constraints" ]; then
        echo "$constraints" >> issuer.cnf
        set -- -addext "$constraints"
    fi
    openssl req -new -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc \
        -keyout root.key -out root.crt -days 730 -subj "/CN=$title Root" \
        -addext basicConstraints=critical,CA:TRUE,pathlen:1 \
        -addext keyUsage=critical,keyCertSign,cRLSign "$@"
    openssl x509 -req -in issuer.csr -CA root.crt -CAkey root.key \
        -days 729 -out issuer.crt -extfile issuer.cnf
    rm -f root.key
    # Only one private key may remain and it must not match the root.
    test ! -e root.key
    test "$(grep -l 'BEGIN .*PRIVATE KEY' ./*)" = ./issuer.key
    rootpub=$(openssl x509 -in root.crt -pubkey -noout)
    issuerpub=$(openssl pkey -in issuer.key -pubout)
    test "$rootpub" != "$issuerpub"
    echo 'Root signing key removed and remaining keys checked.'
)

leaf() {
    printf '%s\n' 'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature' \
      'extendedKeyUsage=serverAuth' "subjectAltName=DNS:localhost,IP:127.0.0.1,IP:::1${1:-}" > leaf.cnf
    openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc \
        -keyout leaf.key -out leaf.csr -subj /CN=localhost
    openssl x509 -req -in leaf.csr -CA issuer.crt -CAkey issuer.key \
        -days 90 -out leaf.crt -extfile leaf.cnf
}
