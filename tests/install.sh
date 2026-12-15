#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "$EUID" != 0 ];then
 exec sudo -n env WAYGATE_TEST_UPGRADE="${WAYGATE_TEST_UPGRADE:-0}" unshare --mount --net --pid --fork --mount-proc --propagation private bash "$0"
fi
test $$ = 1
ip link set lo up
r="$PWD/.tools/clean"
mount --bind /dev "$r/dev"
mount -t proc proc "$r/proc"
mount -t tmpfs tmpfs "$r/tmp"
mount -t tmpfs tmpfs "$r/root"
mount -t tmpfs tmpfs "$r/etc/dropbear"
d="$r/tmp/lab"; mkdir -p "$d" "$r/tmp/lock" "$r/tmp/run"
ow(){ chroot "$r" "$@"; }
if [ "${WAYGATE_TEST_UPGRADE:-0}" != 1 ] && ow apk info -e luci-app-waygate >/dev/null; then ow apk --no-network --no-scripts del luci-app-waygate >"$d/uninstall.log" 2>&1 || { cat "$d/uninstall.log";exit 1; }; fi
ssh-keygen -q -t ed25519 -N '' -f "$d/client"
cp "$d/client.pub" "$r/etc/dropbear/authorized_keys"
chmod 700 "$r/etc/dropbear" "$r/root"
chmod 600 "$r/etc/dropbear/authorized_keys"
ow dropbearkey -t ed25519 -f /tmp/server 2>/dev/null|awk '/^ssh-ed25519 /{print "[127.0.0.1]:2228",$1,$2}' > "$d/known"
ow dropbear -F -E -s -r /tmp/server -p 127.0.0.1:2228 >"$d/dropbear.log" 2>&1 &
sleep .4
cat > "$d/ssh" <<EOF
#!/bin/sh
exec /usr/bin/ssh -F /dev/null -o UserKnownHostsFile=$d/known -o StrictHostKeyChecking=yes -i $d/client "\$@"
EOF
chmod 700 "$d/ssh"
PATH="$d:$PATH"
printf '127.0.0.1\n2228\nYES\n\n'|./dist/WayGate-Setup || { tail -12 "$d/dropbear.log"; exit 1; }
ow apk info -e luci-app-waygate;ow /usr/libexec/rpcd/waygate list
cmp "$r/www/luci-static/resources/view/waygate.js" dist/waygate.js
