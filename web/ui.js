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
const mode=()=>'中心转发'
const devices=()=>state.ts.devices||[]
const osIcon=os=>({windows:'monitor',linux:'server',macOS:'laptop',macos:'laptop',iOS:'smartphone',ios:'smartphone',android:'smartphone'})[os]||'monitor'
function tree(b,index,ts){
 const rs=ts?(b.subnets||[]):subnets(b).map(cidr=>({cidr,primary:pub(b)&&publicRoute({cidr})}))
 if(!rs.length)return ''
 const multi=rs.length>1
 const row=r=>'<span class="net'+(r.primary?'':' secondary')+'">'+I('network',14)+mono(r.cidr)+'</span>'
 const blocked=ts?(!b.online||!state.ts.running):(!alive(b)||!pub(b))
 const label=esc(b.name)+' · '+rs.length+' 个子网'
 return '<div class="twig'+(blocked?' inactive':'')+'"><button class="nets" data-do="'+(ts?'device:':'wgnets:')+index+'" aria-label="'+label+'" title="'+esc(rs.slice(0,10).map(r=>r.cidr).join(' · '))+'">'+row(rs[0])+(rs.length>2?'<span class="net more">另有 '+(rs.length-1)+' 个子网'+I('chevron-right',13)+'</span>':multi?row(rs[1]):'')+'</button></div>'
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
const tsPageSize=()=>cfg.peers.length?8:12
const wgPageSize=4
function topology(){
 const all=devices(),t=state.ts,p=cfg.peers,limit=tsPageSize()
 tOffset=tOffset<all.length?Math.floor(tOffset/limit)*limit:0
 if(offset>=p.length)offset=0
 function pager(i,n,k,side){
  return n>k?'<div class="pager">'+small(side+'prev','上一组','chevron-left')+(1+i/k)+' / '+Math.ceil(n/k)+small(side+'next','下一组','chevron-right')+'</div>':''
 }
 function station(b,i,ts){
  const up=ts?t.running&&b.online:alive(b)
  const path=ts?(up?(b.path&&b.path!=='—'?b.path:'在线'):'离线'):ago(b)
  const card='<button class="branch" data-do="'+(ts?'device:':'peer:')+i+'" title="'+esc(b.name+' · '+path)+'"><span class="pic '+(up?(ts?'blue':'mint'):'slate')+'">'+I(ts?osIcon(b.os):'router',17)+'</span><span class="identity"><b>'+esc(b.name)+'</b>'+mono(b.ip)+'</span><span class="device-state"><i class="dot '+(up?'good':'idle')+'"></i>'+esc(path)+'</span></button>'
  return '<div class="station '+(ts?'peer':'wg')+'-station">'+card+tree(b,i,ts)+'</div>'
 }
 const control=t.controller||''
 const name=!control?'控制平面':/^(?:[^.]+\.)*tailscale\.com$/i.test(control)?'Tailscale':'Headscale'
 const center='<button data-do="tab:2" class="controller" title="'+esc(control||t.state)+'"><span class="pic blue">'+I('server',19)+'</span><span class="identity"><strong>'+name+'</strong><small>'+esc(control||'未连接')+'</small></span></button>'
 const lan=cfg.lan||state.lan?.[0]
 const addr=(id,key,value)=>'<button data-do="'+id+'" class="gw-address '+(key==='LAN'?'local-net':'')+'"><span class="local-label">'+key+'</span>'+mono(value)+'</button>'
 const gateway='<div class="gateway"><button class="host-name" title="WireGuard 设置" data-do="tab:1"><span class="pic mint">'+I('router',19)+'</span><b>'+esc(t.host||'OpenWrt')+'</b></button><div class="addr-stack">'+addr('tab:2','TS',t.ip||'未连接')+(cfg.enabled?addr('tab:1','WG',cfg.address.split('/')[0]):'')+(lan?addr('tab:3','LAN',lan):'')+'</div></div>'
 const hub='<div class="map-head">'+center+'<span class="control-line" title="控制关系"></span>'+gateway+'</div>'
 const left=all.slice(tOffset,tOffset+limit).map((b,i)=>station(b,i+tOffset,true)).join('')
 const right=p.slice(offset,offset+wgPageSize).map((b,i)=>station(b,i+offset,false)).join('')
 const peers='<div class="ts-group"><div class="cap"><i class="ts"></i>Tailscale 对端<em>'+(t.total||0)+'</em>'+(all.length?small('locate','查找设备或子网','search'):'')+pager(tOffset,all.length,limit,'ts')+'</div><div class="stations">'+(left||'<div class="no-nodes">'+(t.running?'暂无可见对端':button('tab:2','连接 Tailscale','network','link'))+'</div>')+'</div></div>'
 const branches=p.length?'<div class="wg-group"><div class="cap"><i class="wg"></i>WireGuard 分支<em>'+p.length+'</em>'+pager(offset,p.length,wgPageSize,'')+'</div><div class="stations">'+right+'</div></div>':''
 const strip='<div class="strip"><span><i class="dot good"></i>在线 / 活跃</span><span><i class="dot idle"></i>离线 / 空闲</span><span>TS MTU '+mono(t.mtu||'—')+'</span>'+(cfg.enabled?'<span>WG MTU '+mono(cfg.mtu)+'</span>':'')+'</div>'
 return panel('网络拓扑','<div class="scene'+(!p.length?' ts-only':'')+'">'+hub+'<div class="map-groups">'+peers+branches+'</div></div>'+strip,button('strategy',esc(mode()),'settings-2','link'),'topology')
}
function device(i){
 const n=devices()[i]
 dialog('info','Tailscale 设备',info([['设备',esc(n.name)],['系统',esc(n.os)],['地址',mono(n.IPs?.join(' · ')||n.ip)],['DNS 名称',mono(n.DNSName||'—')],['最近在线',esc(dateLabel(n.LastSeen))],['DERP',mono(n.Relay||'—')],['出口节点',n.ExitNode?'使用中':n.ExitNodeOption?'可用':'—'],['状态',n.online?pill('在线'):pill('离线','gray')],['数据链路',esc(n.path||'—')]])+(n.subnets?.length?tsSubnets(n):''),'')
}
function strategy(){
 let lan=state.lan||[],a=state.ts.accepted||[]
 const old=state.config
 const migrate=(old.direct||old.enabled&&!old.mesh)&&old.peers.some(p=>cfg.peers.some(n=>n.key===p.key))
 let body='<div id="explain" class="guide"><strong>中心转发 · 两地内网互访</strong><div class="path"><span>'+I('server')+'分支 A</span>'+I('arrow-left-right')+'<span>'+I('router')+'中心路由</span>'+I('arrow-left-right')+'<span>'+I('server')+'分支 B</span></div>例如家里电脑和办公室 NAS 可以互访。分支主动连接中心，无需公网入口。中心需要可达的 UDP 端口，断线时分支间通信也会中断。</div>'+
 helper('旁路部署需在主路由配置回程路由。'+(cfg.peers.length?'分支变更后要更新配置。':'')+(state.Service?.FW4Managed?'WayGate 继续管理 fw4。组网流量保留源地址，双栈出口继续转换地址。':'请确认中心 LAN 和子网发布授权。'),'warning')+
 '<div class="row">'+select('中心 LAN','lan',cfg.lan,Object.fromEntries(lan.length?lan.map(v=>[v,v]):[['','未检测到 lan 地址']]))+field('分支地址池','pool',cfg.pool,'','required placeholder="10.60.0.0/16"')+'</div>'+select('主路由清单','summary',String(!!cfg.summary),{true:'汇总池内网段，阻断空闲目标',false:'逐条列出'})+
 (a.length?'<fieldset><legend>允许互通的远端 Tailscale 子网</legend>'+a.map(x=>'<label class="check"><input type="checkbox" name="route" value="'+esc(x)+'" '+((cfg.remote||[]).includes(x)?'checked':'')+'>'+mono(x)+'</label>').join('')+'</fieldset>':'')
 dialog('strategy','中心转发设置',(migrate?helper('当前使用旧模式，切换到中心转发后请更新保留的旧分支配置。','warning'):'')+body)
}
function peerTable(full){
 let list=cfg.peers.map((b,i)=>[b,i]).filter(([b])=>[b.name,b.ip,...subnets(b)].join(' ').toLowerCase().includes(filter.toLowerCase()))
 let headers=['分支名称','隧道 IP','远端子网','握手状态','最近握手','接收 / 发送','子网发布','操作']
 return panel('分支节点 <em>'+cfg.peers.length+'</em>',dataTable(headers,list.map(([b,i])=>{
 let st=state.stats[b.key]||{rx:0,tx:0}
 return [button('peer:'+i,esc(b.name),'router','link node'),mono(b.ip),button('wgnets:'+i,mono(b.cidr)+(b.extra?.length?'<em>+'+b.extra.length+'</em>':''),'','link subnet-link'),status(b),ago(b),fmt(st.rx)+' <span class="dim">/</span> '+fmt(st.tx),toggle('toggle:'+i,b.publish,'发布 '+b.name),'<div class="actions">'+small('peer:'+i,'编辑分支','pencil')+small('profile:'+i,'客户端配置','file-down')+(full?small('del:'+i,'删除分支','trash-2'):'')+'</div>']
 }),filter?'未找到匹配的分支':'尚未添加 WireGuard 分支'),'<div class="search">'+I('search',15)+'<input id="search" aria-label="搜索分支" placeholder="搜索名称或网段" value="'+esc(filter)+'"></div>','peers wide-grid')
}
function home(){
 const s=state,t=s.ts,peers=cfg.peers
 const count=peers.filter(alive).length,stat=peers.reduce((v,p)=>v+(s.stats[p.key]?.rx||0)+(s.stats[p.key]?.tx||0),0)
 const v4=s.table52?.['4']?.length,v6=s.table52?.['6']?.length
 const traffic=peers.length?card('分支总流量',fmt(stat).replace(' ',' <span>')+'</span>','累计接收与发送','arrow-left-right','sky'):
  card('Tailscale 路由',v4==null||v6==null?'—':(v4+v6)+' <span>条</span>','IPv4 '+(v4??'—')+' · IPv6 '+(v6??'—'),'arrow-left-right','sky')
 return '<div class="metrics">'+
 card('Tailscale 设备',(t.online||0)+' <span>/ '+(t.total||0)+'</span>',t.running?'在线设备 / 可见对端':esc(t.state),'network','blue')+
 card('WireGuard 分支',peers.length?count+' <span>/ '+peers.length+'</span>':'0 <span>个</span>',peers.length?'近 3 分钟内握手':s.running?'等待接入分支':'服务端未运行','waypoints','mint')+
 card('本机发布子网',t.routes.filter(r=>!r.endsWith('/0')).length+' <span>条</span>',state.Service?.FW4Managed&&state.config.enabled?'中心转发 · 保留源地址':t.ready?(t.snat?'SNAT 已开启':'SNAT 已关闭'):'未读取客户端偏好','route','violet')+
 traffic+'</div>'+
 topology()+(peers.length?peerTable(false):'')
}

function wg(){
 const s=state
 const live=s.running?pill('运行中'):pill('未运行','gray')
 const summary=info([['接口状态',live],['隧道地址',mono(cfg.address)],['监听端口',mono(cfg.port+' / UDP')],['公网入口',mono(cfg.endpoint||'未填写')]])
 const keys=info([['托管接口',s.running?mono('wgway'):'未运行'],['WireGuard MTU',mono(cfg.mtu)],['Tailscale MTU',mono(s.ts.mtu||'—')],['服务端公钥',s.public?'<div class="pubkey">'+mono(s.public)+small('copykey','复制公钥','copy')+'</div>':'首次应用后生成']])
 const server=panel('中心服务器',summary+fold('公钥与接口详情',keys),button('server','编辑服务端','settings-2'))
 const empty=panel('接入第一个分支',note('先确认中心的公网入口和 UDP 端口。添加分支并应用后，下载配置文件，导入分支设备。分支无需公网地址。','waypoints'),button('strategy','组网策略','settings-2','link'))
 return server+(cfg.peers.length?peerTable(true):empty)
}
let tsView='client',deviceQuery=''
const nodeAction=(action,label,icon,kind='')=>button('node:'+action,label,icon,kind)
const note=(body,icon='info')=>'<div class="route-note">'+I(icon,16)+'<span>'+body+'</span></div>'
const fold=(title,body)=>'<details class="more"><summary>'+I('chevron-right',16)+title+'</summary>'+body+'</details>'
function switchBar(tabs,active,extra=''){
 return '<div class="route-toolbar"><div class="route-switch" role="group" aria-label="'+pages[tab][0]+'视图">'+tabs.map(([key,title])=>'<button type="button" data-do="section:'+key+'" aria-pressed="'+(active===key)+'">'+title+'</button>').join('')+'</div>'+extra+'</div>'
}
function manager(){
 const t=state.ts,svc=state.Service||{}
 return svc.FW4Managed?(t.NetfilterMode===0?'WayGate · fw4':'管理模式不一致'):['手动维护','仅生成规则','Tailscale 自动'][t.NetfilterMode]||'未读取'
}
function nodePanel(){
 const t=state.ts,svc=state.Service||{}
 const details=info([['虚拟设备',t.mtu?mono('tailscale0 · MTU '+t.mtu):'未检测到 tailscale0'],['版本',mono(t.Version?.split('-')[0]||'—')],['Tailnet',mono(t.Tailnet||'—')],['密钥到期',esc(dateLabel(t.KeyExpiry))],['开机启动',svc.Boot?'已启用':'未启用'],['IPv4 转发',state.forward?'启用':'关闭'],['子网转发',svc.FW4Managed&&state.config.enabled?'保留源地址，出口转换':!t.ready?'未读取':t.snat?'SNAT 已开启':'SNAT 已关闭']])
 const tools=t.running?button('settings','客户端设置','settings-2'):t.state==='Stopped'?button('resume','恢复连接','network','primary'):button('join','注册节点','plus','primary')
 const summary=info([['连接状态',t.running?pill('已连接'):pill(esc(t.state||'未连接'),'gray')],['设备名称',esc(t.host||'—')],['控制服务器',mono(t.controller||'—')],['本机地址',mono(t.IPs?.join(' · ')||t.ip||'—')],['当前出口',mono(currentExit()||'未选择')],['防火墙管理',manager()],['接收路由',t.accept?'启用':'关闭'],['接收 DNS',t.dns?'启用':'关闭']])
 const group=(label,items)=>'<div class="tool-group"><b>'+label+'</b><div>'+items.join('')+'</div></div>'
 const network=t.running?group('网络',[nodeAction('routes','发布路由','route'),nodeAction('exit','出口节点','globe'),nodeAction('policy','访问与中继','shield-check'),nodeAction('dns','DNS 策略','network')]):''
 const maintenance=group('管理',[nodeAction('account','账号与连接','user'),nodeAction('daemon','守护进程','settings-2'),nodeAction('logs','运行日志','file-text'),button('tab:4','防火墙','shield-check')])
 return panel('本机连接',summary+fold('设备详情与转发状态',details+note('tailscaled 管理虚拟设备和地址，可在「网络 → 接口」查看。')),tools)+panel('常用操作',network+maintenance)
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
   helper(s.FW4Managed?'WayGate 接管期间请保持这两个偏好不变。中心转发保留组网源地址，出口流量继续做地址转换。':'自动管理会立即启用规则。仅生成规则需要自己接入。关闭后必须自行维护转发和地址转换，可能导致断网。要让 WayGate 接管，请用节点管理中的单独按钮。')+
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
 takeover:['交给 WayGate 管理','保留现有 LAN 放行范围，先加载 fw4 的 IPv4、IPv6 地址转换和来源校验，再关闭 Tailscale 自动写规则。请在启用 WireGuard 前完成接管。切换可能中断远程访问。'],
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
 if(action==='routes')tsView='subnets'
 close();await refresh();notify('节点设置已应用')
}
function deviceRows(){
 const key=deviceQuery.trim().toLowerCase()
 const rows=devices().flatMap((n,i)=>{
  if(key&&![n.name,n.ip,n.os,...(n.IPs||[]),...(n.subnets||[]).map(s=>s.cidr)].join(' ').toLowerCase().includes(key))return []
  return [[button('device:'+i,esc(n.name),osIcon(n.os),'link node'),mono(n.ip),n.subnets?.length?button('device:'+i,n.subnets.length+' 个','network','link'):'—',esc(n.os),n.online?pill('在线'):pill('离线','gray'),esc(n.path),button('ping:'+i,'Ping','activity','link')]]
 })
 return dataTable(['设备','地址','代理子网','系统','状态','链路','诊断'],rows,key?'未找到匹配设备':'当前没有可见对端')
}
function tsDevices(){
 const t=state.ts
 const search='<div class="search">'+I('search',15)+'<input id="device-filter" type="search" aria-label="搜索设备" placeholder="名称、地址或网段" value="'+esc(deviceQuery)+'"></div>'
 const neighbors=(state.neighbors||[]).map(l=>{const a=l.trim().split(/\s+/);return [mono(a[0]),esc(a.includes('dev')?a[a.indexOf('dev')+1]:'—'),mono(a.includes('lladdr')?a[a.indexOf('lladdr')+1]:'—'),esc(a.at(-1))]})
 return panel('对端设备 <em>'+(t.online||0)+' / '+(t.total||0)+' 在线</em>','<div class="device-results">'+deviceRows()+'</div>'+(t.total>devices().length?note('仅列出前 256 台可见设备。'):'')+fold('本机邻居表 · '+neighbors.length+' 条',dataTable(['地址','接口','MAC','状态'],neighbors,'邻居表为空')),search,'route-panel wide-grid')
}
function tsRoutes(){
 const t=state.ts
 const rows=cfg.peers.map((b,i)=>[esc(b.name),subnets(b).map(mono).join('<br>'),subnets(b).map(d=>publicRoute({cidr:d})?pill('已发布'):pill('未发布','gray')).join('<br>'),toggle('toggle:'+i,b.publish,'参与组网 '+b.name)])
 const others=t.routes.filter(s=>!s.endsWith('/0')&&!cfg.peers.some(b=>subnets(b).includes(s))).map(s=>[mono(s),s===cfg.lan&&cfg.mesh?'中心 LAN':'其他网段',pill('已发布')])
 const controls=t.running?nodeAction('routes','发布路由','route'):''
 const exits=t.routes.filter(s=>s.endsWith('/0'))
 const exit=exits.length?note('本机还发布了默认路由 '+exits.map(mono).join('、')+'，请在「出口节点」中管理。','globe'):''
 const own=panel('本机发布',dataTable(['子网','来源','本机状态'],others,'暂无独立发布的子网')+exit+note('发布后仍需控制端批准。组网托管的网段由中心转发设置管理。'),controls,'route-panel')
 return own+(rows.length?panel('WireGuard 分支',dataTable(['分支','子网','本机状态','参与组网'],rows),button('strategy','组网策略','settings-2'),'route-panel'):'')
}
function ts(){
 const views={client:nodePanel,devices:tsDevices,subnets:tsRoutes}
 const tools=tsView==='devices'?button('netcheck','网络检测','activity','link'):tsView==='subnets'&&state.ts.running?nodeAction('exit','出口节点','globe','link'):''
 return switchBar([['client','本机设置'],['devices','对端设备'],['subnets','子网发布']],tsView,tools)+views[tsView]()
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
let routeView='live'
const nativeRouteLink=(path,label)=>demo?'':'<a class="route-link" target="_blank" rel="noopener" href="'+esc(L.url('admin/'+path))+'">'+esc(label)+I('external-link',14)+'</a>'
function dataTable(head,rows,empty){
 return '<div class="data-grid">'+table(head,rows.map(row=>'<tr>'+row.map((value,i)=>'<td data-label="'+esc(head[i])+'">'+value+'</td>').join('')+'</tr>'),empty)+'</div>'
}
function routeRow(line,af){
 const words=line.trim().split(/\s+/)
 const value=k=>{const i=words.indexOf(k);return i<0?'':words[i+1]||''}
 const kinds={unreachable:'不可达',blackhole:'丢弃',prohibit:'禁止访问',throw:'继续查表',local:'本地地址',broadcast:'广播',multicast:'组播',unicast:'单播',anycast:'任播',nat:'地址转换'}
 const type=Object.prototype.hasOwnProperty.call(kinds,words[0])?words[0]:''
 const target=words[type?1:0]||'',dev=value('dev'),via=value('via')
 const guard=type==='unreachable'&&value('metric')==='42760'&&state.config.enabled&&state.config.mesh&&
  (target==='100.64.0.0/10'||state.config.summary&&target===state.config.pool)
 const def=target==='default'||target==='0.0.0.0/0'||target==='::/0'
 const drop=['unreachable','blackhole','prohibit','throw'].includes(type)
 const many=words.includes('nexthop')
 const host=!target.includes('/')||target.endsWith(af==='6'?'/128':'/32')
 const peer=af&&host&&devices().find(d=>[d.ip,...(d.IPs||[])].includes(target.split('/')[0]))
 let label='',tone='gray'
 if(guard)label='防环路保护'
 else if(type&&type!=='unicast')label=kinds[type]
 else if(def){label='默认出口';tone='blue'}
 else if(af){
  if(peer)label=peer.name||'节点地址'
  else if(target==='100.100.100.100')label='Tailscale 服务'
  else label=host?'主机路由':'网段路由'
 }else if(dev==='wgway'){
  const branch=state.config.peers.find(b=>subnets(b).includes(target)||b.ip===target.replace(/\/32$/,''))
  label=branch?'分支 · '+branch.name:'WireGuard'
 }else if((state.lan||[]).includes(target)&&!via){label='本地局域网';tone='green'}
 else if(value('proto')==='static')label='静态路由'
 else if(value('scope')==='link')label='直连网段'
 else label='普通路由'
 const dest=def?(af==='6'?'::/0':'0.0.0.0/0'):target
 const hop=many?'多路径':drop?(type==='throw'?'继续查表':'不转发'):via?mono(via):dev==='wgway'||dev==='tailscale0'?'经隧道':dev?'直连':'—'
 const tag='<span class="route-tag '+tone+'">'+esc(label)+'</span>'
 return {cells:[mono(dest),tag,hop,mono(many?'多个接口':dev||'—')],guard}
}
function routeRaw(key){
 const lines=key==='main'?state.routes:state.table52?.[key]
 const title=key==='main'?'IPv4 主路由表':'Tailscale 表 52 · IPv'+key
 dialog('raw',title+' · 原始数据','<pre>'+esc(lines?.join('\n')||'暂无路由')+'</pre>','')
}
function liveRoutes(){
 const head=['目的网络','用途','下一跳','出口接口']
 const rows=state.routes.map(line=>routeRow(line))
 const guard=rows.some(r=>r.guard)?'<div class="route-note">'+I('shield-check',16)+'<span>防环路保护只拦截没有匹配到具体线路的目标，避免流量绕回默认网关。</span></div>':''
 const raw=k=>button('raw:'+k,'原始数据','file-text','link')
 const main=panel('IPv4 主路由表 <em>'+rows.length+'</em>',dataTable(head,rows.map(r=>r.cells),'暂无 IPv4 主路由')+guard,rows.length?raw('main'):'','route-panel')
 const families=['4','6'].map(af=>{
  const lines=state.table52?.[af]
  const label='<b>IPv'+af+'</b><span>'+(lines?lines.length+' 条':'未读取')+'</span>'
  if(!lines?.length)return '<div class="route-family empty-family">'+label+'</div>'
  return '<details class="route-family"><summary>'+I('chevron-right',16)+label+'</summary>'+
   dataTable(['目的地址','设备或用途','下一跳','出口接口'],lines.map(line=>routeRow(line,af).cells))+
   '<div class="route-source">'+raw(af)+'</div></details>'
 }).join('')
 return main+panel('Tailscale 动态路由 <em>表 52</em>',families,'','route-panel')
}
function configuredRoutes(){
 const list=cfg.static.map((r,i)=>[mono(r.cidr),mono(r.gateway),mono('lan'),small('route:'+i,'编辑','pencil')+small('delroute:'+i,'删除','trash-2')])
 const lan=panel('LAN 静态路由 <em>'+list.length+'</em>',dataTable(['目的网段','下一跳','接口','操作'],list,'需要通过局域网内的其他网关访问网段时，可在这里添加路由。')+
  '<div class="route-note">'+I('info',16)+'<span>这里只列出 WayGate 管理的静态路由。应用后写入 OpenWrt，不会自动发布到 Tailscale。</span></div>',button('route:new','添加路由','plus','primary'),'route-panel')
 const branches=prefixes(cfg.peers).map(b=>[mono(b.cidr),esc(b.name),mono(b.ip),routeStatus(b.cidr)])
 const wg=branches.length?panel('WireGuard 分支路由 <em>'+branches.length+'</em>',dataTable(['目的网段','分支','隧道地址','本机状态'],branches)+
  '<div class="route-note">'+I('info',16)+'<span>启用后由 OpenWrt 根据分支网段自动安装到 wgway，无需重复添加静态路由。</span></div>',button('tab:1','管理分支','waypoints','link'),'route-panel'):''
 return lan+wg+panel('地址规划',info([['中心 LAN',mono(cfg.lan||'未选择')],['网关地址',mono(state.addresses?.[cfg.lan]||'未检测到')],['节点地址范围',mono('100.64.0.0/10')],['分支地址池',mono(cfg.pool)],['池内分支',cfg.peers.filter(p=>subnets(p).some(d=>inside(d,cfg.pool))).length+' 个']]),button('strategy','组网策略','settings-2','link'),'route-panel')
}
function bypass(){
 if(!cfg.mesh||!cfg.enabled)return panel('主路由回程','<div class="route-note">'+I('info',16)+'<span>WireGuard 已停用，启用中心转发后可在这里查看和导出回程清单。</span></div>',button('tab:1','WireGuard','waypoints','link'),'route-panel')
 const ip=state.addresses?.[cfg.lan],list=gatewayList()
 const rows=list.map(d=>[mono(d),mono(ip||'未检测到'),d==='100.64.0.0/10'?'Tailscale 节点':(cfg.remote||[]).includes(d)?'远端子网':d===cfg.pool?'分支汇总':'分支网段'])
 const guide=ip?'如果本机是旁路由，请在上游主路由核对以下静态路由。下一跳填本机的 LAN 地址 '+mono(ip)+'。':'未检测到本机 LAN 地址，请先核对组网策略。'
 return panel('主路由回程清单 <em>'+list.length+'</em>','<div class="route-note">'+I('router',17)+'<span>'+guide+' 这里仅生成清单，不会修改主路由。</span></div>'+dataTable(['目的网段','下一跳','用途'],rows),ip?button('csv','导出 CSV','download'):'','route-panel')
}
function routes(){
 const tabs=[['live','生效路由'],['config','路由配置'],['return','主路由回程']]
 const views={live:liveRoutes,config:configuredRoutes,return:bypass}
 const jump=routeView==='live'?nativeRouteLink(state.routesJSON?'status/routesj':'status/routes','查看 LuCI 生效路由'):routeView==='config'?nativeRouteLink('network/routes','配置 LuCI 静态路由'):''
 return switchBar(tabs,routeView,jump)+views[routeView]()
}
function firewall(){
 const p=cfg.peers.filter(pub),on=cfg.enabled&&cfg.wan!=='closed'
 const rules=[]
 const add=(action,src,dest,result='允许')=>rules.push([action,esc(src),esc(dest),pill(result,result==='拒绝'?'gray':'green')])
 if(on)add('UDP 入站',cfg.zone+' · '+ingress[cfg.wan],'本机 UDP '+cfg.port)
 if(cfg.mesh&&cfg.enabled){
  add('双向转发','Tailscale',cfg.lan)
  for(const b of prefixes(p)){add('双向转发','Tailscale',b.cidr);add('双向转发',cfg.lan,b.cidr)}
  if(p.length>1)add('双向转发','已发布的分支','其他已发布分支')
 }
 if(cfg.enabled)add('默认策略','wgate 区域发起','其他转发 / 本机输入','拒绝')
 const svc=state.Service||{},auto=svc.AutoFirewall
 const fwControl=svc.FW4Managed?fold('高级维护',note('日常组网无需切换。若需交回防火墙管理，请先停用 WireGuard。')+'<div class="node-tools">'+nodeAction('release','恢复 Tailscale 管理','shield-check')+'</div>'):
 '<div class="node-tools">'+(auto?(state.ts.running?nodeAction('takeover','交给 WayGate 管理','shield-check'):'')+nodeAction('unfirewall','撤销自动防火墙','shield-check'):nodeAction('firewall','配置防火墙','shield-check'))+'</div>'
 const access=auto?'自动区域允许 Tailscale 设备访问本机，并允许与本地 LAN 双向转发。':'未检测到 WayGate 自动区域。访问范围取决于现有 OpenWrt 规则。'
 const guide=panel('谁可以访问谁？',info([['防火墙管理',manager()],['Tailscale 自动区域',auto?'已配置':'未配置']])+note(access+' 实际互访还取决于控制端授权、路由审批和设备防火墙。','shield-check')+fwControl)
 const entrance=!cfg.enabled?'服务端已停用。':on?'允许从所选区域发起 UDP 握手，连接仍需匹配密钥。':'WayGate 不新增入站放行规则。已有规则仍然有效。'
 const entry=panel('WireGuard 入站',note(entrance,'globe')+info([['入口区域',on?mono(cfg.zone):'未新增放行'],['UDP 放行',on?ingress[cfg.wan]:'不新增规则'],['监听端口',mono(cfg.port)],['隧道内协议','IPv4']])+fold('传输参数',info([['WireGuard MTU',mono(cfg.mtu)],['IPv4 TCP MSS 参考值',mono(Math.min(state.ts.mtu||1280,cfg.mtu)-40)]])),button('server','编辑入口','settings-2'))
 const detail=rules.length?panel('中心转发规则 <em>'+(dirty()?'草稿':'已保存')+'</em>',dataTable(['用途','来源','目标','动作'],rules)+note('这里只列出 WayGate 的组网规则。完整规则请在「网络 → 防火墙」核对。'),button('strategy','组网策略','settings-2','link'),'route-panel'):panel('中心转发规则',note('启用 WireGuard 后显示转发规则。'),button('strategy','组网策略','settings-2','link'))
 return guide+entry+detail
}
function history(){
 const restore=state.restore&&!dirty()
 const msg=restore?'可恢复上一版网络、防火墙和托管路由。恢复时连接可能短暂中断。':state.restore?'处理当前草稿后可以恢复上一版。':'当前没有与本机配置匹配的回滚快照。'
 const log=state.events.map(e=>[esc(new Date(e.when*1000).toLocaleString('zh-CN',{hour12:false})),esc(e.message),e.ok?pill('成功'):pill('失败','amber')])
 return panel('配置回滚',note(msg,'history'),restore?button('restore','恢复上一版','history'):'')+panel('最近操作 <em>'+log.length+'</em>',dataTable(['时间','操作','结果'],log,'应用配置后，操作记录会显示在这里。'),'','route-panel event-log')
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
 ${s&&!s.exists&&!cfg.enabled&&tab===1?helper('首次使用，请先设置 WireGuard 隧道地址、端口和公网入口。 '+button('server','设置服务端','arrow-right','link')):''}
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
 if(!zones[c.zone]&&c.wan!=='closed')zones[c.zone]=c.zone+'（已不存在，请重选）'
 if(!Object.keys(zones).length)zones['']='未检测到区域'
 dialog('server','WireGuard 服务端',
 '<div class="row">'+select('服务状态','enabled',String(c.enabled),{true:'启用',false:'停用'})+field('UDP 监听端口','port',c.port,'','type="number" min="1" max="65535" required')+'</div>'+
 '<div class="row">'+field('隧道地址','address',c.address,'','required')+field('隧道 MTU','mtu',c.mtu,'','type="number" required min="1200" max="1420"')+'</div>'+
 field('公网 IP 或域名','endpoint',c.endpoint,'支持 IPv4、IPv6 和域名，不含端口。','placeholder="2001:db8::1 或 vpn.example.com"')+
 '<div class="row">'+select('入口区域','zone',zones[c.zone]?c.zone:(zones.lan?'lan':''),zones)+select('新增 UDP 放行规则','wan',c.wan,ingress)+'</div>'+
 helper('请选择接收 WireGuard 连接的网络区域。双口桥接旁路机通常由 LAN 收包。启用前请先在主路由设置'+(c.peers.length?'分支和 ':'')+'Tailscale 网段的回程路由。'))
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
 select('子网发布','publish',String(b.publish),{true:'参与组网',false:'仅 WireGuard 路由'})+
 (i==='new'?'':helper('更换公钥后原配置将失效。','warning')))
}
function configText(b,withKey){
 const addr=cfg.endpoint.includes(':')?'['+cfg.endpoint+']':cfg.endpoint
 const others=cfg.peers.filter(n=>n.key!==b.key&&n.publish)
 const dest=[cfg.address.split('/')[0]+'/32']
 const isMesh=cfg.mesh&&b.publish
 if(isMesh)dest.push(cfg.lan,'100.64.0.0/10',...(cfg.remote||[]),...others.flatMap(subnets))
 const priv=withKey?btoa(String.fromCharCode(...keys.get(b.key))):'<分支私钥>'
 const lines=['[Interface]','PrivateKey = '+priv,'Address = '+b.ip+'/32','MTU = '+cfg.mtu]
 lines.push('','[Peer]','PublicKey = '+state.public,'Endpoint = '+addr+':'+cfg.port,'AllowedIPs = '+dest.join(', '),'PersistentKeepalive = 25','')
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
 if(!data.config.peers.length||!data.config.direct)delete data.config.direct
 if(!data.config.enabled){data.config.mesh=true;data.config.lan=data.config.lan||data.lan?.[0]||''}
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
 if(cfg.mesh&&cfg.enabled){range(cfg.lan);for(const x of cfg.remote||[])range(x)}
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
 if(id==='seek'){tOffset=Math.floor(+i/tsPageSize())*tsPageSize();close();render();el('.peer-station [data-do="device:'+i+'"]')?.focus({preventScroll:true});return}
 if(id==='device')return device(+i)
 if(id==='wgnets')return branchSubnets(+i)
 if(id==='csv'){let ip=state.addresses?.[cfg.lan];if(!ip)return notify('未检测到旁路机地址');return download('destination,gateway\n'+gatewayList().map(n=>n+','+ip).join('\n'),'waygate-routes.csv')}
 if(id==='ping'||id==='netcheck')return diagnosis(id,+i)
 if(['settings','join','pause','resume'].includes(id)&&dirty())return notify('请先处理网络草稿')
 if(id==='settings'||id==='join')return clientForm(id==='join')
 if(id==='pause'||id==='resume')return dialog(id,id==='pause'?'暂停 Tailscale':'恢复 Tailscale',id==='pause'?helper('通过 Tailscale 管理的会话会断开。','warning'):'连接到已注册的控制服务器。','确认')
 if(id==='strategy')return strategy()
 if(id==='tsnext'||id==='tsprev'){let size=tsPageSize(),n=Math.ceil(devices().length/size);tOffset=((tOffset/size+(id==='tsnext'?1:n-1))%n)*size;return render()}
 if(id==='section'){if(tab===2)tsView=i;else routeView=i;render();el('[data-do="section:'+i+'"]').focus({preventScroll:true});return}
 if(id==='raw')return routeRaw(i)
 if(id==='tab'){tab=+i;routeView='live';tsView='client';deviceQuery='';filter='';offset=0;render();el('article').scrollIntoView?.({block:'nearest'});return}
 if(id==='refresh')return refresh()
 if(id==='expand'){expanded=!expanded;return render()}
 if(id==='next'||id==='prev'){let n=Math.ceil(cfg.peers.length/wgPageSize);offset=((offset/wgPageSize+(id==='next'?1:n-1))%n)*wgPageSize;return render()}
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
 if(id==='rotate')return dialog('rotate:'+i,'重新签发 '+esc(cfg.peers[i].name),helper('将生成新密钥，应用后旧配置失效。','warning'),'生成新密钥','danger')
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
 if(id==='strategy'||id==='server'){for(const p of cfg.peers)delete p.endpoint;cfg.mesh=true;delete cfg.direct}
 if(id==='strategy'){cfg.lan=d.lan;cfg.pool=d.pool;cfg.summary=d.summary==='true';cfg.remote=new FormData(f).getAll('route')}
 if(id==='server')Object.assign(cfg,d,{zone:d.zone||cfg.zone,lan:cfg.lan||state.lan?.[0]||'',enabled:d.enabled==='true',port:+d.port,mtu:+d.mtu})
 if(id==='rotate')cfg.peers[i].key=generatePair()
 if(id==='peer'){
  const [cidr,...extra]=d.cidr.split(/[,，、\s]+/).filter(Boolean)
  if(!cidr)throw Error('请填写远端 LAN')
  cfg.peers[i==='new'?cfg.peers.length:i]={name:d.name,ip:d.ip,cidr,...(extra.length?{extra}:{}),key:d.key||generatePair(),publish:d.publish==='true'}
 }
 if(id==='route')cfg.static[i==='new'?cfg.static.length:i]=d
 if(id==='del'){cfg.peers.splice(+i,1);if(!cfg.peers.length)delete cfg.direct}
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

root.addEventListener('click',e=>{let b=e.target.closest('[data-do]');if(!b)return;e.preventDefault();act(()=>click(...b.dataset.do.split(':')))})
root.addEventListener('submit',e=>{e.preventDefault();act(()=>submit(e.target))})
root.addEventListener('keydown',e=>{if(e.key==='Escape'&&!busy){if(modal)close();else if(expanded){expanded=false;render()}}})
root.addEventListener('input',e=>{if(e.target.id==='device-filter'){deviceQuery=e.target.value;el('.device-results').innerHTML=deviceRows();return}if(e.target.name==='locate'){el('.choices').innerHTML=matches(e.target.value);return}if(e.target.id==='search'){filter=e.target.value;let pos=e.target.selectionStart;el('.peers').outerHTML=peerTable(tab===1);el('#search').focus();el('#search').setSelectionRange(pos,pos)}})
if(!demo){
 const poll=setInterval(()=>{
  if(!root.host.isConnected){clearInterval(poll);for(const k of keys.keys())clearKey(k);return}
  if(state&&!busy&&!document.hidden&&!dirty()&&!modal&&!filter&&!root.activeElement&&tab===0)act(refresh)
 },30000)
}
render();act(refresh)
}
