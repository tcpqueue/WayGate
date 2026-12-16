#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "$EUID" != 0 ];then
  exec sudo -n env WAYGATE_DEV="${WAYGATE_DEV:-0}" unshare --mount --net --pid --fork --mount-proc --propagation private bash "$0" "$@"
fi
test $$ = 1
r="$PWD/.tools/clean"
export PATH="/usr/sbin:/usr/bin:/bin:/sbin"
mount -t sysfs -o ro sysfs /sys
mount --bind /dev "$r/dev"
exec 7< "$r/usr/libexec/rpcd/waygate"
mount -t tmpfs tmpfs "$r/usr/libexec/rpcd"
cat <&7 > "$r/usr/libexec/rpcd/waygate";exec 7<&-
chmod 755 "$r/usr/libexec/rpcd/waygate"
cat > "$r/usr/libexec/rpcd/system" <<'EOT'
#!/bin/sh
case "$1" in
 list) echo '{"board":{},"info":{}}';;
 call) echo '{"hostname":"openwrt-lab","model":"x86-64","release":{"distribution":"OpenWrt","version":"25.12.6","revision":"r33311"}}';;
esac
EOT
chmod 755 "$r/usr/libexec/rpcd/system"
if [ "${4:-}" != "package" ] && [ "${WAYGATE_DEV:-0}" = 1 ];then
 mount --bind "$PWD/work/next2" "$r/usr/libexec/rpcd/waygate"
 mount --bind "$PWD/scripts/acl.json" "$r/usr/share/rpcd/acl.d/luci-app-waygate.json"
 mount --bind "$PWD/dist/waygate.js" "$r/www/luci-static/resources/view/waygate.js"
 mkdir -p "$r/www/luci-static/resources/preload"
 mount -t tmpfs tmpfs "$r/www/luci-static/resources/preload"
 cp web/interfaces.js "$r/www/luci-static/resources/preload/waygate.js"
fi
mount -t proc proc "$r/proc"
mount -t sysfs -o ro sysfs "$r/sys"
mount -t tmpfs tmpfs "$r/tmp"
mount -t tmpfs tmpfs "$r/etc/waygate"
mount -t tmpfs tmpfs "$r/etc/config"
mount -t tmpfs tmpfs "$r/etc/nftables.d"
mkdir -p "$r/tmp/run/ubus" "$r/tmp/.uci" "$r/tmp/lock" "$r/tmp/run/rpcd"
tar -xzOf .tools/owrt25.tar.gz ./etc/config/firewall > "$r/etc/config/firewall"
tar -xzOf .tools/owrt25.tar.gz ./etc/config/rpcd > "$r/etc/config/rpcd"
tar -xzOf .tools/owrt25.tar.gz ./etc/config/luci > "$r/etc/config/luci"
tar -xzOf .tools/owrt25.tar.gz ./etc/config/uhttpd > "$r/etc/config/uhttpd"
echo "config system 'system'" > "$r/etc/config/system"
echo " option hostname 'OpenWrt'" >> "$r/etc/config/system"
touch "$r/etc/config/dhcp"
cat > "$r"/etc/config/network <<'EOF'
config interface 'underlay'
 option device 'transport'
 option proto 'static'
 option ipaddr '172.18.100.1'
 option netmask '255.255.255.0'
config interface 'loopback'
 option device 'lo'
 option proto 'static'
 option ipaddr '127.0.0.1'
 option netmask '255.0.0.0'
config interface 'lan'
 option device 'lan0'
 option proto 'static'
 option ipaddr '192.168.1.1'
 option netmask '255.255.255.0'
config device 'bridge'
 option name 'wan0'
 option type 'bridge'
 list ports 'edge0'
 list ports 'edge1'
config interface 'wan'
 option device 'wan0'
 option proto 'none'
EOF
ip link set lo up
unshare --net sleep 3600 & target=$!
unshare --net sleep 3600 & branch=$!
unshare --net sleep 3600 & client=$!
sleep .15
br(){ nsenter -n -t "$branch" "$@"; }
ts(){ nsenter -n -t "$client" "$@"; }
unshare --net sleep 3600 & localnode=$!
unshare --net sleep 3600 & site=$!
unshare --net sleep 3600 & sitehost=$!
sleep .15
lc(){ nsenter -n -t "$localnode" "$@"; }
sc(){ nsenter -n -t "$site" "$@"; }
ch(){ nsenter -n -t "$sitehost" "$@"; }
echo "Creating isolated IPv6 underlay"
ip link add edge0 type veth peer name remote netns "$branch"
ip link add edge1 type veth peer name remote netns "$site"
for edge in edge0 edge1;do ip link set "$edge" up;done
ip link add transport type veth peer name access netns "$client"
unshare --net sleep 3600 & router=$!
sleep .1
mainrouter(){ nsenter -n -t "$router" "$@"; }
ip link add lan0 type veth peer name gwport netns "$router"
mainrouter ip link add pcport type veth peer name pc netns "$localnode"
mainrouter ip link add br0 type bridge
mainrouter ip link set br0 up
for p in pcport gwport;do mainrouter ip link set "$p" master br0;mainrouter ip link set "$p" up; done
mainrouter ip addr add 192.168.1.254/24 dev br0
mainrouter sysctl -qw net.ipv4.ip_forward=1 net.ipv4.conf.br0.send_redirects=0 net.ipv4.conf.all.send_redirects=0
mainrouter ip route add 10.60.0.0/16 via 192.168.1.1
mainrouter ip route add 100.64.0.0/10 via 192.168.1.1
lc ip link set lo up;lc ip link set pc up;lc ip addr add 192.168.1.9/24 dev pc;lc ip route add default via 192.168.1.254
sc ip link set lo up;sc ip link set remote up;sc ip -6 addr add 2001:db8:1::3/64 dev remote nodad
sc ip link add lanC type veth peer name pc netns "$sitehost"
sc ip link set lanC up;sc ip addr add 10.60.3.1/24 dev lanC
sc sysctl -qw net.ipv4.ip_forward=1
ch ip link set lo up;ch ip link set pc up;ch ip addr add 10.60.3.2/24 dev pc;ch ip route add default via 10.60.3.1
sed -i "/list.*network.*'lan'/a\\\tlist network 'underlay'" "$r/etc/config/firewall"
sv(){ nsenter -n -t "$target" "$@"; }
br ip link add lanB type veth peer name server netns "$target"
br ip link set lanB up; br ip addr add 10.60.2.1/24 dev lanB
br sysctl -qw net.ipv4.ip_forward=1
sv ip link set lo up; sv ip link set server up; sv ip addr add 10.60.2.2/24 dev server
sv ip route add default via 10.60.2.1
ts ip link set lo up
ts ip link set access up
ts ip addr add 172.18.100.2/24 dev access
ts ip route add default via 172.18.100.1
br ip link set lo up
br ip link set remote up
br ip -6 addr add 2001:db8:1::2/64 dev remote nodad
ip link set lan0 up
sysctl -qw net.ipv4.ip_forward=1
umask 077
ow(){ chroot "$r" "$@"; }
ow /sbin/ubusd &
sleep .15
ow /sbin/netifd >"$r/tmp/netlog" 2>&1 &
ow /sbin/rpcd &
sleep .6
ow ubus -v list waygate
ip link show wan0 || { tail "$r/tmp/netlog";exit 1; }
ip link set wan0 up
ip -6 addr add 2001:db8:1::1/64 dev wan0 nodad
ow fw4 start
source tests/tailnet.sh
ow ubus call waygate status > "$r/tmp/res"
rev=$(ow jsonfilter -i /tmp/res -e '@.data.revision')
wg genkey > "$r/tmp/k"
pk=$(wg pubkey < "$r/tmp/k")
raw_payload(){ echo "{\"payload\":\"{\\\"revision\\\":\\\"$rev\\\",\\\"config\\\":{\\\"enabled\\\":true,\\\"pool\\\":\\\"10.60.0.0/16\\\",\\\"endpoint\\\":\\\"2001:db8:1::1\\\",\\\"mtu\\\":1280,\\\"port\\\":51820,\\\"zone\\\":\\\"wan\\\",\\\"wan\\\":\\\"$1\\\",\\\"address\\\":\\\"10.10.10.1/24\\\",\\\"peers\\\":[{\\\"name\\\":\\\"Branch-B\\\",\\\"key\\\":\\\"$pk\\\",\\\"ip\\\":\\\"10.10.10.2\\\",\\\"cidr\\\":\\\"10.60.2.0/24\\\",\\\"publish\\\":true}],\\\"static\\\":[]}}\"}"; }
payload(){ raw_payload "$1"|jq -c '.payload|=(fromjson|.config.mesh=true|.config.lan="192.168.1.0/24"|tojson)'; }
if [ "${4:-}" = console ];then
 source tests/console.sh
 rev=$(ow ubus call waygate status|jq -r '.data.revision')
fi
if [ "${4:-}" = console ];then
 # Reproduce a saved legacy flag with no branches on the isolated OpenWrt router.
 empty_request=$(payload ipv6 | jq -c '.payload|=(fromjson|.config.peers=[]|tojson)')
 ow ubus call waygate apply "$empty_request" | jq -e '.data=="ok"'
 statefile="$r/etc/waygate/state.json"
 snapshot="$r/etc/waygate/last.json"
 sha256sum "$r/etc/config/network" "$r/etc/config/firewall" >"$r/tmp/empty.hash"
 for direct in true false; do
  jq -c --argjson flag "$direct" '.Config.direct=$flag' "$statefile" >"$r/tmp/withflag"
  cat "$r/tmp/withflag" >"$statefile"
  rev=$(ow ubus call waygate status | jq -er '.data|select(.running and (.config|has("direct")|not))|.revision')
  jq -c --arg rev "$rev" '.After=$rev' "$snapshot" >"$r/tmp/withrev"
  cat "$r/tmp/withrev" >"$snapshot"
  ow /usr/libexec/rpcd/waygate cleanup-direct | jq -e '.data=="已清理旧直连标记"'
  jq -es '.[1]==(.[0]|del(.Config.direct))' "$r/tmp/withflag" "$statefile"
  jq -es '(.[1]|del(.After))==(.[0]|del(.After))' "$r/tmp/withrev" "$snapshot"
  ow /usr/libexec/rpcd/waygate cleanup-direct | jq -e '.data=="没有旧直连标记"'
  ow ubus call waygate status | jq -e '.data|.restore and .running and .block==""'
  sha256sum -c "$r/tmp/empty.hash"
 done
 rev=$(ow ubus call waygate status | jq -er '.data.revision')
 echo 'Empty branch cleanup verified'
 off_request=$(payload ipv6|jq -c '.payload|= (fromjson|.config.enabled=false|.config.peers[0].publish=false|tojson)')
 ow ubus call waygate apply "$off_request"|tee "$r/tmp/disabled"|jq -e '.data=="ok"'
 ! ow uci -q get network.wgway
 if ow /usr/libexec/rpcd/waygate cleanup-direct; then echo 'cleanup accepted existing branches'; exit 1; fi
 pub_before=$(ow ubus call waygate status|jq -er '.data.public|select(length>0)')
 rev=$(ow ubus call waygate status|jq -r '.data.revision')
fi
ow ubus call waygate plan "$(payload ipv6)"
ow ubus call waygate apply "$(payload ipv6)" |tee "$r/tmp/apply"
ow ubus call waygate status > "$r/tmp/res"
ip route show
ow fw4 print | grep -E 'WayGate|ip daddr .*masquerade' || true

grep -q '"ok"' "$r/tmp/apply"
if [ "${4:-}" = console ];then test "$(wg show wgway public-key)" = "$pub_before";echo "Disabled key preserved";fi
if [ "${4:-}" = "scale" ];then source tests/scale.sh;exit 0;fi
if [ "${4:-}" = "checks" ];then source tests/changes.sh;exit 0;fi

br ip link add wg0 type wireguard
br wg set wg0 listen-port 51820 private-key "$r/tmp/k" peer "$(wg show wgway public-key)" endpoint '[2001:db8:1::1]:51820' allowed-ips 10.10.10.1/32,100.64.0.0/10,192.168.1.0/24 persistent-keepalive 25
br ip addr add 10.10.10.2/24 dev wg0
br ip link set wg0 mtu 1280
br ip link set wg0 up
br ip route add 100.64.0.0/10 dev wg0
sleep 1
wg show wgway endpoints
ip -6 route show
hs nodes list-routes -o json | jq -c 'map({id,available_routes})'
hs nodes approve-routes -i 1 -r 172.28.0.0/24,10.60.2.0/24
sleep 1
ts ip route show table 52; client status
client ping --timeout=2s --c=4 100.64.0.1 || true
ow ubus call waygate ping '{"payload":"{\"ip\":\"100.64.0.2\"}"}' | tee "$d/diagnosis"
if [ "${4:-}" = relay ];then
 grep -q 'DERP' "$d/diagnosis"
 echo 'Forced relay ping verified'
 ts chroot "$r" nft delete table inet lab_relay
fi
ow ubus call waygate netcheck '{"payload":"{}"}'|head -35
client ping --tsmp --timeout=1s --c=12 100.64.0.1
ow ubus call waygate status | jq -e '.data.ts|{devices,mtu,controller}'
ts ping -c 3 -W 1 10.60.2.2 || {
 client status --json | jq '.Peer[]|{RxBytes,TxBytes,Online,Active,CurAddr,LastHandshake}'
 ow tailscale status --json | jq '.Peer[]|{RxBytes,TxBytes,Online,Active,CurAddr,LastHandshake}'
 for n in 'client' 'ow tailscale';do $n debug metrics|grep -E 'tun_|dropped|wireguard|tstun|udp4' |grep -vE '^#| 0$'|head -30;done
 ts ip route get 10.60.2.2; ts ip -s link show tailscale0; ip -s link show tailscale0; ip -s link show wgway; br ip -s link show wg0
 ip route get 10.60.2.2; ip route get 100.64.0.2; ip rule show
 br ip route; sv ip route
 ow nft list ruleset|grep -E 'wgate|WayGate|tailscale|wgway|ct state'
 wg show wgway; br wg show wg0; br sysctl net.ipv4.ip_forward
 ping -I 10.10.10.1 -c 1 -W 1 10.60.2.2 || :
 br ping -c 1 -W 1 10.60.2.2 || :
 grep -Ei 'drop|filter|192.168.2|deny|fail|invalid' "$d/gw.log" "$d/ts.log" |tail -30
 trap - EXIT; exit 1
}
echo 'IPv6 WireGuard transit and IPv4 source preservation verified'
ts ping -M do -s 1252 -c 3 -i .2 -W 2 10.60.2.2
if ts ping -M do -s 1253 -c 1 -W 1 10.60.2.2; then echo "Unexpectedly exceeded MTU";exit 1;fi
sv ./work/echo server &
sleep .25
ts ./work/echo "${2:-3}" "${3:-50}"
rev=$(ow jsonfilter -i /tmp/res -e '@.data.revision')
ow ubus call waygate apply "$(payload any)" | tee "$r/tmp/second"
grep -q '"ok"' "$r/tmp/second"
ow ubus call waygate status > "$r/tmp/res"
rev=$(ow jsonfilter -i /tmp/res -e '@.data.revision')
ow ubus call waygate rollback "{\"payload\":\"{\\\"revision\\\":\\\"$rev\\\"}\"}" | tee "$r/tmp/rev"
grep -q '"ok"' "$r/tmp/rev"
ow fw4 print|grep 'ipv6 udp dport 51820'
echo 'Rollback verified'
source tests/mesh.sh
if [ "${4:-}" = console ];then finish_console;fi
if [ "${4:-}" = "browser" ] || [ "${4:-}" = "package" ];then live status </dev/null;fi
