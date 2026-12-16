'use strict';
'require baseclass';
'require rpc';
'require poll';
'require firewall';

// The stock view instance owns its render, polling, tabs and save handlers.
// Our separate section has no data-sid and cannot enter the UCI form model.
const read = rpc.declare({ object:'waygate', method:'tunnel', expect:{ data:{} }, reject:true });
function bytes(n) {
 if (n == null) return '—';
 let i=0;
 while(n>=1024 && i<5){ n/=1024; i++; }
 return n.toFixed(i?2:0)+' '+['B','KiB','MiB','GiB','TiB','PiB'][i];
}
function paint(card, t, zone) {
 const status=!t.Present?'未创建':!t.Up?'已停用':!t.Known?'状态未知':t.Online?'已连接':'未连接';
 const ips=t.Addresses||[], local=x=>/^fe[89ab]/i.test(x)&&x.includes(':');
 const fields=[['防火墙区域',zone?zone.getName():'未匹配'],['链路状态',status],['IPv4',ips.filter(x=>!x.includes(':')).join('、')||'未分配'],
  ['IPv6',ips.filter(x=>x.includes(':')&&!local(x)).join('、')||'未分配']];
 if(ips.some(local)) fields.push(['链路本地 IPv6',ips.filter(local).join('、')]);
 fields.push(['接收',bytes(t.RX)],['发送',bytes(t.TX)],['MTU',String(t.MTU||'—')]);
 const summary=JSON.stringify(fields);
 if(card.dataset.summary===summary)return;
 card.dataset.summary=summary;
 const head=card.querySelector('.ifacebox-head');
 head.style.cssText=firewall.getZoneColorStyle(zone);
 head.title=zone?'所属区域：'+zone.getName():'未匹配防火墙区域';
 card.querySelector('img').src=L.resource('icons/tunnel'+(t.Online?'':'_disabled')+'.svg');
 card.querySelector('.wg-details').replaceChildren(...fields.map(([key,value])=>E('div',{},[E('strong',{},key+'：'),document.createTextNode(value)])));
}
function createCard(){
 return E('div',{id:'waygate-tunnel',role:'group','aria-label':'Tailscale 只读状态',
  style:'display:grid;grid-template-columns:minmax(0,1fr);align-items:center;row-gap:1em;padding:1em 0;border-bottom:1px solid rgba(128,128,128,.22);margin-bottom:1em'},[
  E('div',{class:'ifacebox',style:'justify-self:start;align-self:center;width:max-content;max-width:100%;box-sizing:border-box'},[
   E('div',{class:'ifacebox-head',style:'color:#222'},E('strong',{},'Tailscale')),
   E('div',{class:'ifacebox-body'},[E('img',{width:16,height:16,alt:''}),E('br'),E('small',{},'tailscale0')])]),
  E('div',{class:'wg-details',style:'flex:1 1 18em;min-width:0;overflow-wrap:anywhere;line-height:1.5'}),
  E('div',{style:'display:flex;flex-direction:column;align-items:center;gap:.5em;margin:0 auto'},[
   E('small',{},'只读 · 隧道设备'),
   E('a',{class:'cbi-button cbi-button-action',href:L.url('admin/network/waygate')},'打开 WayGate')])]);
}
return baseclass.extend({
 __init__:function(){
  if((L.env.requestpath||[]).join('/')!=='admin/network/network')return;
  let pending=false;
  function align(){
   const card=document.getElementById("waygate-tunnel");
   const cell=document.querySelector("#view [data-name=_ifacestat]");
   if(!card||!cell||!card.offsetWidth)return;
   const wide=card.offsetWidth>700;
   const start=cell.getBoundingClientRect().left-card.getBoundingClientRect().left+parseFloat(getComputedStyle(cell).paddingLeft);
   const width=Math.min(Math.max(start,116),card.offsetWidth*.42);
   card.style.gridTemplateColumns=card.offsetWidth<315?"minmax(0,1fr)":width+"px minmax(0,1fr)"+(wide?" 13em":"");
   card.lastElementChild.style.gridColumn=wide?"auto":"1 / -1";
   const box=card.firstElementChild, ref=document.querySelector('#view [data-name="_ifacebox"] .ifacebox');
   if(ref&&ref.offsetWidth){
    const rect=ref.getBoundingClientRect();
    box.style.width=rect.width+'px';
    box.style.margin='0';
    box.style.marginLeft=Math.max(0,Math.min(width-rect.width,rect.left-card.getBoundingClientRect().left))+'px';
    box.querySelector('.ifacebox-body').style.minHeight=ref.querySelector('.ifacebox-body').offsetHeight+'px';
    box.querySelector('.ifacebox-body').style.boxSizing='border-box';
   }
  }
  window.addEventListener("resize",align);
  const update=async()=>{
   const cell=document.querySelector('#view [data-name="_ifacestat"]');
   const table=cell && cell.closest('table, .cbi-section-table');
   if(!table || pending)return;
   observer.disconnect(); pending=true;
   let card=document.getElementById('waygate-tunnel');
   try{
    const [t,zones]=await Promise.all([read(),firewall.getZones().catch(()=>[])]);
    const zone=zones.find(z=>z.getDevices().includes('tailscale0'))||null;
    if(typeof t.Present!=="boolean" || !table.isConnected){if(card)card.remove();return;}
    if(!card){card=createCard();table.after(card);align();}
    paint(card,t,zone);align();
   }catch(e){if(card)card.remove();}finally{pending=false;}
  };
  const observer=new MutationObserver(update);
  const host=document.getElementById("view");
  if(host)observer.observe(host,{childList:true,subtree:true});
  poll.add(update,5);
  update();
 }
});
