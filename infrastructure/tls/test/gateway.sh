#!/bin/sh
# No host mounts for generated data. Keep tmpfs volumes mounted until teardown.
. /tool/ca.sh
hierarchy
leaf
openssl verify -CAfile root.crt -untrusted issuer.crt -verify_hostname localhost leaf.crt
cat leaf.crt issuer.crt > /server/chain.crt
cp leaf.key /server/leaf.key
install -m 644 root.crt /public/root.crt
rm -f issuer.key leaf.key
touch /work/ready
exec sleep infinity
