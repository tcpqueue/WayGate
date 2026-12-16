#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d "$PWD/work/apk-test-XXXXXX")
mkdir -p "$tmp/keys"
cp dist/waygate.pub.pem "$tmp/keys/release.pem"
count=0
for package in dist/apk/luci-app-waygate-0.3.0-r8-*.apk; do
 arch=${package##*r8-}
 arch=${arch%.apk}
 data="$tmp/$arch"
 mkdir -p "$data"
 unshare -Ur .tools/sbin/apk.static --keys-dir "$tmp/keys" extract --destination "$data" "$package" >/dev/null
 bin="$data/usr/libexec/rpcd/waygate"
 cmp dist/waygate.js "$data/www/luci-static/resources/view/waygate.js"
 cmp web/interfaces.js "$data/www/luci-static/resources/preload/waygate.js"
 cmp scripts/acl.json "$data/usr/share/rpcd/acl.d/luci-app-waygate.json"
 Q=()
 case "$arch" in
 x86_64) cmp "$bin" .tools/clean/usr/libexec/rpcd/waygate;;
 i386*) Q=(.tools/usr/bin/qemu-i386-static);;
 aarch64*) Q=(.tools/usr/bin/qemu-aarch64-static);;
 arm*) Q=(.tools/usr/bin/qemu-arm-static);;
 *) exit 1;;
 esac
 "${Q[@]}" "$bin" list | jq -e '.status and .console and .join and .apply and .ping and .rollback' >/dev/null
 echo "$arch passed"
 count=$((count+1))
done
test "$count" = 19
echo "$count packages verified"
