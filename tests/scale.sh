set -euo pipefail
test $$ = 1
n=${5:-220}
cp "$r/tmp/res" "$d/prior"
ow ubus call waygate status >"$d/res"
echo "Testing $n configured branches"
"$PWD/.tools/node/bin/node" - "$d/res" "$n" >"$d/max" <<'JS'
const fs=require("fs"),crypto=require("crypto")
const {config,revision}=JSON.parse(fs.readFileSync(process.argv[2])).data
config.mesh=true;config.summary=true;config.lan='192.168.1.0/24';config.direct=false
config.peers=Array.from({length:Number(process.argv[3])},(_,i)=>{
 const k=crypto.generateKeyPairSync("x25519").publicKey.export({type:"spki",format:"der"}).subarray(-32)
 return {name:"Site-"+(i+2),ip:"10.10.10."+(i+2),cidr:"10.60."+(i+2)+".0/24",endpoint:"",publish:true,key:k.toString("base64")}
})
process.stdout.write(JSON.stringify({payload:JSON.stringify({config,revision})}))
JS
wc -c "$d/max"
ow ubus call waygate plan "$(cat "$d/max")" >"$d/plan"
jq -e '.data.steps|length' "$d/plan" || { head -c 200 "$d/plan";exit 1; }
time ow ubus call waygate apply "$(cat "$d/max")" |tee "$d/done"
grep -q '"ok"' "$d/done"
ow ubus call waygate status >"$d/res"
wc -c "$d/res"
jq -e --argjson n "$n" '(.data.config.peers|length)==$n and .data.block=="" and .data.restore' "$d/res"
test "$(wg show wgway peers|wc -l)" = "$n"
echo "Peers: $(wg show wgway peers|wc -l), branch routes: $(ip -4 route show dev wgway|grep -c '^10.60.'), Tailscale advertised: $(ow tailscale debug prefs|jq '.AdvertiseRoutes|length')"
rev=$(jq -r .data.revision "$d/res")
time ow ubus call waygate rollback "$(jq -nc --arg r "$rev" '{payload:({revision:$r}|tojson)}')"|tee "$d/done"
grep -q '"ok"' "$d/done"
test "$(wg show wgway peers|wc -l)" = 1
echo "Scale and rollback passed"
