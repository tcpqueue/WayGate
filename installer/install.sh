set -eu
umask 077
dir=$(mktemp -d /tmp/waygate-install.XXXXXX)
finish() {
 rm -f "$dir/waygate.pem" "$dir/waygate.apk"
 rmdir "$dir"
}
trap finish EXIT
tar -xf - -C "$dir"
apk --keys-dir "$dir" verify "$dir/waygate.apk"
for dep in luci-base rpcd firewall4 wireguard-tools luci-proto-wireguard tailscale; do
 if ! apk info -e "$dep" >/dev/null; then
  apk update
  apk add luci-base rpcd firewall4 wireguard-tools luci-proto-wireguard tailscale
  break
 fi
done
apk --keys-dir "$dir" --no-network add "$dir/waygate.apk"
apk info -e luci-app-waygate
test -x /usr/libexec/rpcd/waygate
