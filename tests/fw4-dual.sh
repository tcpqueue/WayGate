#!/bin/bash
# Install the exact fw4 include in a disposable router namespace.
set -euo pipefail
cd "$(dirname "$0")/.."
if (( EUID != 0 )); then
 exec sudo -n unshare --net --mount --pid --fork --mount-proc --propagation private bash tests/fw4-dual.sh
fi
test $$ = 1
unshare -n sleep 30 & left=$!
unshare -n sleep 30 & right=$!
sleep .1
L(){ nsenter -t "$left" -n "$@"; }
R(){ nsenter -t "$right" -n "$@"; }
ip link add tailscale0 type veth peer name client netns "$left"
ip link add br-lan type veth peer name lan netns "$right"
ip link set tailscale0 up; ip link set br-lan up
L ip link set client up; R ip link set lan up
sysctl -qw net.ipv4.ip_forward=1 net.ipv6.conf.all.forwarding=1
ip addr add 100.64.0.1/24 dev tailscale0
ip addr add fd00:1::1/64 dev tailscale0 nodad
L ip addr add 100.64.0.2/24 dev client
L ip addr add fd00:1::2/64 dev client nodad
ip addr add 192.168.8.1/24 dev br-lan
ip addr add fd00:2::1/64 dev br-lan nodad
R ip addr add 192.168.8.2/24 dev lan
R ip addr add fd00:2::2/64 dev lan nodad
L ip route add default via 100.64.0.1
L ip -6 route add default via fd00:1::1
R ip route add 100.64.0.0/24 via 192.168.8.1
R ip -6 route add fd00:1::/64 via fd00:2::1
R chroot .tools/clean nft -f - <<'END'
table inet check {
 chain verify {
  type filter hook input priority filter; policy accept;
  icmp type echo-request ip saddr != 192.168.8.1 drop
  icmpv6 type echo-request ip6 saddr != fd00:2::1 drop
 }
}
END
{ echo "table inet fw4 {"; sed -n '/^const fwRules = /,/^`$/p' backend/fw4.go|sed '1d;$d';echo '}'; } | chroot .tools/clean nft -f -
L ping -c 2 -W1 192.168.8.2
L ping -6 -c 2 -W1 fd00:2::2
test "$(chroot .tools/clean nft list chain inet fw4 waygate_ts_nat|grep -c 'packets [1-9]')" = 2
