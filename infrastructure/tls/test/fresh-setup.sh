#!/bin/sh
# Exercise the real first-run path before the rest of CI uses this stack.
set -eu
cd "$(dirname "$0")/../../.."
: "${FRAPE_TLS_DIR:?Provide a fresh isolated TLS path}"
if [ -e "$FRAPE_TLS_DIR" ] || [ -L "$FRAPE_TLS_DIR" ]; then
    echo 'Fresh setup test requires an absent TLS directory.' >&2
    exit 1
fi

./setup.sh --isolated
for dir in public server; do
    marker="$FRAPE_TLS_DIR/$dir/run-setup-first.env"
    test -f "$marker" && test ! -s "$marker" || exit 1
done
cmp "$FRAPE_TLS_DIR/root.crt" "$FRAPE_TLS_DIR/public/root.crt"
test -s "$FRAPE_TLS_DIR/server/chain.crt"
test -s "$FRAPE_TLS_DIR/server/leaf.key"
echo 'Fresh isolated setup created the validated TLS mounts and started healthy services.'
