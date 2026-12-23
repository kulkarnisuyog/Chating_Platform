#!/bin/sh
set -eu
# Docker Desktop bind mounts can present Windows ACL-protected files as 0777.
# Prepare a master-only copy on tmpfs. Never copy into the writable image layer.
if [ -d /root/frape-server ]; then
    test "$(stat -f -c %T /run/frape-key)" = tmpfs
    umask 077
    cp /root/frape-server/leaf.key /run/frape-key/leaf.key
    chmod 600 /run/frape-key/leaf.key
fi
