#!/bin/sh
. /tool/ca.sh
check() {
    for file in root.crt issuer.crt server/chain.crt server/leaf.key; do
        if [ ! -f "/out/$file" ] || [ ! -s "/out/$file" ] || [ -L "/out/$file" ]; then
            echo "TLS setup failed: expected a nonempty regular file at $file. Inspect the existing certificate directory." >&2
            exit 1
        fi
    done
    test ! -e /out/root.key
    openssl verify -CAfile /out/root.crt -untrusted /out/issuer.crt \
        -purpose sslserver -verify_hostname localhost /out/server/chain.crt
    openssl x509 -in /out/issuer.crt -noout -ext nameConstraints | grep -q 'Name Constraints: critical'
    openssl x509 -in /out/server/chain.crt -noout -checkend 1209600 ||
        { echo 'Renew the local certificate.' >&2; exit 2; }
    expected=$(openssl x509 -in /out/server/chain.crt -noout -pubkey)
    actual=$(openssl pkey -in /out/server/leaf.key -pubout)
    test "$expected" = "$actual"
    openssl x509 -in /out/root.crt -noout -fingerprint -sha256
}

# Only the public root is shared with the unprivileged API. Never mount the CA
# workspace. Required empty env files gate Compose before it submits bind paths.
publish() {
    test ! -L /out/public && test ! -L /out/server || exit 1
    if [ ! -d /out/public ]; then mkdir -m 755 /out/public; fi
    if [ -e /out/public/root.crt ] || [ -L /out/public/root.crt ]; then
        test -f /out/public/root.crt && test ! -L /out/public/root.crt &&
            cmp -s /out/root.crt /out/public/root.crt ||
            { echo 'TLS setup failed: invalid public/root.crt. Inspect the TLS directory.' >&2; exit 1; }
    else
        install -m 644 /out/root.crt /out/public/root.crt
    fi
    for dir in public server; do
        marker=/out/$dir/run-setup-first.env
        if [ ! -e "$marker" ] && [ ! -L "$marker" ]; then (set -C; : > "$marker"); fi
        test -f "$marker" && test ! -L "$marker" && test ! -s "$marker" ||
            { echo "Invalid TLS setup marker in $dir" >&2; exit 1; }
    done
}

case "$1" in
    prepare) check; publish; exit 0 ;;
    status) check; exit 0 ;;
    init|isolated)
        [ -z "$(ls -A /out)" ] || { echo 'Expected an empty certificate directory.' >&2; exit 1; }
        hierarchy
        if [ "$1" = init ]; then
            echo 'Choose a strong issuer passphrase. You will need it to renew.' >&2
            openssl pkcs8 -topk8 -in issuer.key -out issuer.enc -v2 aes-256-cbc -iter 600000
        fi
        ;;
    renew)
        cp /out/issuer.crt /out/root.crt .
        openssl x509 -in issuer.crt -checkend 7862400 -noout ||
            { echo 'Replace the expiring local CA first.' >&2; exit 1; }
        openssl pkey -in /out/issuer.enc -out issuer.key
        ;;
    *) exit 1 ;;
esac
leaf
openssl verify -CAfile root.crt -untrusted issuer.crt -purpose sslserver -verify_hostname localhost leaf.crt
if [ "$1" != renew ]; then
    mkdir /out/server
    if [ "$1" = init ]; then cp issuer.enc /out/; fi
    cp issuer.crt root.crt /out/
    chmod 644 /out/root.crt
fi
cat leaf.crt issuer.crt > /out/server/chain.new
cp leaf.key /out/server/key.new
chmod 600 /out/server/key.new
mv /out/server/key.new /out/server/leaf.key
mv /out/server/chain.new /out/server/chain.crt
check
publish
