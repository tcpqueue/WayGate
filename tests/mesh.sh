test $$ = 1
wg genkey >"$r/tmp/k2"
pk2=$(wg pubkey < "$r/tmp/k2")
serverkey=$(wg show wgway public-key)
sc ip link add wg0 type wireguard
sc ip addr add 10.10.10.3/24 dev wg0
sc ip link set wg0 mtu 1280
meshUpdate(){
 ow ubus call waygate status > "$r/tmp/now"
 req=$(jq -c --arg key "$pk2" --argjson direct "$1" '.data|{revision,config}|.config.mesh=true|.config.summary=true|.config.direct=$direct|.config.lan="192.168.1.0/24"|.config.peers[0].extra=["10.60.22.0/24"]|.config.peers[0].endpoint="[2001:db8:2::2]:51820"|.config.peers[1]={name:"Branch-C",key:$key,ip:"10.10.10.3",cidr:"10.60.3.0/24",publish:true,endpoint:"[2001:db8:2::3]:51820"}|{payload:tojson}' "$r/tmp/now")
 ow ubus call waygate plan "$req"|jq -c '.data.steps // .error'
 ow ubus call waygate apply "$req" |tee "$r/tmp/check"
 grep -q '"ok"' "$r/tmp/check"
}
br ip addr add 10.60.22.1/24 dev lanB
sv ip addr add 10.60.22.2/24 dev server
meshUpdate false
wg show wgway allowed-ips|grep -F '10.60.22.0/24'|grep -qF '10.60.2.0/24'
ip route get 10.60.22.2|grep -q 'dev wgway'
ow fw4 print |grep 'WayGate-'
ow tailscale debug prefs|grep -E 'NoSNAT|NoStatefulFiltering'
hs nodes approve-routes -i 1 -r 172.28.0.0/24,192.168.1.0/24,10.60.2.0/24,10.60.3.0/24,10.60.22.0/24
br wg set wg0 peer "$serverkey" remove
br wg set wg0 peer "$serverkey" endpoint '[2001:db8:1::1]:51820' persistent-keepalive 25 allowed-ips 10.10.10.1/32,100.64.0.0/10,192.168.1.0/24,10.60.3.0/24
sc wg set wg0 listen-port 51820 private-key "$r/tmp/k2" peer "$serverkey" endpoint '[2001:db8:1::1]:51820' allowed-ips 10.10.10.1/32,100.64.0.0/10,192.168.1.0/24,10.60.2.0/24,10.60.22.0/24 persistent-keepalive 25
sc ip link set wg0 up
for peer in br sc; do "$peer" ip route add 100.64.0.0/10 dev wg0;"$peer" ip route add 192.168.1.0/24 dev wg0;done
br ip route add 10.60.3.0/24 dev wg0
sc ip route add 10.60.2.0/24 dev wg0
sc ip route add 10.60.22.0/24 dev wg0
sleep 2
probe(){
 echo "$1 -> $2"
 "$1" ping -M do -s 1252 -i .2 -W 1 -c 3 "$2"|tee "$r/tmp/probe"
 grep -q '3 packets transmitted, 3 received' "$r/tmp/probe"
}
wg show wgway endpoints
for i in {1..10};do if ts ping -c1 -W1 10.60.3.2 >/dev/null && ts ping -c1 -W1 10.60.2.2 >/dev/null;then break;fi; sleep 1;done
for src in ts lc sv ch;do
 [ "$src" = ts ] || probe "$src" 100.64.0.2
 [ "$src" = lc ] || probe "$src" 192.168.1.9
 [ "$src" = sv ] || probe "$src" 10.60.2.2
 [ "$src" = ch ] || probe "$src" 10.60.3.2
done
echo "12/12 mesh paths passed"
probe ts 10.60.22.2
probe lc 10.60.22.2
probe ch 10.60.22.2
echo "Second WG LAN verified via Tailscale, local LAN and other branch"
mainrouter ip route show;lc ip route show
if ip route get 10.60.99.1;then exit 1;fi
if ip route get 100.127.255.254;then exit 1;fi
echo 'Unallocated subnet and node rejected'
br ip link add direct type veth peer name direct netns "$site"
br ip link set direct up; sc ip link set direct up
br ip -6 addr add 2001:db8:2::2/64 dev direct nodad
sc ip -6 addr add 2001:db8:2::3/64 dev direct nodad
br ping -6 -c1 -W1 2001:db8:2::3
meshUpdate true
br wg set wg0 peer "$pk2" endpoint '[2001:db8:2::3]:51820' allowed-ips 10.10.10.3/32,10.60.3.0/24 persistent-keepalive 25
sc wg set wg0 peer "$pk" endpoint '[2001:db8:2::2]:51820' allowed-ips 10.10.10.2/32,10.60.2.0/24,10.60.22.0/24 persistent-keepalive 25
for i in {1..15};do sv ping -c1 -W1 10.60.3.2 >/dev/null && break; sleep .25;done
br wg show wg0;sc wg show wg0
probe sv 10.60.3.2
probe ch 10.60.2.2
probe ch 10.60.22.2
br wg show wg0 transfer|awk -v key="$pk2" '$1==key&&$2>3000&&$3>3000{pass=1}END{exit !pass}'
echo 'Direct WireGuard mesh tunnel verified'
client set --advertise-routes=172.25.0.0/24,172.25.1.0/24
sleep 1
hs nodes approve-routes -i 2 -r 172.25.0.0/24,172.25.1.0/24
for i in {1..20};do
 ow ubus call waygate status >"$d/routestatus"
 if jq -e '.data.ts.devices[0].subnets|length==2' "$d/routestatus" >/dev/null;then break;fi
 sleep .3
done
ow tailscale status --json |jq -c '.Peer[]|{PrimaryRoutes,AllowedIPs}'
jq -e '.data.ts.devices[0].subnets|map(.cidr)|sort==["172.25.0.0/24","172.25.1.0/24"]' "$d/routestatus"
jq -e '.data.ts.accepted|length==0' "$d/routestatus"
ow tailscale set --accept-routes=true
sleep 1
ow ubus call waygate status |jq -e '.data.ts.accepted|sort==["172.25.0.0/24","172.25.1.0/24"]'
echo 'Two peer routes visible before and after local acceptance'
