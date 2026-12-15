#!/bin/bash
# For a disposable Linux/WSL x86_64 lab. Never run on an operational router.
set -euo pipefail
cd "$(dirname "$0")/.."
test "$EUID" != 0
export PATH="$PWD/.tools/go/bin:$PWD/.tools/node/bin:$PATH" GOCACHE="$PWD/.cache/go-build" GOPATH="$PWD/.cache/gopath"
mkdir -p .tools/{ts,feed} work/profile .cache/fonts
test -x dist/WayGate-Setup
test ! -e .tools/clean || { echo "Refusing to replace existing rootfs";exit 1; }
fetch(){
 if [ ! -f "$1" ];then curl --retry 3 -fLsS "$2" -o "$1.partial";mv "$1.partial" "$1";fi
 echo "$3  $1"|sha256sum -c -
}
fetch .tools/owrt25.tar.gz https://downloads.openwrt.org/releases/25.12.6/targets/x86/64/openwrt-25.12.6-x86-64-rootfs.tar.gz 55e52bb34de582a1ebe56bd50f94ff54ac7c77f5bca9cae807656d1930456da4
fetch .tools/headscale https://github.com/juanfont/headscale/releases/download/v0.29.8/headscale_0.29.8_linux_amd64 4f55dc066924bdc234a4b300c7330df4fbd89d42ba180176b6335d4a3c19759b
fetch .tools/headscale.yaml https://raw.githubusercontent.com/juanfont/headscale/v0.29.8/config-example.yaml 4b58f20fe9b14324bb79b6cbdb23022d3b7ff6ffbbb2280c23104c2752b1f85b
fetch .tools/tailscale_1.106.6_amd64.tgz https://pkgs.tailscale.com/stable/tailscale_1.106.6_amd64.tgz c5913f5e0ffe507759df6bdc318c6668b808dd798dd48ccdb085403c3b702eb7
chmod 755 .tools/headscale
tar xzf .tools/tailscale_1.106.6_amd64.tgz -C .tools/ts --strip-components=1
while read -r url;do
 f=${url##*/}
 if [ ! -f ".tools/feed/$f" ];then curl -fLsS --retry 3 "$url" -o ".tools/feed/$f";fi
done <tests/feed.urls
(cd .tools/feed;sha256sum -c ../../tests/feed.sha256)
mkdir .tools/clean
tar xzf .tools/owrt25.tar.gz --no-same-owner -C .tools/clean
r="$PWD/.tools/clean"
mkdir -p "$r"/{etc/waygate,tmp/feed,tmp/lock,tmp/run,etc/dropbear}
while read -r hash name;do cp ".tools/feed/$name" "$r/tmp/feed/$name";done <tests/feed.sha256
while read -r name url;do
 if [ ! -f ".tools/feed/$name.adb" ];then curl -fLsS --retry 3 "$url" -o ".tools/feed/$name.adb";fi
 cp ".tools/feed/$name.adb" "$r/tmp/feed/"
done <tests/index.urls
touch "$r/tmp/empty"
sudo -n chown root:root "$r" "$r/etc"
sudo -n unshare --net --mount --pid --fork --mount-proc --propagation private chroot "$r" /bin/sh -ec 'apk verify /tmp/feed/*.adb && apk --repositories-file /tmp/empty --no-network --no-scripts -X /tmp/feed/base.adb -X /tmp/feed/kmods.adb -X /tmp/feed/packages.adb add wireguard-tools tailscale'
test -x .tools/node/bin/node || { mkdir -p .tools/node/bin;ln -s "$(command -v node)" .tools/node/bin/node; }
echo "<fontconfig><dir>$PWD/.tools/fonts</dir><dir>/usr/share/fonts</dir><cachedir>$PWD/.cache/fonts</cachedir></fontconfig>" >.tools/fonts.conf
CGO_ENABLED=0 go build -o work/echo tests/echo.go
CGO_ENABLED=0 go build -o work/next2 ./backend
bash tests/install.sh
