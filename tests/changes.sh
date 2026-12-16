# Additional integration checks, sourced only from inside the lab.
test $$ = 1
rev=$(jq -r '.data.revision' "$r/tmp/res")
make_change(){
 ow ubus call waygate status | jq -c ".data|{revision,config}|$1|{payload:tojson}"
}
request=$(make_change '.config.static=[{cidr:"192.168.77.0/24",gateway:"192.168.1.254"}]')
ow ubus call waygate apply "$request"|jq -e '.data=="ok"'
ip route get 192.168.77.1|grep 'via 192.168.1.254'
ow ubus call waygate apply "$request" |jq -e '.error|contains("配置已更新")'
echo 'Static route and stale revision verified'
ow uci set network.lan.waygate_test=1
ow uci changes network
ow ubus call waygate status |jq -e '.data.block|select(contains("未提交"))'
ow uci revert network
echo 'Uncommitted UCI conflict verified'
request=$(make_change '.config.port=51821')
cp "$r/sbin/fw4" "$d/fw4-real"
cat >"$d/fw4-test" <<'EOF'
#!/bin/sh
if [ "$1" = check ] && [ ! -f /tmp/lab/hit ];then
 touch /tmp/lab/hit
 exit 1
fi
exec /tmp/lab/fw4-real "$@"
EOF
chmod 755 "$d/fw4-test"
mount --bind "$d/fw4-test" "$r/sbin/fw4"
ow ubus call waygate apply "$request"|tee "$d/fault"|jq -e '.error|contains("已恢复配置")'||{ cat "$d/fault";exit 1; }
test -f "$d/hit"
test ! -e "$r/etc/waygate/pending.json"
test "$(wg show wgway listen-port)" = 51820
test "$(ow uci get network.wgway.listen_port)" = 51820
echo 'One failed fw4 check, automatic recovery verified'
request=$(make_change '.config.enabled=false|.config.static=[]')
ow ubus call waygate apply "$request"|jq -e '.data=="ok"'
! ip link show wgway
if ip route show|grep '192.168.77.0';then exit 1;fi
ow tailscale debug prefs |jq -e '.AdvertiseRoutes==["172.28.0.0/24"]'
echo 'Disable, unpublish and external route preservation verified'
# No managed routes remain. Test the browser authorization flow without
# printing the temporary URL or accepting a new account.
auth_action(){
 local body
 body=$(ow ubus call waygate status|jq -c --arg action "$1" '.data|{payload:({revision,action:$action,server:"https://172.18.100.1:8080"}|tojson)}')
 ow ubus call waygate console "$body" | jq -e 'if .error then error(.error) else (.data=="ok" or (.data|startswith("https://172.18.100.1:8080/"))) end'
}
auth_action logout
auth_action login
echo 'Logout and Headscale browser authorization URL verified'
