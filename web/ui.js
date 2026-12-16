function mount(root,api,demo){
const icons=__ICONS__;
const keys=new Map(),fresh=new Set()
const nacl=(()=>{const module={exports:{}};__KEYLIB__;return module.exports})()
function generatePair(){
 const raw=crypto.getRandomValues(new Uint8Array(32))
 raw[0]&=248;raw[31]&=127;raw[31]|=64
 const key=btoa(String.fromCharCode(...nacl.scalarMult.base(raw)))
 keys.set(key,raw);fresh.add(key);return key
}
function clearKey(key){keys.get(key)?.fill(0);keys.delete(key);fresh.delete(key)}
function prune(){for(const key of keys.keys())if(!cfg.peers.some(b=>b.key===key))clearKey(key)}

const el=q=>root.querySelector(q), esc=s=>String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]))
const I=(n,w=18)=>'<svg class="ico" width="'+w+'" height="'+w+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[n]+'</svg>'
const copy=x=>JSON.parse(JSON.stringify(x)), eq=(x,y)=>JSON.stringify(x)===JSON.stringify(y)
const button=(id,label,icon='',kind='')=>`<button type="button" class="${kind}" data-do="${id}">${icon?I(icon,16):''}${label}</button>`
const small=(id,title,icon)=>`<button type="button" class="bare" data-do="${id}" title="${title}" aria-label="${title}">${I(icon,16)}</button>`
const pill=(s,color='green')=>`<span class="pill ${color}"><i></i>${s}</span>`
const mono=x=>`<span class="mono">${esc(x)}</span>`
const toggle=(id,on,lab)=>`<button type="button" role="switch" aria-checked="${on}" aria-label="${esc(lab)}" class="switch ${on?'on':''}" data-do="${id}"></button>`
const fmt=n=>{let i=0;while(n>=1024&&i<4){n/=1024;i++}return (i?n.toFixed(1):n)+' '+['B','KB','MB','GB','TB'][i]}
const clock=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false})
const logo='<svg width="35" height="35" viewBox="0 0 40 40"><path d="M2 10h8l7 15L25 8h8L20 34h-7z" fill="#36dbca"/><path d="M17 10h7l6 12 6-12h4L31 32h-4z" fill="#50a9ff"/></svg>'
const pages=[['网络总览','layout-dashboard','总览'],['WireGuard','waypoints','隧道服务'],['Tailscale','network','子网发布'],['系统路由','route','路由表'],['防火墙','shield-check','访问控制'],['变更记录','history','操作历史']]
let state,cfg,tab=0,seen=0,message='',timer,overlay='',busy=false,offset=0,filter='',modal='',expanded=false,notice=''
const dirty=()=>state&&!eq(cfg,state.config)
const age=b=>state.stats[b.key]?.age??-1
const alive=b=>state.running&&age(b)>=0&&age(b)<180
const ago=b=>{let n=age(b);return n<0?'尚未握手':n<60?n+' 秒前':n<3600?Math.floor(n/60)+' 分钟前':n<86400?Math.floor(n/3600)+' 小时前':Math.floor(n/86400)+' 天前'}
const status=b=>alive(b)?pill('活跃'):age(b)<0?pill('未握手','gray'):pill('空闲','amber')
const pub=b=>cfg.enabled&&b.publish
const subnets=b=>[b.cidr,...(b.extra||[])]
const prefixes=peers=>peers.flatMap(b=>subnets(b).map(cidr=>({...b,cidr})))
const publicRoute=b=>state.ts.routes.includes(b.cidr)
const installed=d=>state.routes.some(r=>r.startsWith(d.replace('/32','')+' dev wgway')||r.startsWith(d+' dev wgway'))
const routeStatus=d=>installed(d)?pill('已安装'):pill('未生效','gray')
const ingress={closed:'不新增规则',any:'IPv4 + IPv6',ipv4:'仅 IPv4',ipv6:'仅 IPv6'}
const field=(label,id,value,hint='',extra='')=>`<label>${label}<input name="${id}" value="${esc(value)}" autocomplete="off" spellcheck="false" ${extra}>${hint?'<small>'+hint+'</small>':''}</label>`
const select=(label,id,value,opts)=>`<label>${label}<select name="${id}">${Object.entries(opts).map(([k,t])=>'<option value="'+esc(k)+'" '+(k===value?'selected':'')+'>'+esc(t)+'</option>').join('')}</select></label>`
function info(rows){return '<div class="kv">'+rows.map(([k,v])=>'<div><span>'+k+'</span><b>'+v+'</b></div>').join('')+'</div>'}
function panel(title,body,tools='',cls=''){return '<section class="panel '+cls+'"><div class="phead"><h3>'+title+'</h3>'+tools+'</div>'+body+'</section>'}
const table=(headers,rows,empty='暂无记录')=>rows.length?'<div class="scroll"><table><thead><tr>'+headers.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>':'<div class="empty">'+I('inbox',27)+esc(empty)+'</div>'
const card=(k,v,sub,i,color)=>`<section class="panel metric"><div class="pic ${color}">${I(i,22)}</div><div><div class="key">${k}</div><strong>${v}</strong><div class="sub">${sub}</div></div></section>`
const helper=(text,type='')=>'<div class="hint '+type+'">'+I('info',17)+'<div>'+text+'</div></div>'
let tOffset=0
const mode=()=>cfg.mesh?(cfg.direct?'Full Mesh · 分支直连':'全网互通 · 中心转发'):'单向接入 · SNAT'
const devices=()=>state.ts.devices||[]
const osIcon=os=>({windows:'monitor',linux:'server',macOS:'laptop',macos:'laptop',iOS:'smartphone',ios:'smartphone',android:'smartphone'})[os]||'monitor'
function tree(b,index,ts){
 const rs=ts?(b.subnets||[]):subnets(b).map(cidr=>({cidr,primary:pub(b)&&publicRoute({cidr})}))
 if(!rs.length)return '<span class="twig no-routes"></span>'
 const multi=rs.length>1
 const lines=multi?'M0 36H8Q16 36 16 28V25Q16 17 24 17H32 M8 36Q16 36 16 44V47Q16 55 24 55H32':'M0 36H32'
 const connector='<svg class="fork" viewBox="0 0 32 72" preserveAspectRatio="none" aria-hidden="true"><path d="'+lines+'" vector-effect="non-scaling-stroke" fill="none" stroke="currentColor" stroke-width="1.45"/></svg>'
 const row=r=>'<span class="net'+(r.primary?'':' secondary')+'">'+I('network',14)+mono(r.cidr)+'</span>'
 const blocked=ts?(!b.online||!state.ts.running):(!alive(b)||!pub(b))
 const label=esc(b.name)+' · '+rs.length+' 个子网'
 return '<div class="twig'+(blocked?' inactive':'')+'">'+connector+'<button class="nets" data-do="'+(ts?'device:':'wgnets:')+index+'" aria-label="'+label+'" title="'+esc(rs.slice(0,10).map(r=>r.cidr).join(' · '))+'">'+row(rs[0])+(rs.length>2?'<span class="net more">另有 '+(rs.length-1)+' 个子网'+I('chevron-right',13)+'</span>':multi?row(rs[1]):'')+'</button></div>'
}
function tsSubnets(n){
 const routes=n.subnets||[]
 return table(['代理子网','节点角色','本机表 52'],routes.map(r=>{
  const d=r.cidr,local=(state.ts.accepted||[]).includes(d)
  const tracked=!d.includes(':')&&['10.0.0.0/8','172.16.0.0/12','192.168.0.0/16'].some(p=>inside(d,p))
  return '<tr><td>'+mono(d)+'</td><td>'+(r.primary?'主路由':'仅 AllowedIPs')+'</td><td>'+(local?pill('已接收'):tracked?pill('未检出','gray'):'—')+'</td></tr>'
 }))
}
function branchSubnets(i){
 const b=cfg.peers[i]
 dialog('info',esc(b.name)+' · 分支 LAN',info([['隧道 IP',mono(b.ip)],['握手状态',status(b)],['参与组网',pub(b)?'是':'否']])+table(['子网','本机路由','本机发布'],subnets(b).map(d=>'<tr><td>'+mono(d)+'</td><td>'+routeStatus(d)+'</td><td>'+(publicRoute({cidr:d})?pill('已发布'):pill('未发布','gray'))+'</td></tr>'))+button('peer:'+i,'编辑分支','pencil'),'')
}
function matches(input){
 const query=input.trim().toLowerCase()
 const result=devices().map((n,i)=>({n,i})).filter(({n})=>[n.name,n.ip,...(n.subnets||[]).map(s=>s.cidr)].join(' ').toLowerCase().includes(query))
 return result.map(({n,i})=>'<button type="button" class="pick-device" data-do="seek:'+i+'"><i class="dot '+(n.online?'good':'idle')+'"></i><span>'+esc(n.name)+'</span>'+mono(n.ip)+I('chevron-right',15)+'</button>').join('')||'<div class="empty">未找到设备</div>'
}
function topology(){
 const all=devices(),t=state.ts,p=cfg.peers
 if(offset>=p.length)offset=0
 if(tOffset>=all.length)tOffset=0
 const left=all.slice(tOffset,tOffset+5),right=p.slice(offset,offset+3)
 const angles=[[],[180],[210,150],[180,270,90],[216,288,72,144],[180,240,300,120,60]][left.length]
 const mAngles=left.length===4?[210,287,73,150]:angles
 const cx=466,cy=232,r=191
 const at=(x,y)=>'--x:'+(x/12)+'%;--y:'+(y/4.64)+'%;'
 const compact=a=>'--dx:'+(-.34*Math.sin(a*Math.PI/180))+';--dy:'+(.5+.34*Math.cos(a*Math.PI/180))+';'
 const xy=a=>[cx+r*Math.cos(a*Math.PI/180),cy+r*Math.sin(a*Math.PI/180)]
 function pager(i,n,k,side){
  return n>k?'<div class="pager">'+small(side+'prev','上一组','chevron-left')+(1+i/k)+' / '+Math.ceil(n/k)+small(side+'next','下一组','chevron-right')+'</div>':''
 }
 function card(id,on,icon,title,sub,color){
  return '<button class="branch" data-do="'+id+'" title="'+esc(title)+'"><span class="pic '+(on?color:'slate')+'">'+I(icon,19)+'</span><span><b>'+esc(title)+'</b>'+(id==='tab:1'&&cfg.enabled?'<span class="addr-stack">'+mono('TS '+sub)+mono('WG '+cfg.address.split('/')[0])+'</span>':mono(sub))+'</span><i class="dot '+(on?'good':'idle')+'"></i></button>'
 }
 const spoke=(a,up)=>{const [x,y]=xy(a);return '<line x1="'+cx+'" y1="'+cy+'" x2="'+x+'" y2="'+y+'" class="spoke'+(up?'':' off')+'"/>'}
 const ring='<circle cx="466" cy="232" r="191" class="orbit-ring"/><circle cx="466" cy="232" r="86" class="orbit-core"/>'+angles.map((a,i)=>spoke(a,t.running&&left[i].online)).join('')+spoke(0,t.running)
 const peers=left.map((b,i)=>{
  const [x,y]=xy(angles[i])
  return '<div class="station peer-station '+(x<cx-1?'west':'east')+'" style="'+at(x,y)+compact(mAngles[i])+'">'+card('device:'+(tOffset+i),b.online,osIcon(b.os),b.name,b.ip,'blue')+tree(b,tOffset+i,true)+'</div>'
 }).join('')
 const yBranch=i=>cy+(i-(right.length-1)/2)*112
 const line=(y,up)=>'<path class="wg-path'+(up?'':' off')+'" d="M657 232H749 C806 232 779 '+y+' 826 '+y+' H922"/>'
 const uplinks=right.length?right.map((b,i)=>line(yBranch(i),alive(b))).join(''):line(cy,false)
 const meshLines=right.map((b,i)=>pub(b)?yBranch(i):null).filter(y=>y!==null)
 const direct=cfg.mesh&&cfg.direct&&meshLines.length>1
 const meshLink=direct?'<path class="peer-path" d="M922 '+meshLines[0]+' V'+meshLines.at(-1)+'"/>':''
 const branches=right.map((b,i)=>'<div class="station east wg-station" style="'+at(922,yBranch(i))+'">'+card('peer:'+(offset+i),alive(b),'router',b.name,b.ip,'mint')+tree(b,offset+i,false)+'</div>').join('')
 const control=t.controller||''
 const name=!control?'控制平面':/^(?:[^.]+\.)*tailscale\.com$/i.test(control)?'Tailscale':'Headscale'
 const center='<button data-do="tab:2" class="controller" style="'+at(cx,cy)+'" title="'+esc(control||t.state)+'"><span class="control-icon">'+I('server',25)+'</span><strong>'+name+'</strong><small>'+esc(control||'未连接')+'</small></button>'
 const gateway='<div class="station gateway" style="'+at(cx+r,cy)+compact(0)+'"><small class="gateway-label">OpenWrt 旁路机</small>'+card('tab:1',t.running,'router',t.host||'OpenWrt',t.ip||'未连接','blue')+
  (cfg.mesh&&cfg.enabled&&cfg.lan?'<button class="local-net" data-do="tab:3" title="中心 LAN"><span class="local-label">LAN</span>'+mono(cfg.lan)+'</button>':'')+'</div>'
 const bar='<div class="graphbar'+(p.length>3?' paged':'')+'"><div class="cap"><i class="ts"></i>Tailscale 对端<em>'+t.total+'</em>'+pager(tOffset,all.length,5,'ts')+(all.length>5?small('locate','查找设备或子网','search'):'')+'</div><div class="cap flank"><i class="wg"></i>WireGuard 分支<em>'+p.length+'</em>'+pager(offset,p.length,3,'')+'</div><div class="cap lan-head">分支 LAN</div></div>'
 const svg='<svg class="diagram" viewBox="0 0 1200 464" aria-hidden="true">'+ring+uplinks+meshLink+'</svg>'
 const mini='<svg class="mini-diagram" viewBox="0 0 100 100" aria-hidden="true"><circle class="orbit-ring" cx="50" cy="50" r="34"/>'+[0,...mAngles].map(a=>'<line class="spoke" x1="50" y1="50" x2="'+(50-34*Math.sin(a*Math.PI/180))+'" y2="'+(50+34*Math.cos(a*Math.PI/180))+'"/>').join('')+'</svg>'
 const graph='<div class="topo-bg">'+bar+'<div class="graphwrap"><div class="scene">'+svg+mini+center+peers+gateway+'<div class="wg-group">'+(branches||'<div class="station wg-station empty-wg" style="'+at(922,cy)+'">'+button('peer:new','添加分支','plus','outline')+'</div>')+'</div></div></div></div>'
 const strip='<div class="strip"><span><i class="control-key"></i>控制关系</span><span><i class="lan-key"></i>子网</span><span><i class="wg-key"></i>WireGuard</span>'+(direct?'<span><i class="mesh-key"></i>分支直连规划</span>':'')+'<span>'+I('move-horizontal',15)+'MTU '+mono((t.mtu||'—')+' / '+cfg.mtu)+'</span><span>分支池 '+mono(cfg.pool)+'</span></div>'
 return panel('网络拓扑',graph+strip,button('strategy',esc(mode()),'settings-2','link'),'topology')
}
function device(i){
 const n=devices()[i]
 dialog('info','Tailscale 设备',info([['设备',esc(n.name)],['系统',esc(n.os)],['地址',mono(n.IPs?.join(' · ')||n.ip)],['DNS 名称',mono(n.DNSName||'—')],['最近在线',esc(dateLabel(n.LastSeen))],['DERP',mono(n.Relay||'—')],['出口节点',n.ExitNode?'使用中':n.ExitNodeOption?'可用':'—'],['状态',n.online?pill('在线'):pill('离线','gray')],['数据链路',esc(n.path||'—')]])+(n.subnets?.length?tsSubnets(n):''),'')
}
function strategy(){
 let lan=state.lan||[],a=state.ts.accepted||[]
 let body=select('连接模式','mode',cfg.mesh?(cfg.direct?'direct':'mesh'):'snat',{snat:'单向接入 · 默认 SNAT',mesh:'全网互通 · 中心转发',direct:'Full Mesh · 分支直连'})+'<div id="explain" aria-live="polite"></div>'+
 '<div class="row">'+select('中心 LAN','lan',cfg.lan,Object.fromEntries(lan.length?lan.map(v=>[v,v]):[['','未检测到 lan 地址']]))+field('分支地址池','pool',cfg.pool,'','required placeholder="10.60.0.0/16"')+'</div>'+select('主路由清单','summary',String(!!cfg.summary),{true:'汇总池内网段，阻断空闲目标',false:'逐条列出'})+
 (a.length?'<fieldset><legend>允许互通的远端 Tailscale 子网</legend>'+a.map(x=>'<label class="check"><input type="checkbox" name="route" value="'+esc(x)+'" '+((cfg.remote||[]).includes(x)?'checked':'')+'>'+mono(x)+'</label>').join('')+'</fieldset>':'')
 dialog('strategy','组网策略',body)
 explain()
}
function explain(){
 const id=el('select[name=mode]').value
 const [title,nodes,detail]={
  snat:['只想从外面访问家里的设备？选这个。',['手机','中心路由','家里 NAS'],'手机通过 Tailscale 访问已发布的分支内网，NAS 可以回复，但不能靠这条规则主动连接手机。NAS 看到的是中心的隧道地址。'],
  mesh:['两地设备要互相访问，中心负责转发。',['分支 A','中心路由','分支 B'],'例如两家门店互传文件，数据都经过中心。分支不用彼此直连，但中心断线时两地也会断开。旁路部署还要在主路由添加回程路由。'],
  direct:['两地经常传大文件，分支之间直接走。',['分支 A','分支 B'],'两个 WireGuard 分支直接通信，不占中心转发带宽。每个分支都要有可达的地址和端口，并更新配置。直连失败不会自动绕回中心。Tailscale 手机访问分支仍经过中心。']
 }[id]
 const flow=nodes.map((name,i)=>'<span>'+I(nodes.length===3&&i===1?'router':id==='snat'&&!i?'smartphone':'server')+name+'</span>').join(I(id==='snat'?'arrow-right':'arrow-left-right'))
 el('#explain').innerHTML='<div class="guide"><strong>'+title+'</strong><div class="path">'+flow+'</div>'+detail+'</div>'+
 (id==='snat'?'':helper('双向模式会关闭本机所有 Tailscale 发布子网的地址转换和有状态过滤。'+(state.Service?.AutoFirewall?'如已由 WayGate 接管，请先恢复 Tailscale 管理。需在 Tailscale 页撤销自动防火墙，再应用双向模式。':''),'warning'))
}
function peerTable(full){
 let list=cfg.peers.map((b,i)=>[b,i]).filter(([b])=>[b.name,b.ip,...subnets(b)].join(' ').toLowerCase().includes(filter.toLowerCase()))
 let headers=['分支名称','隧道 IP','远端子网','握手状态','最近握手','接收 / 发送','子网发布','操作']
 return panel('分支节点 <em>'+cfg.peers.length+'</em>',table(headers,list.map(([b,i])=>{
 let st=state.stats[b.key]||{rx:0,tx:0}
 return `<tr><td><button class="link node" data-do="peer:${i}">${I('router',17)}${esc(b.name)}</button></td><td>${mono(b.ip)}</td><td><button class="link subnet-link" data-do="wgnets:${i}">${mono(b.cidr)}${b.extra?.length?'<em>+'+b.extra.length+'</em>':''}</button></td><td>${status(b)}</td><td>${ago(b)}</td><td>${fmt(st.rx)} <span class="dim">/</span> ${fmt(st.tx)}</td><td>${toggle('toggle:'+i,b.publish,'发布 '+b.name)}</td><td><div class="actions">${small('peer:'+i,'编辑分支','pencil')}${small('profile:'+i,'客户端配置','file-down')}${full?small('del:'+i,'删除分支','trash-2'):''}</div></td></tr>`
 }),filter?'未找到匹配的分支':'尚未添加 WireGuard 分支'),'<div class="search">'+I('search',15)+'<input id="search" placeholder="搜索名称或网段" value="'+esc(filter)+'"></div>','peers')
}
function home(){
 const s=state,t=s.ts,peers=cfg.peers
 const count=peers.filter(alive).length,stat=peers.reduce((v,p)=>v+(s.stats[p.key]?.rx||0)+(s.stats[p.key]?.tx||0),0)
 return '<div class="metrics">'+
 card('Tailscale 设备',(t.online||0)+' <span>/ '+(t.total||0)+'</span>',t.running?'在线设备 / 可见对端':esc(t.state),'network','blue')+
 card('WireGuard 分支',count+' <span>/ '+peers.length+'</span>','近 3 分钟内握手','waypoints','mint')+
 card('本机发布子网',t.routes.filter(r=>!r.endsWith('/0')).length+' <span>条</span>',t.ready?(t.snat?'SNAT 已开启':'SNAT 已关闭'):'未读取客户端偏好','route','violet')+
 card('隧道总流量',fmt(stat).replace(' ',' <span>')+'</span>','累计接收与发送','arrow-left-right','sky')+'</div>'+
 topology()+peerTable(false)
}

function wg(){
 let s=state
 return panel('服务端配置',info([['接口状态',s.running?pill('运行中'):pill('未运行','gray')],['托管接口',mono('wgway')],['隧道地址',mono(cfg.address)],['监听端口',mono(cfg.port+' / UDP')],['WireGuard MTU',mono(cfg.mtu)],['Tailscale MTU',mono(state.ts.mtu||'—')],['公网入口',mono(cfg.endpoint||'未填写')],['服务端公钥',s.public?'<div class="pubkey">'+mono(s.public)+small('copykey','复制公钥','copy')+'</div>':'首次启用并应用后生成']]),button('server','编辑服务端','settings-2'))+peerTable(true)
}
function nodePanel(){
 const t=state.ts,svc=state.Service||{}
 const item=(action,label,icon)=>button('node:'+action,label,icon)
 const actions=[
  ...(t.running?[item('routes','发布路由','route'),item('exit','出口节点','globe'),item('policy','访问与中继','shield-check'),item('dns','DNS 策略','network')]:[]),
  item('daemon','守护进程','settings-2'),svc.FW4Managed?item('release','恢复 Tailscale 管理','shield-check'):item(svc.AutoFirewall?'unfirewall':'firewall',svc.AutoFirewall?'撤销自动防火墙':'配置防火墙','shield-check'),
  ...(svc.AutoFirewall&&!svc.FW4Managed&&t.running?[item('takeover','交给 WayGate 管理','shield-check')]:[]),
  item('account','账号与连接','user'),item('logs','运行日志','file-text')]
 return panel('节点管理',info([['防火墙管理',svc.FW4Managed?(t.NetfilterMode===0?'WayGate · fw4':'模式不一致，请恢复管理'):['手动维护','仅生成规则','Tailscale 自动'][t.NetfilterMode]||'未读取'],['虚拟设备',t.mtu?mono('tailscale0 · MTU '+t.mtu):'未检测到 tailscale0'],['Tailnet',mono(t.Tailnet||'—')],['版本',mono(t.Version?.split('-')[0]||'—')],['本机地址',mono(t.IPs?.join(' · ')||t.ip||'—')],['密钥到期',esc(dateLabel(t.KeyExpiry))],['当前出口',mono(currentExit()||'未选择')],['开机启动',svc.Boot?'已启用':'未启用']])+helper('tailscale0 由 Tailscale 自行管理，不单独创建 LuCI 逻辑接口。可在「网络 → 接口 → 设备」查看。'+(svc.FW4Managed?'当前由 fw4 负责双栈地址转换和来源校验。需切换组网策略或卸载时，请先恢复 Tailscale 管理。':svc.AutoFirewall?'已检测到自动防火墙区域。撤销会移除相关放行规则，可能中断远程访问。':''))+'<div class="node-tools">'+actions.join('')+'</div>')
}
function currentExit(){
 const t=state.ts
 return t.AutoExitNode||t.ExitNodeIP||devices().find(n=>n.ExitNode||n.ID&&n.ID===t.ExitNodeID)?.ip||t.ExitNodeID||''
}
function dateLabel(s){return !s||s.startsWith('0001')?'—':new Date(s).toLocaleString('zh-CN')}
const yesno=(label,id,on)=>select(label,id,String(!!on),{true:'启用',false:'关闭'})
const pair=(a,b)=>'<div class="row">'+a+b+'</div>'
async function nodeDialog(action){
 const t=state.ts,s=state.Service||{},id='node:'+action
 if(action==='logs'){
  const data=await api('console',{action})
  return dialog(id,'Tailscale 运行日志','<pre>'+esc(data.lines?.join('\n')||'暂无日志')+'</pre>'+button('node:logs','刷新','refresh-cw'),'')
 }
 if(dirty())throw Error('请先处理网络草稿')
 if(state.block)throw Error(state.block)
 if(action==='routes'){
  const locked=state.ManagedRoutes||[]
  const list=t.routes.filter(r=>!locked.includes(r)&&!r.endsWith('/0'))
  return dialog(id,'独立发布子网',helper('组网托管 · '+esc(locked.join('、')||'无')+'<br>托管路由会保留。修改发布后，请到控制端批准路由。')+
  '<label>手动发布的 IPv4 / IPv6 网段<textarea name="routes" rows="5" placeholder="192.168.124.0/24">'+esc(list.join('\n'))+'</textarea><small>每行一个 CIDR，清空将撤销所有手动发布。</small></label>'+
  '<div class="node-tools">'+(state.lan||[]).map((v,i)=>button('addlan:'+i,esc(v),'plus')).join('')+'</div>','应用路由')
 }
 if(action==='exit'){
  const exits={'':'不使用其他出口'}
  for(const n of devices().filter(n=>n.ExitNodeOption))exits[n.ip]=n.name+' · '+n.ip+(n.online?'':'（离线）')
  const active=currentExit()
  if(active&&!exits[active])exits[active]=active+' · 当前出口不可选，请先清除'
  return dialog(id,'出口节点',yesno('将本机发布为出口','offer',t.routes.some(r=>r.endsWith('/0')))+select('使用远端出口','exit',active,exits)+yesno('使用远端出口时访问本地 LAN','lan',t.ExitNodeAllowLANAccess)+helper('提供与使用出口互斥。修改默认路由可能影响当前管理连接。发布本机后需在控制端批准。','warning'),'应用出口设置')
 }
 if(action==='policy'){
  return dialog(id,'访问控制与对端中继',pair(yesno('Tailscale SSH','ssh',t.RunSSH),yesno('Web 客户端 · 5252','web',t.RunWebClient))+
   pair(yesno('阻止入站 · Shields Up','shields',t.ShieldsUp),select('防火墙管理方式','filter',['off','nodivert','on'][t.NetfilterMode??2],s.FW4Managed?{off:'WayGate 接管（fw4）'}:{on:'Tailscale 自动管理',nodivert:'仅生成规则，不启用',off:'关闭，自己维护'}))+
   helper(s.FW4Managed?'当前由 WayGate 接管。子网 SNAT 须开启，有状态过滤须关闭。需要修改时请先恢复 Tailscale 管理。':'自动管理会立即启用规则。仅生成规则需要自己接入。关闭后必须自行维护转发和地址转换，可能导致断网。要让 WayGate 接管，请用节点管理中的单独按钮。')+
   pair(yesno('子网 SNAT','snat',t.snat),yesno('有状态过滤','stateful',t.stateful))+
   helper('子网 SNAT 让内网设备看到路由器地址，关闭后需保证回程可达。有状态过滤会拦截从内网主动发往组网设备的新连接。')+
   field('Peer Relay · UDP 端口','relay',t.RelayServerPort??'','留空关闭。需要控制端授权和可达的 UDP 端口，不自动开放公网。','type="number" min="0" max="65535"')+
   helper('SSH、Web 客户端会开放对应的 Tailnet 服务。托管子网时由组网策略控制 SNAT 和有状态过滤。','warning'),'应用访问设置')
 }
 if(action==='dns')return dialog(id,'DNS 策略',select('解析方式','dns',s.ForwardDNS?'forward':t.dns?'magic':'off',{off:'系统 DNS',magic:'接受 Tailscale DNS',forward:'dnsmasq 按域转发'})+helper('只转发当前 Tailnet 后缀 '+esc(t.Suffix||'（未提供）')+' 到 100.100.100.100，保留其他上游 DNS。'),'应用 DNS')
 if(action==='daemon')return dialog(id,'守护进程',pair(field('UDP 监听端口','port',s.Port||41641,'','required type="number" min="1" max="65535"'),select('防火墙后端','backend',s.Backend||'nftables',{nftables:'nftables',iptables:'iptables'}))+
 field('Tailscale MTU','mtu',s.MTU||0,'0 使用默认值，可指定 1280 至 9000。当前接口 '+esc(t.mtu||'—')+'。','type="number" required min="0" max="9000"')+
 pair(yesno('开机启动','boot',s.Boot),yesno('低内存 · GOGC=10','lowMemory',s.LowMemory))+pair(yesno('记录标准输出','stdout',s.Stdout),yesno('记录标准错误','stderr',s.Stderr))+
 helper('更改运行参数会重启服务。MTU 与低内存选项会在兼容的 Tailscale 启动脚本中增删专属环境设置，升级软件包后请复查。','warning'),'保存并应用')
 if(action==='account'){
  const actions=t.running?['reauth','logout']:t.state==='Stopped'?['logout']:['login']
  return dialog(id,'账号与连接','<div class="node-tools">'+actions.concat(['start','restart','stop']).map(a=>button('node:'+a,({login:'浏览器登录',reauth:'重新认证',logout:'注销账号',start:'启动服务',restart:'重启服务',stop:'停止服务'})[a])).join('')+'</div>'+helper('切换账号或控制服务器前请先注销。注销前请先撤销托管路由和 DNS 转发。'),'')
 }
 const op={
 takeover:['交给 WayGate 管理','保留现有 LAN 放行范围，先加载 fw4 的 IPv4、IPv6 地址转换和来源校验，再关闭 Tailscale 自动写规则。仅适用于使用默认子网地址转换、未启用有状态过滤的单向模式。切换可能中断远程访问。'],
 release:['恢复 Tailscale 管理','恢复 Tailscale 自动写规则，再移除 WayGate 接管文件。保留原有 LAN 防火墙区域。'],
 login:['浏览器登录','留空使用官方控制服务器。自建控制服务器需要 HTTPS。'],
 reauth:['重新认证','向当前控制服务器请求新的授权链接。'],
 logout:['注销节点','会断开管理连接，需要重新登录。'],
 start:['启动服务','启动本机 tailscaled。'],stop:['停止服务','会中断所有 Tailscale 连接。'],restart:['重启服务','连接将暂时断开。'],
 firewall:['自动配置防火墙','绑定 tailscale0，允许 Tailnet 访问路由器及 LAN，允许 LAN 访问 Tailnet。若存在 WAN 区域也允许向 WAN 转发。启用地址伪装和 MSS 修正。请先确认访问策略。'],
 unfirewall:['撤销自动防火墙','移除 WayGate 创建的 Tailscale 区域、地址伪装和转发规则。远程访问路由器或内网可能中断，请先确认可以从本地登录。不会注销账号。']}[action]
 if(op)return dialog(id,op[0],(action==='login'?field('控制服务器','server','','','type="url" placeholder="https://controlplane.tailscale.com"'):'')+helper(op[1],'warning'),'确认'+op[0])
}
async function submitNode(action,d){
 if(dirty())throw Error('请先处理网络草稿')
 const q={action,revision:state.revision}
 for(const [k,v] of Object.entries(d))q[k]=k==='routes'?v.split(/[\s,，]+/).filter(Boolean):['port','mtu'].includes(k)?Number(v):['true','false'].includes(v)?v==='true':v
 const data=await api('console',q)
 if(action==='login'||action==='reauth'){
  const url=new URL(data)
  if(url.protocol!=='https:')throw Error('授权地址无效')
  return dialog('authorization','浏览器授权','<a rel="noopener noreferrer" target="_blank" href="'+esc(url.href)+'">打开授权页面 ↗</a>'+helper('完成登录后关闭此窗口并刷新状态。请勿分享授权链接。'),'')
 }
 close();await refresh();notify('节点设置已应用')
}
function ts(){
 const t=state.ts
 const tools=t.running?button('settings','客户端设置','settings-2'):t.state==='Stopped'?button('resume','恢复连接','network','primary'):button('join','注册节点','plus','primary')
 const devicesTable=table(['设备','地址','代理子网','操作系统','状态','数据链路','诊断'],devices().map((n,i)=>'<tr><td>'+button('device:'+i,esc(n.name),osIcon(n.os),'link node')+'</td><td>'+mono(n.ip)+'</td><td>'+(n.subnets?.length?button('device:'+i,n.subnets.length+' 个','network','link'):'—')+'</td><td>'+esc(n.os)+'</td><td>'+(n.online?pill('在线'):pill('离线','gray'))+'</td><td>'+esc(n.path)+'</td><td>'+button('ping:'+i,'Ping','activity','link')+'</td></tr>'),'无可见对端')
 return panel('本机客户端',info([['连接状态',t.running?pill('已连接'):pill(esc(t.state),'gray')],['设备名称',esc(t.host||'—')],['控制服务器',mono(t.controller||'—')],['Tailscale IP',mono(t.ip||'—')],['子网 SNAT',!t.ready?'未知':t.snat?pill('已启用'):pill('已关闭','gray')],['IPv4 转发',state.forward?pill('已启用'):pill('未启用','amber')],['接收路由',t.accept?'启用':'关闭'],['接收 DNS',t.dns?'启用':'关闭']]),tools)+nodePanel()+
 panel('对端设备 <em>'+(t.online||0)+' / '+(t.total||0)+'</em>',devicesTable+(t.total>devices().length?helper('仅列出前 256 台可见设备。'):''),button('netcheck','中继与网络检测','activity'))+
 panel('子网发布',table(['子网','来源','本机发布','参与组网'],cfg.peers.flatMap((b,i)=>subnets(b).map((d,j)=>'<tr><td>'+mono(d)+'</td><td>'+esc(b.name)+'</td><td>'+(publicRoute({cidr:d})?pill('已发布'):pill('未发布','gray'))+'</td>'+(j?'':'<td rowspan="'+subnets(b).length+'">'+toggle('toggle:'+i,b.publish,b.name)+'</td>')+'</tr>')).concat(t.routes.filter(s=>!cfg.peers.some(b=>subnets(b).includes(s))).map(s=>'<tr><td>'+mono(s)+'</td><td>'+(s===cfg.lan&&cfg.mesh?'中心 LAN':'其他')+'</td><td>'+pill('已发布')+'</td><td>—</td></tr>')),'暂未发布子网'),button('strategy','组网策略','settings-2'))+
 panel('本地邻居',table(['地址','接口','MAC','状态'],(state.neighbors||[]).map(l=>{let a=l.split(/\s+/);return '<tr><td>'+mono(a[0])+'</td><td>'+esc(a[a.indexOf('dev')+1])+'</td><td>'+mono(a.includes('lladdr')?a[a.indexOf('lladdr')+1]:'—')+'</td><td>'+esc(a.at(-1))+'</td></tr>'}),'邻居表为空'))
}
function clientForm(join){
 const t=state.ts
 const controls=field('节点名称','host',t.host||'openwrt-gw','','required maxlength="63"')+
 '<div class="row">'+select('接收子网路由','accept',String(!!t.accept),{false:'关闭',true:'启用'})+select('接收 DNS','dns',String(!!t.dns),{false:'关闭',true:'启用'})+'</div>'
 if(!join)return dialog('settings','Tailscale 设置',controls+button('pause','暂停连接','pause'),'保存设置')
 const note=demo?helper('演示模式请勿填写真实密钥。','warning'):(location.protocol==='https:'?'':helper('当前通过 HTTP 访问 LuCI，密钥将明文传输。建议使用 HTTPS 或仅在可信内网操作。','warning'))
 dialog('join','注册到 Headscale',note+field('控制服务器','server','','','type="url" required placeholder="https://hs.example.com"')+field('预授权密钥','prekey','','','type="password" required minlength="16" maxlength="512" autocomplete="new-password"')+controls+
 '<div class="row">'+select('防火墙模式','firewall','on',{on:'自动管理（推荐）',off:'自行配置规则'})+select('开机启动','enable','true',{true:'启用',false:'不修改'})+'</div>'+helper('自动管理让 Tailscale 维护自己的规则。自行配置时需要手动处理转发和地址转换。两者都不会在注册时创建 LAN 放行规则。'),'注册并连接')
}
async function diagnosis(id,i){
 const n=devices()[i],ping=id==='ping',title=ping?'Ping · '+esc(n.name):'中继与网络检测'
 dialog('waiting',title,'<div class="empty">正在测试…</div>','')
 const r=await api(id,ping?{ip:n.ip}:{})
 const body=ping?table(['探测','路径','往返延迟'],r.map((d,j)=>'<tr><td>'+(j+1)+'</td><td>'+esc(d.via)+'</td><td>'+mono(d.latency)+'</td></tr>')):
 info([['UDP',r.udp?'可用':'未检测到'],['IPv4',r.v4?'可用':'未检测到'],['IPv6',r.v6?'可用':'未检测到']])+table(['DERP 区域','编号','区域探测延迟'],r.regions.map(d=>'<tr><td>'+esc(d.name)+(String(r.preferred)===d.id?' · 首选':'')+'</td><td>'+esc(d.id)+'</td><td>'+mono((d.ms/1000).toFixed(2)+' ms')+'</td></tr>'),'未获取区域延迟')
 dialog('test',title,body,'')
}
function routes(){
 return panel('地址规划',info([['节点地址范围',mono('100.64.0.0/10')],['业务地址池',mono(cfg.pool)],['网关 LAN',mono(state.addresses?.[cfg.lan]||'—')],['已分配分支',cfg.peers.filter(p=>subnets(p).some(d=>inside(d,cfg.pool))).length+' 个']]),button('strategy','组网策略','settings-2'))+bypass()+panel('分支自动路由',table(['目标网络','出口','对应对端','运行状态'],prefixes(cfg.peers).map(b=>'<tr><td>'+mono(b.cidr)+'</td><td>'+mono('wgway')+'</td><td>'+esc(b.name)+' · '+mono(b.ip)+'</td><td>'+routeStatus(b.cidr)+'</td></tr>'),'配置分支后由 netifd 自动安装'))+
 panel('LAN 静态路由',table(['目的网段','下一跳','接口','操作'],cfg.static.map((r,i)=>'<tr><td>'+mono(r.cidr)+'</td><td>'+mono(r.gateway)+'</td><td>lan</td><td>'+small('route:'+i,'编辑','pencil')+small('delroute:'+i,'删除','trash-2')+'</td></tr>'),'暂无托管的 LAN 静态路由'),button('route:new','添加路由','plus'))+
 panel('IPv4 主路由表','<pre>'+esc(state.routes.join('\n')||'暂无路由')+'</pre>')+
 helper('分支网段通过 WireGuard 的 AllowedIPs 自动下发。LAN 静态路由只用于通过其他本地网关访问的私有网段，不会向 Tailscale 发布。')
}
function firewall(){
 const p=cfg.peers.filter(pub),on=cfg.enabled&&cfg.wan!=='closed'
 const rules=[]
 const add=(action,src,dest,result='允许')=>rules.push('<tr><td>'+action+'</td><td>'+esc(src)+'</td><td>'+esc(dest)+'</td><td>'+pill(result,result==='拒绝'?'gray':'green')+'</td></tr>')
 if(on)add('公网接入',cfg.zone+' · '+ingress[cfg.wan],'本机 UDP '+cfg.port)
 if(cfg.mesh&&cfg.enabled){
  add('双向转发','Tailscale',cfg.lan)
  for(const b of prefixes(p)){add('双向转发','Tailscale',b.cidr);add('双向转发',cfg.lan,b.cidr)}
  if(p.length>1&&!cfg.direct)add('双向转发','已发布的分支','其他已发布分支')
 }else for(const b of prefixes(p)){add('子网转发','tailscale0 · 100.64.0.0/10',b.cidr);add('源地址转换','100.64.0.0/10','wgway · '+b.cidr,'MASQUERADE')}
 if(cfg.enabled)add('默认策略','wgate 区域发起','其他转发 / 本机输入','拒绝')
 const auto=state.Service?.AutoFirewall
 const guide=panel('谁可以访问谁？',helper(auto?'检测到 WayGate 自动防火墙区域。默认允许组网设备访问路由器本机，并允许组网设备与本地 LAN 双向转发。只有需要这种互访时才启用。':'未检测到 WayGate 自动防火墙区域。若只需访问路由器本机，无需为此开放整个 LAN。')+
 helper('实际能否访问还取决于控制端权限、路由审批和设备防火墙。注册时的自动管理仅负责 Tailscale 自身规则。下方是 WireGuard 的入口和分支规则，不是整台设备的防火墙清单。'))
 return guide+panel('WireGuard 公网接入',helper(on?'允许外部设备向指定 UDP 端口发起隧道握手，连接仍需匹配密钥。':'当前策略不新增公网入口。已有规则不受此选项影响。')+info([['入口区域',mono(cfg.zone)],['UDP 放行',on?ingress[cfg.wan]:'不新增规则'],['端口',mono(cfg.port)],['隧道内协议','IPv4'],['WireGuard MTU',mono(cfg.mtu)],['IPv4 TCP MSS 参考值',mono(Math.min(state.ts.mtu||1280,cfg.mtu)-40)]]),button('server','编辑入口','settings-2'))+panel('WireGuard 分支规则 · '+(dirty()?'草稿':'已保存'),table(['用途','来源','目标','动作'],rules,'未启用服务端'),button('strategy','组网策略','settings-2'))
}
function bypass(){
 if(!cfg.mesh||!cfg.enabled)return ''
 const ip=state.addresses?.[cfg.lan]
 const list=gatewayList()
 return panel('主路由回程清单',table(['目的网段','下一跳','位置'],list.map(d=>'<tr><td>'+mono(d)+'</td><td>'+mono(ip||'未检测到')+'</td><td>中心 LAN 主路由</td></tr>')),button('csv','导出清单','download'))
}
function history(){
 return panel('配置变更',table(['时间','操作','结果'],state.events.map(e=>'<tr><td>'+new Date(e.when*1000).toLocaleString('zh-CN',{hour12:false})+'</td><td>'+esc(e.message)+'</td><td>'+(e.ok?pill('成功'):pill('失败','amber'))+'</td></tr>'),'尚无变更'),state.restore&&!dirty()?button('restore','恢复上一版','history'):'')
}
function render(){
 const t=pages[tab],s=state
 const nav=pages.map(([title,icon],i)=>(i===0?'<h5>工作台</h5>':i===1?'<h5>网络管理</h5>':i===5?'<h5>运维</h5>':'')+`<button data-do="tab:${i}" class="${tab===i?'active':''}">${I(icon,19)}${title}${tab===i?I('chevron-right',15):''}</button>`).join('')
 const toolbar=(tab<2?button('peer:new','添加分支','plus','primary'):'')
 const content=s?[home,wg,ts,routes,firewall,history][tab]():'<section class="panel empty">'+(message?esc(message):'正在读取路由器状态…')+'</section>'
 root.innerHTML=`<style>__STYLES__</style><div class="shell ${expanded?'wide':''}"><aside>
 <div class="brand">${logo}WayGate</div><nav>${nav}</nav>
 <div class="device"><div class="box">${I('server',20)}</div><div><b>${esc(s?.ts.host||'OpenWrt')}</b><small>${demo?'演示设备':'本机网关'}</small></div></div></aside>
 <main><header><div>${I('panels-top-left',18)} <span>网络控制台</span> ${I('chevron-right',14)} <b>${t[0]}</b></div><div>${demo?'<span class="sample">演示模式</span>':''}<time>${seen?'更新于 '+clock(seen):''}</time>${small('refresh','刷新状态','refresh-cw')}${small('expand',expanded?'退出全屏':'展开控制台',expanded?'minimize':'maximize')}</div></header>
 <article><div class="heading"><h2>${t[0]}</h2><div class="actions">${toolbar}</div></div>
 ${dirty()?'<div class="draft"><span>'+I('circle-dot',17)+'配置草稿 · 尚未应用</span><div class="actions">'+button('discard','放弃')+button('check','查看并应用','check','primary')+'</div></div>':''}
 ${s?.block?helper(esc(s.block),'warning'):''}
 ${s&&message?helper(esc(message),'warning'):''}
 ${s&&!s.exists&&!cfg.enabled&&tab<2?helper('首次使用，请先设置 WireGuard 隧道地址、端口和公网入口。 '+button('server','设置服务端','arrow-right','link')):''}
 ${pendingFiles()}${content}</article></main><div id="dialog">${overlay}</div><div role="status" id="toast">${esc(notice)}</div></div>`
}
function notify(text){
 notice=text;let n=el('#toast');if(n)n.textContent=text;clearTimeout(timer);timer=setTimeout(()=>{notice='';let t=el('#toast');if(t)t.textContent=''},3600)
}
function close(){overlay='';modal='';el('#dialog').innerHTML=''}
function dialog(id,title,body,ok='保存到草稿',kind='primary'){
 modal=id;overlay=`<div class="cover"><form role="dialog" aria-modal="true" aria-label="${title}"><div class="phead"><h3>${title}</h3>${small('close','关闭','x')}</div><div class="body">${body}<div id="error" role="alert"></div></div><footer>${button('close',ok?'取消':'关闭')}${ok?'<button class="'+kind+'" type="submit">'+ok+'</button>':''}</footer></form></div>`
 el('#dialog').innerHTML=overlay
 el('form input, form select, form button[type=submit]')?.focus()
}
function server(){
 let c=cfg,zones=Object.fromEntries((state.zones||[]).map(z=>[z,z]))
 if(!zones[c.zone])zones[c.zone]=c.zone
 dialog('server','WireGuard 服务端',
 '<div class="row">'+select('服务状态','enabled',String(c.enabled),{true:'启用',false:'停用'})+field('UDP 监听端口','port',c.port,'','type="number" min="1" max="65535" required')+'</div>'+
 '<div class="row">'+field('隧道地址','address',c.address,'','required')+field('隧道 MTU','mtu',c.mtu,'','type="number" required min="1200" max="1420"')+'</div>'+
 field('公网 IP 或域名','endpoint',c.endpoint,'支持 IPv4、IPv6 和域名，不含端口。','placeholder="2001:db8::1 或 vpn.example.com"')+
 '<div class="row">'+select('入口区域','zone',c.zone,zones)+select('新增 UDP 放行规则','wan',c.wan,ingress)+'</div>'+
 helper('请选择实际入站接口所属区域。隧道两端 MTU 建议保持一致。'))
}
function suggestIP(){
 const [a,n]=cfg.address.split('/'),start=a.split('.').reduce((v,x)=>v*256+Number(x),0)
 for(let i=1;i<Math.min(65535,2**(32-n)-1);i++){
  const v=Math.floor(start/2**(32-n))*2**(32-n)+i
  const ip=[24,16,8,0].map(b=>(v>>>b)&255).join('.')
  if(v!==start&&!cfg.peers.some(b=>b.ip===ip))return ip
 }
 return ''
}
function inside(v,pool){
 const network=str=>{let [a,b]=str.split('/'),ip=a.split('.').reduce((k,n)=>k*256+(+n),0),sz=2**(32-Number(b)),l=Math.floor(ip/sz)*sz;return [l,l+sz-1]}
 const [l,r]=network(v),[x,y]=network(pool)
 return x<=l&&r<=y
}
function nextSubnet(){
 let used=[...cfg.peers.flatMap(subnets),...cfg.static.map(b=>b.cidr)].concat(cfg.address,state.lan||[],state.ts.routes||[],state.ts.accepted||[])
 const base=cfg.pool.split('.').slice(0,2).join('.')
 for(let i=2;i<255;i++){
  const n=base+'.'+i+'.0/24'
  if(!used.some(x=>x&&x!=='0.0.0.0/0'&&!x.includes(':')&&(inside(x,n)||inside(n,x))))return n
 }
 return ''
}
function gatewayList(){
 const dest=[...cfg.peers.filter(pub).flatMap(subnets),...(cfg.remote||[])]
 const outside=dest.filter(d=>!inside(d,cfg.pool))
 return ['100.64.0.0/10',...(cfg.summary&&outside.length<dest.length?[cfg.pool,...outside]:dest)]
}
function peer(i){
 const b=cfg.peers[i]||{name:'',ip:suggestIP(),cidr:nextSubnet(),key:'',publish:true,endpoint:''}
 dialog('peer:'+i,i==='new'?'添加分支':'编辑分支',
 field('分支名称','name',b.name,'','required maxlength="32" placeholder="上海分部"')+
 field('隧道 IPv4','ip',b.ip,'','required placeholder="10.10.10.2"')+
 field('远端 LAN','cidr',subnets(b).join(', '),'多个网段用逗号分隔，共用本分支的发布设置。','required placeholder="10.60.2.0/24, 10.60.22.0/24"')+
 '<div class="keyfield">'+field('分支公钥','key',b.key,'','minlength="44" maxlength="44" placeholder="留空自动生成密钥对"')+button('keygen',i==='new'?'生成密钥':'更换密钥','key-round')+'</div>'+
 field('分支公网端点','peerhost',b.endpoint,'仅分支直连时必填。','placeholder="[2001:db8::2]:51820"')+
 select('子网发布','publish',String(b.publish),{true:'参与组网',false:'仅 WireGuard 路由'})+
 (i==='new'?'':helper('更换公钥后原配置将失效。','warning')))
}
function configText(b,withKey){
 const addr=cfg.endpoint.includes(':')?'['+cfg.endpoint+']':cfg.endpoint
 const others=cfg.peers.filter(n=>n.key!==b.key&&n.publish)
 const dest=[cfg.address.split('/')[0]+'/32']
 const isMesh=cfg.mesh&&b.publish
 if(isMesh)dest.push(cfg.lan,'100.64.0.0/10',...(cfg.remote||[]),...(cfg.direct?[]:others.flatMap(subnets)))
 const priv=withKey?btoa(String.fromCharCode(...keys.get(b.key))):'<分支私钥>'
 const lines=['[Interface]','PrivateKey = '+priv,'Address = '+b.ip+'/32','MTU = '+cfg.mtu]
 if(isMesh&&cfg.direct)lines.push('ListenPort = '+b.endpoint.split(':').pop())
 lines.push('','[Peer]','PublicKey = '+state.public,'Endpoint = '+addr+':'+cfg.port,'AllowedIPs = '+dest.join(', '),'PersistentKeepalive = 25','')
 if(isMesh&&cfg.direct)for(let n of others)lines.push('[Peer]','PublicKey = '+n.key,'Endpoint = '+n.endpoint,'AllowedIPs = '+n.ip+'/32, '+subnets(n).join(', '),'PersistentKeepalive = 25','')
 return lines.join('\n')
}
function download(text,name){
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type:'text/plain'}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
function getFile(i){
 const b=cfg.peers[i],ready=keys.has(b.key)
 download(configText(b,ready),'wg-'+b.ip.replaceAll('.','-')+(ready?'.conf':'.template.conf'))
 fresh.delete(b.key)
 if(!modal)render()
}
function profile(i){
 if(dirty()||!state.public||!cfg.enabled)return notify('请先应用配置')
 if(!cfg.endpoint){server();return notify('先填写中心公网入口')}
 const b=cfg.peers[i]
 if(keys.has(b.key))return getFile(i)
 dialog('profile:'+i,'导出对端配置','<pre>'+esc(configText(b,false))+'</pre>'+helper('本机仅有公钥，模板需补入原私钥。')+button('download:'+i,'下载模板','download')+button('rotate:'+i,'重新签发','key-round'),'')
}
function pendingFiles(){
 if(!cfg||dirty())return ''
 const list=cfg.peers.map((b,i)=>fresh.has(b.key)?button('profile:'+i,'下载 '+esc(b.name)+' .conf','download','primary'):'').join('')
 return list?'<div class="draft"><span>私钥仅保留在本页</span><div class="actions">'+list+'</div></div>':''
}
async function refresh(){
 const data=await api('status')
 if(!data||!data.config)throw Error('LuCI 返回了无效状态，请检查 rpcd 插件和权限。')
 if(dirty()&&state.revision!==data.revision)throw Error('外部配置已变化，请放弃草稿后刷新。')
 if(!dirty()){data.config.remote=data.config.remote||[];cfg=copy(data.config)}
 state=data;seen=Date.now();message='';render()
}
function validate(){
 const ip=x=>{let a=x.split('.');if(a.length!==4||a.some(n=>!/^\d{1,3}$/.test(n)||+n>255||String(+n)!==n))throw Error('无效的 IPv4 地址 '+x);return a.reduce((r,n)=>r*256+(+n),0)}
 const nets=[]
 const range=(v,srv=false)=>{
  const [h,p,...rest]=v.split('/'),a=ip(h),size=2**(32-p),start=Math.floor(a/size)*size,end=start+size-1
  if(rest.length||!/^\d+$/.test(p)||+p>32||+p<8||srv&&(+p<16||+p>30||a===start||a===end)||!srv&&start!==a)throw Error('检查网段地址与前缀 '+v)
  if(![[ip('10.0.0.0'),24],[ip('172.16.0.0'),20],[ip('192.168.0.0'),16]].some(([x,b])=>x<=start&&end<x+2**b))throw Error('仅支持私有 IPv4 网段')
  if(nets.some(([l,r])=>l<=end&&start<=r))throw Error('检测到重叠网段 '+v)
  nets.push([start,end]);return [start,end,a]
 }
 if(!/^10\.(0|[1-9]\d{0,2})\.0\.0\/16$/.test(cfg.pool)||+cfg.pool.split('.')[1]>255)throw Error('分支地址池需为 10.X.0.0/16')
 const [l,r,a]=range(cfg.address,true),ids=new Set([a,state.public])
 if(cfg.endpoint.includes('[')||cfg.endpoint.includes(']')||cfg.endpoint.includes('/'))throw Error('入口请填写域名、IPv4 或不带方括号的 IPv6 地址')
 if(cfg.wan==='ipv4'&&cfg.endpoint.includes(':')||cfg.wan==='ipv6'&&/^[\d.]+$/.test(cfg.endpoint))throw Error('入口地址与放行协议族不匹配')
 if(cfg.mesh){range(cfg.lan);for(const x of cfg.remote||[])range(x)}
 for(let b of cfg.peers){
  const n=ip(b.ip);if(n<=l||n>=r)throw Error(b.name+' 的隧道 IP 超出服务端范围')
  if(!/^[A-Za-z0-9+/]{43}=$/.test(b.key)||!b.name)throw Error('请检查分支名称和公钥')
  for(let k of [n,b.key,b.name.toLowerCase()]){if(ids.has(k))throw Error('分支地址、名称或公钥重复');ids.add(k)}
  for(const d of subnets(b))range(d)
 }
 for(let r of cfg.static){range(r.cidr);ip(r.gateway)}
}
async function check(){
 validate();const p=await api('plan',{config:cfg,revision:state.revision})
 dialog('apply','确认网络变更','<ol>'+p.steps.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ol>'+helper(demo?'演示环境只更新当前页面，刷新浏览器即可重置。':'将保存回滚快照并重载网络和防火墙，当前连接可能短暂中断。请确保有本地管理路径。','warning'),demo?'模拟应用':'确认应用')
}
function draft(){close();offset=0;filter='';render()}
async function click(id,i){
 if(id==='close')return close()
 if(id==='node')return nodeDialog(i)
 if(id==='addlan'){const area=el('[name=routes]');area.value=[...new Set([...area.value.split(/[\s,]+/),state.lan[i]].filter(Boolean))].join('\n');return}
 if(id==='locate')return dialog('locate','定位 Tailscale 设备','<input name="locate" type="search" placeholder="设备名称、IP 或代理子网" autocomplete="off" aria-label="查找设备或子网"><div class="choices">'+matches('')+'</div>','')
 if(id==='seek'){tOffset=Math.floor(+i/5)*5;close();render();el('.peer-station [data-do="device:'+i+'"]')?.focus({preventScroll:true});return}
 if(id==='device')return device(+i)
 if(id==='wgnets')return branchSubnets(+i)
 if(id==='csv'){let ip=state.addresses?.[cfg.lan];if(!ip)return notify('未检测到旁路机地址');return download('destination,gateway\n'+gatewayList().map(n=>n+','+ip).join('\n'),'waygate-routes.csv')}
 if(id==='ping'||id==='netcheck')return diagnosis(id,+i)
 if(['settings','join','pause','resume'].includes(id)&&dirty())return notify('请先处理网络草稿')
 if(id==='settings'||id==='join')return clientForm(id==='join')
 if(id==='pause'||id==='resume')return dialog(id,id==='pause'?'暂停 Tailscale':'恢复 Tailscale',id==='pause'?helper('通过 Tailscale 管理的会话会断开。','warning'):'连接到已注册的控制服务器。','确认')
 if(id==='strategy')return strategy()
 if(id==='tsnext'||id==='tsprev'){let n=Math.ceil(devices().length/5);tOffset=((tOffset/5+(id==='tsnext'?1:n-1))%n)*5;return render()}
 if(id==='tab'){tab=+i;filter='';offset=0;render();el('article').scrollIntoView?.({block:'nearest'});return}
 if(id==='refresh')return refresh()
 if(id==='expand'){expanded=!expanded;return render()}
 if(id==='next'||id==='prev'){let n=Math.ceil(cfg.peers.length/3);offset=((offset/3+(id==='next'?1:n-1))%n)*3;return render()}
 if(id==='server')return server()
 if(id==='peer'){if(!cfg.enabled&&i==='new'){server();return notify('请先启用 WireGuard 服务端')}return peer(i)}
 if(id==='route'){
  let r=cfg.static[i]||{cidr:'',gateway:''}
  return dialog('route:'+i,'LAN 静态路由',field('私有目的网段','cidr',r.cidr,'','required placeholder="192.168.8.0/24"')+field('LAN 下一跳','gateway',r.gateway,'只允许通过 lan 接口直连的网关。','required placeholder="192.168.1.254"'))
 }
 if(id==='del'||id==='delroute')return dialog(id+':'+i,'确认移除',helper('将从配置草稿移除 '+esc(id==='del'?cfg.peers[i].name:cfg.static[i].cidr)+'。应用后对应的托管路由也将撤销。','warning'),'移除','danger')
 if(id==='toggle'){cfg.peers[i].publish=!cfg.peers[i].publish;render();return}
 if(id==='profile')return profile(i)
 if(id==='copykey'){if(!navigator.clipboard)throw Error('请在 HTTPS 下使用复制功能，或手动选中公钥复制');await navigator.clipboard.writeText(state.public);return notify('已复制服务端公钥')}
 if(id==='download')return getFile(i)
 if(id==='keygen'){prune();el('input[name=key]').value=generatePair();return}
 if(id==='rotate')return dialog('rotate:'+i,'重新签发 '+esc(cfg.peers[i].name),helper('将生成新密钥，应用后旧配置失效。分支直连时还需更新其他分支。','warning'),'生成新密钥','danger')
 if(id==='discard'){cfg=copy(state.config);prune();draft();return refresh()}
 if(id==='check')return check()
 if(id==='restore')return dialog('rollback','恢复上一版',helper('将恢复快照中的网络、防火墙和托管发布路由，连接可能短暂中断。','warning'),'确认恢复','danger')
}
async function submit(f){
 const [id,i]=modal.split(':'),d=Object.fromEntries([...new FormData(f)].map(([k,v])=>[k,v.trim()]))
 const old=copy(cfg)
 if(id==='node')return submitNode(i,d)
 if(id==='locate'){const row=el('.choices .pick-device');if(row)return click('seek',row.dataset.do.split(':')[1]);return}
 if(['settings','join','pause','resume'].includes(id)){
  const payload={revision:state.revision,host:d.host,key:d.prekey,server:d.server,enable:d.enable==='true',accept:d.accept==='true',dns:d.dns==='true',firewall:d.firewall}
  if(id==='join')el('input[name=prekey]').value=''
  el('form button[type=submit]').textContent='处理中…'
  try{await api(id,payload)}finally{payload.key='';if(el('form button[type=submit]'))el('form button[type=submit]').textContent='确认'}
  close();await refresh();return notify('客户端操作已完成')
 }
 if(id==='apply'||id==='rollback'){
  await api(id,{revision:state.revision,config:cfg});close();cfg=copy(state.config);offset=0;filter='';await refresh();prune()
  const file=cfg.peers.map((p,i)=>fresh.has(p.key)?i:-1).filter(i=>i>=0)
  if(file.length===1&&cfg.endpoint&&cfg.enabled)getFile(file[0])
  notify(id==='apply'?'变更已应用':'已恢复上一版');return
 }
 if(id==='strategy'){cfg.mesh=d.mode!=='snat';cfg.direct=d.mode==='direct';cfg.lan=d.lan;cfg.pool=d.pool;cfg.summary=d.summary==='true';cfg.remote=cfg.mesh?new FormData(f).getAll('route'):[]}
 if(id==='server')Object.assign(cfg,d,{enabled:d.enabled==='true',port:+d.port,mtu:+d.mtu})
 if(id==='rotate')cfg.peers[i].key=generatePair()
 if(id==='peer'){
  const [cidr,...extra]=d.cidr.split(/[,，、\s]+/).filter(Boolean)
  if(!cidr)throw Error('请填写远端 LAN')
  cfg.peers[i==='new'?cfg.peers.length:i]={endpoint:d.peerhost,name:d.name,ip:d.ip,cidr,...(extra.length?{extra}:{}),key:d.key||generatePair(),publish:d.publish==='true'}
 }
 if(id==='route')cfg.static[i==='new'?cfg.static.length:i]=d
 if(id==='del')cfg.peers.splice(+i,1)
 if(id==='delroute')cfg.static.splice(+i,1)
 try{validate()}catch(e){cfg=old;throw e}
 draft()
}
async function act(fn){
 if(busy)return
 busy=true;root.host.setAttribute('aria-busy','true')
 try{await fn()}catch(e){let err=el('#error');if(err)err.textContent=e.message;else{message=e.message||String(e);render();notify(message)}}
 finally{busy=false;root.host.removeAttribute('aria-busy')}
}
root.addEventListener('change',e=>{if(e.target.name==='mode')explain()})
root.addEventListener('click',e=>{let b=e.target.closest('[data-do]');if(!b)return;e.preventDefault();act(()=>click(...b.dataset.do.split(':')))})
root.addEventListener('submit',e=>{e.preventDefault();act(()=>submit(e.target))})
root.addEventListener('keydown',e=>{if(e.key==='Escape'&&!busy){if(modal)close();else if(expanded){expanded=false;render()}}})
root.addEventListener('input',e=>{if(e.target.name==='locate'){el('.choices').innerHTML=matches(e.target.value);return}if(e.target.id==='search'){filter=e.target.value;let pos=e.target.selectionStart;el('.peers').outerHTML=peerTable(tab===1);el('#search').focus();el('#search').setSelectionRange(pos,pos)}})
if(!demo){
 const poll=setInterval(()=>{
  if(!root.host.isConnected){clearInterval(poll);for(const k of keys.keys())clearKey(k);return}
  if(state&&!busy&&!document.hidden&&!dirty()&&!modal&&!filter&&!root.activeElement&&tab===0)act(refresh)
 },30000)
}
render();act(refresh)
}
