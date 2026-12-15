# Sourced by full.sh inside fresh mount, PID and network namespaces.
test $$ = 1
d="$r/tmp/lab";mkdir -p "$d"/{client,hs} "$r/tmp/run/tailscale"
export TS_LOGS_DIR="$d/client" TS_DEBUG_FIREWALL_MODE=nftables
trap 'if [ "$?" -ne 0 ];then for l in "$d"/*.log; do echo "$l"; tail -9 "$l";done;fi' EXIT
sed -e "s|/var/lib/headscale|$d/hs|g" -e "s|/var/run/headscale|$d/hs|g" \
-e 's|127.0.0.1:8080|172.18.100.1:8080|g' -e '/^derp:/,/^    region_id:/s/enabled: false/enabled: true/' \
-e 's/198.51.100.1/172.18.100.1/' -e 's/^  urls:$/  urls: []/' -e '\|https://controlplane.tailscale.com/derpmap/default|d' -e 's/disable_check_updates: false/disable_check_updates: true/' .tools/headscale.yaml > "$d/config.yaml"
echo '{"acls":[{"action":"accept","src":["*"],"dst":["*:*"]}]}' > "$d/rules.hujson"
sed -i "s|^  path: \"\"|  path: $d/rules.hujson|" "$d/config.yaml"
openssl req -x509 -newkey rsa:2048 -nodes -subj '/CN=172.18.100.1' -addext "subjectAltName=IP:172.18.100.1" -days 1 -keyout "$d/hs/key.pem" -out "$d/hs/cert.pem" 2>/dev/null
sed -i "s|http://172.18.100.1:8080|https://172.18.100.1:8080|;s|^tls_cert_path:.*|tls_cert_path: $d/hs/cert.pem|;s|^tls_key_path:.*|tls_key_path: $d/hs/key.pem|" "$d/config.yaml"
export SSL_CERT_FILE="$d/hs/cert.pem"
hs(){ .tools/headscale -c "$d/config.yaml" "$@"; }
hs serve > "$d/hs.log" 2>&1 &
for i in {1..40};do if [ -S "$d/hs/headscale.sock" ];then break;fi;sleep .12;done
test -S "$d/hs/headscale.sock"
hs users create lab >/dev/null
auth=$(hs preauthkeys create -u 1 --reusable)
live(){
 local username="${SUDO_USER:?Run tests/full.sh as the non-root owner of this project}"
 runuser -u "$username" -- env HOME="$PWD/work/profile" FONTCONFIG_FILE="$PWD/.tools/fonts.conf" "$PWD/.tools/node/bin/node" tests/live.mjs "$1"
}
SSL_CERT_FILE=/tmp/lab/hs/cert.pem TS_LOGS_DIR=/tmp ow tailscaled --no-logs-no-support --state=mem: --statedir=/tmp/gw --tun=tailscale0 >"$d/gw.log" 2>&1 &
ts unshare --mount --propagation private bash -c 'mount -t sysfs -o ro sysfs /sys; exec .tools/ts/tailscaled --no-logs-no-support --state=mem: --statedir="$1/client" --socket="$1/ts.sock" --tun=tailscale0' lab "$d" >"$d/ts.log" 2>&1 &
client(){ ts .tools/ts/tailscale --socket="$d/ts.sock" "$@"; }
sleep .65
flags=(--login-server=https://172.18.100.1:8080 --auth-key="$auth" --timeout=16s --netfilter-mode="${1:-off}" --accept-dns=false)
rev=$(ow ubus call waygate status|jq -r .data.revision)
joinreq=$(jq -nc --arg key "$auth" --arg fw "${1:-off}" --arg rev "$rev" '{payload:({revision:$rev,key:$key,server:"https://172.18.100.1:8080",host:"gateway",firewall:$fw,accept:false,dns:false}|tojson)}')
if [ "${4:-}" = "browser" ] || [ "${4:-}" = "package" ];then
 ow /usr/sbin/uhttpd -f -h /www -s 127.0.0.1:8443 -C /tmp/lab/hs/cert.pem -K /tmp/lab/hs/key.pem -u /ubus > "$d/https.log" 2>&1 &
 sleep .4
 printf '%s' "$auth" | live join
else
 ow ubus call waygate join "$joinreq"|tee "$d/joined"
 grep -q '"ok"' "$d/joined"
fi
ow tailscale set --advertise-routes=172.28.0.0/24
if [ "${4:-}" = "relay" ];then
 ts chroot "$r" nft -f /dev/stdin <<'FW'
table inet lab_relay {
 chain wanout { type filter hook output priority 0; udp dport != 3478 drop; }
 chain wanin { type filter hook input priority 0; udp sport != 3478 drop; }
}
FW
fi
client up "${flags[@]}" --hostname=workstation --accept-routes
ow tailscale debug prefs|grep -E 'NoSNAT|AdvertiseRoutes'
ow tailscale status
ip -o link show tailscale0
ts ip -o link show tailscale0
