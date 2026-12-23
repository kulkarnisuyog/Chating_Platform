#!/bin/sh
. /tool/ca.sh
check() {
    for file in root.crt issuer.crt server/chain.crt server/leaf.key; do
        test -f "/out/$file" && test ! -L "/out/$file" || exit 1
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

case "$1" in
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
