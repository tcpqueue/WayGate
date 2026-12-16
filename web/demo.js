function demo(){
 const cp=x=>JSON.parse(JSON.stringify(x))
 let peers=['上海分部','杭州分部','深圳分部'].map((name,i)=>({name,endpoint:'[2001:db8:1::'+(i+2)+']:51820',ip:'10.60.1.'+(i+2),cidr:'10.60.'+(i+2)+'.0/24',key:btoa(String.fromCharCode(i+51).repeat(32)),publish:i!==2}))
 const devices=['Workstation','MacBook Pro','Pixel 9','Lab-NAS','Office-PC'].map((name,i)=>({name,os:['windows','macOS','android','linux','windows'][i],online:i!==4,active:i<2,ip:'100.64.0.'+(i+2),path:['直连','中继','—','—','—'][i]}))
 for(const [i,name] of ['build-01','文件服务','ops-notebook','苏州办事处','engineering','分支网关-02','mobile-01','仓储中心','finance-pc','test-node','成都办事处'].entries()){
  const gateway=[3,5,7,10].includes(i)
  devices.push({name,ip:'100.64.0.'+(i+7),os:gateway?'linux':i===6?'android':'windows',online:i!==8,active:i===3,path:i===3?'直连':'—',subnets:gateway?[{cidr:'172.27.'+(i+1)+'.0/24',primary:true}]:[]})
 }
 const networks=b=>[b.cidr,...(b.extra||[])]
 peers[0].extra=['10.60.22.0/24']
 devices[0].subnets=[{cidr:'172.25.0.0/24',primary:true},{cidr:'172.25.1.0/24',primary:true}]
 devices[3].subnets=[{cidr:'10.60.8.0/24',primary:true}]
 let state={addresses:{'192.168.1.0/24':'192.168.1.1'},neighbors:['192.168.1.254 dev br-lan lladdr 02:aa:99:08:01:02 REACHABLE'],lan:['192.168.1.0/24'],exists:true,running:true,forward:true,public:btoa('g'.repeat(32)),config:{pool:'10.60.0.0/16',summary:true,mesh:true,lan:'192.168.1.0/24',remote:[],mtu:1280,enabled:true,address:'10.60.1.1/24',port:51820,endpoint:'2001:db8:1::1',zone:'wan',wan:'any',peers,static:[]},ts:{devices,total:devices.length,online:devices.filter(n=>n.online).length,mtu:1280,accept:true,accepted:['172.25.0.0/24','172.25.1.0/24','10.60.8.0/24'],controller:'headscale.example.com',ready:true,running:true,state:'Running',ip:'100.64.0.1',host:'GW-Core-01',snat:false,routes:[...peers.slice(0,2).flatMap(networks),'192.168.1.0/24']},stats:{},zones:['wan','lan','dmz'],events:[{when:Date.now()/1000-1840,message:'应用配置 · 3 个分支 · 4 条发布',ok:true}],revision:'1',restore:false}
 state.Service={Boot:true,Port:41641,Backend:'nftables',Stderr:true,Stdout:true};state.ts.Suffix='example.ts.net';state.ts.NetfilterMode=2;state.ts.devices[0].ExitNodeOption=true
 let prev=null
 peers.forEach((b,i)=>state.stats[b.key]={age:[12,45,830][i],rx:[8.27,4.2,0.72][i]*2**30,tx:[2.24,2.89,0.04][i]*2**30})
 return async(method,req)=>{
 if(method==='status'){
 let c=state.config
 state.routes=['default via 192.168.1.254 dev br-lan','192.168.1.0/24 dev br-lan scope link src 192.168.1.1',...c.static.map(r=>r.cidr+' via '+r.gateway+' dev br-lan'),...(c.enabled?c.peers.flatMap(b=>[b.ip+' dev wgway',...networks(b).map(x=>x+' dev wgway')]):[])]
 state.table52={"4":[...devices.map(n=>n.ip+" dev tailscale0"),"100.100.100.100 dev tailscale0"],"6":["fd7a:115c:a1e0::/48 dev tailscale0 metric 1024 pref medium"]}
 if(c.enabled)state.routes.push("unreachable 100.64.0.0/10 proto static metric 42760")
 return cp(state)
 }
 if(method==='console'){
 if(req.action==='logs')return {lines:['演示环境 · 未连接实际守护进程']}
 if(req.action==='routes')state.ts.routes=req.routes
 if(req.action==='dns')state.Service.ForwardDNS=req.dns==='forward'
 if(['login','reauth'].includes(req.action))throw Error('演示环境不提供账号登录')
 return 'ok'
 }
 if(method==='ping')return [{via:'DERP 中继',latency:'48ms'},{via:'直连',latency:'12ms'},{via:'直连',latency:'11ms'}]
 if(method==='netcheck')return {udp:true,v4:true,v6:true,preferred:999,regions:[{id:'999',name:'Shanghai',ms:9400},{id:'12',name:'Singapore',ms:55400}]}
 if(method==='settings'){state.ts.host=req.host;state.ts.dns=req.dns;state.ts.accept=req.accept;return 'ok'}
 if(method==='pause'||method==='resume'){state.ts.running=method==='resume';state.ts.state=state.ts.running?'Running':'Stopped';return 'ok'}
 let c=req.config,routes=c.enabled?c.peers.filter(b=>b.publish).flatMap(networks):[]
 if(c.enabled&&c.mesh)routes.push(c.lan)
 if(method==='plan'){
 const steps=[c.enabled?'启用 wgway · '+c.address+' · UDP '+c.port:'停用 wgway 并撤销托管发布']
 if(c.enabled&&c.wan!=='closed')steps.push('允许 '+c.zone+' 区域 · UDP '+c.port+' · '+c.wan)
 if(c.mesh&&c.enabled)steps.push('发布中心 LAN '+c.lan+'，关闭子网 SNAT 与有状态过滤')
 if(c.enabled)c.peers.forEach(b=>steps.push(b.name+' · '+networks(b).join('、')+' → '+b.ip+(b.publish?' · 中心转发':'')))
 c.static.forEach(r=>steps.push('LAN 静态路由 '+r.cidr+' → '+r.gateway))
 state.ts.routes.filter(x=>!routes.includes(x)).forEach(x=>steps.push('撤销发布 '+x))
 return {steps}
 }
 const before=cp(state)
 if(method==='apply'){state.config=cp(c);state.running=c.enabled;state.ts.routes=routes;state.ts.snat=!c.mesh}
 if(method==='rollback'){state=prev;state.events=before.events}
 prev=before;state.restore=true;state.events.unshift({when:Date.now()/1000,ok:true,message:method==='apply'?'模拟应用配置':'恢复上一版'})
 return 'ok'
 }
}
mount(document.querySelector('way-gate').attachShadow({mode:'open'}),demo(),true)
