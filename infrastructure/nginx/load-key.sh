#!/bin/sh
set -eu
for file in /run/frape-ca/root.crt /root/frape-server/chain.crt /root/frape-server/leaf.key; do
    if [ ! -f "$file" ] || [ ! -s "$file" ] || [ ! -r "$file" ] || [ -L "$file" ]; then
        echo "TLS startup failed: expected a readable, nonempty regular file at $file. Run setup first." >&2
        exit 1
    fi
done
# Docker Desktop bind mounts can present Windows ACL-protected files as 0777.
# Prepare a master-only copy on tmpfs. Never copy into the writable image layer.
test "$(stat -f -c %T /run/frape-key)" = tmpfs
umask 077
cp /root/frape-server/leaf.key /run/frape-key/leaf.key
chmod 600 /run/frape-key/leaf.key
