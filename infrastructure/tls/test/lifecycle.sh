#!/bin/sh
# Both output and scratch storage must be private, disposable and memory-backed.
set -eu
test "$(stat -f -c %T /out)" = tmpfs
pass=$(openssl rand -hex 32)
printf '%s\n%s\n' "$pass" "$pass" | sh /tool/issue.sh init
grep -q 'BEGIN ENCRYPTED PRIVATE KEY' /out/issuer.enc
before=$(sha256sum /out/server/leaf.key)
root=$(sha256sum /out/root.crt)
# Simulate the on-disk layout from before the mount guard. Only test tmpfs is used.
rm /out/public/root.crt /out/public/run-setup-first.env /out/server/run-setup-first.env
rmdir /out/public
sh /tool/issue.sh prepare
test "$before" = "$(sha256sum /out/server/leaf.key)"
test "$root" = "$(sha256sum /out/root.crt)"
test -f /out/public/run-setup-first.env && test -f /out/server/run-setup-first.env
cmp /out/root.crt /out/public/root.crt
echo 'Existing TLS layout upgraded without replacing the root or leaf key.'
printf '%s\n' "$pass" | sh /tool/issue.sh renew
test "$before" != "$(sha256sum /out/server/leaf.key)"
test "$root" = "$(sha256sum /out/root.crt)"
test "$(stat -c %a /out/server/leaf.key)" = 600
test ! -e /out/root.key && test ! -e /work/root.key
test "$(find /out -type f | sort)" = "$(printf '%s\n' /out/issuer.crt /out/issuer.enc /out/public/root.crt /out/public/run-setup-first.env /out/root.crt /out/server/chain.crt /out/server/leaf.key /out/server/run-setup-first.env)"
cmp /out/root.crt /out/public/root.crt
# Match every remaining unencrypted private key against the public root.
rootpub=$(openssl x509 -in /out/root.crt -pubkey -noout)
for f in $(find /work /out -type f); do
    if grep -q 'BEGIN .*PRIVATE KEY' "$f"; then
        pub=$(printf '%s\n' "$pass" | openssl pkey -in "$f" -passin stdin -pubout)
        test "$pub" != "$rootpub"
    fi
done
echo 'Issuer encryption, leaf rotation and root key removal passed.'
