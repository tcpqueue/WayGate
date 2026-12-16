# Only sourced by full.sh in its isolated OpenWrt lab after branch publication.
test $$ = 1
call_console(){
 local json
 json=$(ow ubus call waygate status|jq -c --argjson req "$1" '.data|{payload:({revision}+$req|tojson)}')
 ow ubus call waygate console "$json"
}
ok_console(){ call_console "$1"|tee "$d/result"|jq -e '.data=="ok"' || { cat "$d/result";return 1; }; }
ow ubus call waygate status |jq '.data.ts|{state,ready,NetfilterMode,IPs,Tailnet,Version,Suffix}'
ok_console '{"action":"routes","routes":["192.168.1.0/24","fd99::/64"]}'
ow tailscale debug prefs|jq -e '.AdvertiseRoutes|sort==["192.168.1.0/24","fd99::/64"]'
ok_console '{"action":"routes","routes":["172.28.0.0/24"]}'
ok_console '{"action":"exit","offer":true}'
ow tailscale debug prefs|jq -e '.AdvertiseRoutes|index("0.0.0.0/0")!=null and index("::/0")!=null'
ok_console '{"action":"exit","offer":false}'
ow tailscale debug prefs|jq -e '.AdvertiseRoutes|sort==["172.28.0.0/24"]'
prefs=$(ow ubus call waygate status|jq -c '.data.ts|{action:"policy",snat,stateful,filter:["off","nodivert","on"][.NetfilterMode]}')
ok_console "$(echo "$prefs"|jq -c '.+{relay:"40543",web:true}')"
ow tailscale debug prefs|jq -e '.RunWebClient and .RelayServerPort==40543'
ok_console "$prefs"
ow tailscale debug prefs|jq -e '(.RunWebClient|not) and (.RelayServerPort==null)'
echo "config settings 'settings'" > "$r/etc/config/tailscale"
echo "config dnsmasq" > "$r/etc/config/dhcp"
echo " list server '9.9.9.9'" >> "$r/etc/config/dhcp"
# The lab does not run procd. Only stub its reload action, not UCI or tailscaled.
printf '#!/bin/sh\nexit 0\n' > "$d/reload"
chmod +x "$d/reload"
mount --bind "$d/reload" "$r/etc/init.d/dnsmasq"
ok_console '{"action":"dns","dns":"forward"}'
ow uci get dhcp.@dnsmasq[0].server | grep '/example.com/100.100.100.100'
ok_console '{"action":"dns","dns":"off"}'
test "$(ow uci get dhcp.@dnsmasq[0].server)" = '9.9.9.9'
ok_console '{"action":"firewall"}'
ow tailscale set --stateful-filtering=false --snat-subnet-routes=true
# Failure before activation must leave Tailscale and the owned include untouched.
echo 'invalid test rule' > "$r/etc/nftables.d/91-invalid-test.nft"
call_console '{"action":"takeover"}'|jq -e '.error!=null'
test ! -f "$r/etc/nftables.d/90-waygate-tailscale.nft"
ow tailscale debug prefs | jq -e ".NetfilterMode==2"
rm "$r/etc/nftables.d/91-invalid-test.nft"
ok_console '{"action":"takeover"}'
ow nft list chain inet fw4 waygate_ts_nat
ow tailscale debug prefs | jq -e ".NetfilterMode==0"
call_console '{"action":"unfirewall"}' | jq -e ".error!=null"
ok_console '{"action":"release"}'
ow tailscale debug prefs | jq -e ".NetfilterMode==2"
ok_console '{"action":"takeover"}'
ok_console '{"action":"routes","routes":["172.28.0.0/24","192.168.1.0/24"]}'
ok_console '{"action":"exit","offer":true}'
finish_console(){
 ow tailscale debug prefs|jq -e '.NetfilterMode==0 and (.AdvertiseRoutes|index("0.0.0.0/0")!=null)'
 ow nft list chain inet fw4 waygate_ts_nat |grep 'return'
 disable=$(ow ubus call waygate status|jq -c '.data|{revision,config}|.config.enabled=false|{payload:tojson}')
 ow ubus call waygate apply "$disable"|tee "$d/dis"|jq -e '.data=="ok"'
 ow tailscale debug prefs|jq -e '.NetfilterMode==0 and (.AdvertiseRoutes|sort==["0.0.0.0/0","172.28.0.0/24","192.168.1.0/24","::/0"])'
 test "$(ow uci get firewall.wgtail_zone.masq)" = 1
ok_console '{"action":"release"}'
ow tailscale debug prefs | jq -e ".NetfilterMode==2"
test ! -f "$r/etc/nftables.d/90-waygate-tailscale.nft"
ow fw4 check
call_console '{"action":"firewall"}'|jq -e '.error!=null'
ow uci set firewall.@defaults[0].synflood_protect=1
ow uci commit firewall
ok_console '{"action":"unfirewall"}'
ow fw4 check
ow ubus call waygate apply "$(payload any)" | jq -e '.error|contains("配置已更新")'
ow ubus call waygate status > "$r/tmp/res"
echo 'Console and managed branch coexistence verified'
}
