#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$PWD/.tools/go/bin:$PWD/.tools/node/bin:$PATH" GOCACHE="$PWD/.cache/go-build" GOPATH="$PWD/.cache/gopath" npm_config_cache="$PWD/.cache/npm"
mkdir -p work dist/apk .tools/key
if [ ! -x .tools/sbin/apk.static ];then
 if [ ! -f .tools/apktools.apk ];then curl -fLsS --retry 3 https://dl-cdn.alpinelinux.org/alpine/v3.23/main/x86_64/apk-tools-static-3.0.12-r0.apk -o .tools/apktools.apk;fi
 echo "fcae260cc4d023fa49bb1f525e9acfd784fdce79d1f32aaf2d794835ada02932  .tools/apktools.apk"|sha256sum -c -
 tar xzf .tools/apktools.apk -C .tools sbin/apk.static
fi
node scripts/web.mjs
go test ./backend
version=0.3.0-r8
if [ ! -f .tools/key/waygate.pem ];then
 (umask 077;openssl ecparam -name prime256v1 -genkey -noout -out .tools/key/waygate.pem)
fi
openssl pkey -in .tools/key/waygate.pem -pubout -out dist/waygate.pub.pem
for cpu in ${CPUS:-amd64 arm64 arm 386};do
 case "$cpu" in
 amd64) targets='x86_64';;
 arm64) targets='aarch64_generic aarch64_cortex-a53 aarch64_cortex-a72 aarch64_cortex-a76';;
 arm) targets='arm_cortex-a7 arm_cortex-a7_neon-vfpv4 arm_cortex-a7_vfpv4 arm_cortex-a9 arm_cortex-a9_neon arm_cortex-a9_vfpv3-d16 arm_cortex-a15_neon-vfpv4 arm_cortex-a8_vfpv3 arm_cortex-a5_vfpv4 arm_arm1176jzf-s_vfp arm_arm926ej-s arm_xscale';;
 386) targets='i386_pentium4 i386_pentium-mmx';;
 *) exit 1;;
 esac
 build=$(mktemp -d "$PWD/work/build-XXXXXX")
 data=$build/data
 mkdir -p "$data"/{usr/libexec/rpcd,usr/share/rpcd/acl.d,usr/share/luci/menu.d,www/luci-static/resources/view,usr/share/waygate,lib/upgrade/keep.d}
 CGO_ENABLED=0 GOOS=linux GOARCH="$cpu" GOARM=5 GO386=softfloat go build -trimpath -buildvcs=false -ldflags="-s -w" -o "$data"/usr/libexec/rpcd/waygate ./backend
 install -m 0644 scripts/menu.json "$data"/usr/share/luci/menu.d/luci-app-waygate.json
 install -Dm0644 web/interfaces.js "$data"/www/luci-static/resources/preload/waygate.js
 install -m 0644 scripts/acl.json "$data"/usr/share/rpcd/acl.d/luci-app-waygate.json
 install -m 0644 dist/waygate.js "$data"/www/luci-static/resources/view/waygate.js
 install -m 0644 "$(go env GOROOT)/LICENSE" "$data"/usr/share/waygate/GO-LICENSE
 install -m 0644 dist/{LUCIDE,TWEETNACL}-LICENSE "$data"/usr/share/waygate/
 printf "%s\n" /etc/waygate/state.json /etc/nftables.d/90-waygate-tailscale.nft > "$data"/lib/upgrade/keep.d/waygate
 cat > "$build/post" <<'EOF'
#!/bin/sh
[ -d /proc/1 ] || exit 0
rm -f /tmp/luci-indexcache /tmp/luci-indexcache.*
if [ -S /var/run/ubus/ubus.sock ]; then
 /etc/init.d/rpcd reload || /etc/init.d/rpcd restart
fi
exit 0
EOF
 chmod 755 "$build/post"
 for a in $targets;do
  file="dist/apk/luci-app-waygate-$version-$a.apk"
  unshare -Ur .tools/sbin/apk.static mkpkg -I name:luci-app-waygate -I version:"$version" -I arch:"$a" -I "description:WireGuard and Tailscale routing console for LuCI" -I "depends:luci-base rpcd firewall4 wireguard-tools luci-proto-wireguard tailscale" --script "post-install:$build/post" --script "post-upgrade:$build/post" --script "post-deinstall:$build/post" --sign-key .tools/key/waygate.pem --files "$data" --output "$file"
  echo "$file"
 done
done
cp dist/waygate.pub.pem installer/verify.pem
CGO_ENABLED=0 go build -trimpath -buildvcs=false -ldflags="-s -w" -o dist/WayGate-Setup ./installer
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -buildvcs=false -ldflags="-s -w" -o dist/WayGate-Setup.exe ./installer
