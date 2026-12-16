import fs from 'node:fs'
const read=f=>fs.readFileSync(f,'utf8')
const ui=read('web/ui.js')
const icons={}
for(let id of ['layout-dashboard','waypoints','network','route','shield-check','history','router','search','inbox','plus','file-down','file-text','upload','download','pencil','trash-2','copy','settings-2','panels-top-left','info','circle-dot','refresh-cw','arrow-left-right','arrow-right','chevron-right','chevron-left','x','check','server','maximize','minimize','external-link','monitor','move-horizontal','laptop','smartphone','key-round','arrow-down-to-line','activity','pause','globe','user']){
 let data=read('scripts/vendor/lucide-static/icons/'+id+'.svg')
 icons[id]=data.match(/<svg[^>]+>([\s\S]*?)<\/svg>/)[1].trim()
}
const cryptoLib=read('scripts/vendor/tweetnacl/nacl.min.js')
const js=ui.replace('__KEYLIB__',()=>cryptoLib).replace('__ICONS__',()=>JSON.stringify(icons)).replace('__STYLES__',()=>read('web/style.css'))
const luci=`'use strict';
'require view';
'require rpc';
${js}
return view.extend({
 render:function(){
 const host=document.createElement('way-gate')
 const rpcApi=async(method,body)=>{
 const call=rpc.declare({object:'waygate',method:method,params:body?['payload']:[],reject:true,nobatch:true,expect:{'':{}}})
 const result=await call(...(body?[JSON.stringify(body)]:[]))
 if(result.error)throw Error(result.error)
 if(!result.data)throw Error('请求失败，请检查 rpcd 及访问权限')
 return result.data
 }
 mount(host.attachShadow({mode:'open'}),rpcApi,false)
 return host
 },handleSave:null,handleSaveApply:null,handleReset:null
})`
new Function('view','rpc',luci)
fs.mkdirSync('dist',{recursive:true})
fs.writeFileSync('dist/waygate.js',luci)
fs.writeFileSync('dist/WayGate-Demo.html',`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WayGate · 网络控制台（演示）</title><style>body{margin:0;background:#f4f7fb}</style></head><body><way-gate></way-gate><script>${js}\n${read('web/demo.js')}</script></body></html>`)
fs.copyFileSync('scripts/vendor/tweetnacl/LICENSE','dist/TWEETNACL-LICENSE')
fs.copyFileSync('scripts/vendor/lucide-static/LICENSE','dist/LUCIDE-LICENSE')
