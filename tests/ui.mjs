import {chromium} from '../.tools/node_modules/playwright-core/index.mjs'
import assert from 'node:assert/strict'
const browser=await chromium.launch({executablePath:process.cwd()+'/.tools/browser/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox','--disable-dev-shm-usage']})
try{
 const page=await browser.newPage({viewport:{width:1440,height:980}})
 const errors=[]
 page.on('pageerror',err=>{errors.push(err);console.error(err)})
 page.setDefaultTimeout(3000)
 const shot=name=>page.screenshot({path:'work/'+name+'.png',fullPage:true})
 await page.goto('file://'+process.cwd()+'/dist/WayGate-Demo.html')
 await page.waitForTimeout(200);await shot('dashboard')
 const click=id=>page.locator('[data-do="'+id+'"]').first().click()
 const fill=(name,value)=>page.locator('[name="'+name+'"]').fill(value)
 const submit=()=>page.locator('form button[type=submit]').click()
 const text=async q=>page.locator(q).first().textContent()
 await page.setViewportSize({width:390,height:820});await shot('mobile')
 assert.equal(await page.evaluate(()=>document.body.scrollWidth),390)
 assert.ok(await page.locator('.strip .mono').first().isVisible())
 assert.ok(await page.locator('.gateway .local-net').isVisible())
 assert.equal(await page.locator('.controller strong').textContent(),'Headscale')
 assert.equal(await page.locator('.peer-station').count(),5)
 assert.equal(await page.locator('.wg-station').count(),3)
 await checkTopology(390)
 await click('locate');await fill('locate','172.27.11.0')
 await page.locator('.pick-device').first().click()
 assert.equal(await page.locator('.peer-station .branch:focus b').textContent(),'成都办事处')
 await click('tsnext')
 async function checkTopology(width){
  await page.setViewportSize({width,height:960})
  const issues=await page.locator('.scene').evaluate(scene=>{
   const area=scene.getBoundingClientRect()
   const nodes=[...scene.querySelectorAll('.branch,.controller,.net,.local-net')].map(el=>({rect:el.getBoundingClientRect(),name:el.textContent})).filter(o=>o.rect.width)
   const errors=[]
   for(let [i,{rect:r,name}] of nodes.entries()){
    if(r.x<area.x-1||r.right>area.right+1||r.top<area.top-1||r.bottom>area.bottom+1)errors.push('overflow '+name)
    for(const {rect:s,name:n} of nodes.slice(i+1))if(r.left<s.right-.5&&s.left<r.right-.5&&r.top<s.bottom-.5&&s.top<r.bottom-.5)errors.push(name+' overlaps '+n)
   }
   return errors
  })
  assert.deepEqual(issues,[], 'width '+width+' '+issues.join(' '))
 }
 for(let width of [360,430,600,800,920,1024,1120,1280,1366,1440,1820])await checkTopology(width)
 await page.setViewportSize({width:1440,height:1040})
 await page.locator('.topology').screenshot({path:'work/topology.png'})
 await click('locate');await fill('locate','172.27')
 await page.locator('form').screenshot({path:'work/finder.png'});await click('close')
 await page.locator('.peer-station .nets').first().click()
 assert.match(await text('form'),/主路由/)
 assert.match(await text('form'),/172\.25\.1\.0\/24/)
 await click('close'); await click('wgnets:0')
 assert.equal(await page.locator('form tbody tr').count(),2)
 await click('close')
 await click('peer:0')
 await fill('cidr','10.60.2.0/24,10.60.3.0/24')
 await submit();assert.match(await text('#error'),/重叠/)
 await fill('cidr','10.60.2.0/24，10.60.22.0/24,10.60.24.0/24')
 await submit()
 assert.match(await text('.wg-station .nets'),/另有 2 个子网/)
 await click('wgnets:0');assert.equal(await page.locator('form tbody tr').count(),3)
 await click('close'); await click('discard')
 await page.setViewportSize({width:1366,height:900})
 await click('tab:1');await click('server');await shot('settings');await click('close')
 await click('profile:0');assert.match(await text('form pre'),/\[2001:db8:1::1\]:51820/);await click('close')
 await click('peer:new')
 await fill('name','北京分部');await fill('ip','10.60.1.5');await fill('cidr','10.60.2.0/24');await fill('key',Buffer.alloc(32,7).toString('base64'))
 await submit();assert.match(await text('#error'),/重叠/)
 await fill('cidr','192.168.5.0/24');await submit()
 await click('check');await submit()
 await click('tab:3');assert.match(await text('section > pre, article pre:visible'),/192.168.5/)
 await click('route:new');await fill('cidr','192.168.8.0/24');await fill('gateway','192.168.1.254');await submit()
 await click('discard');await click('tab:4');await shot('firewall')
 assert.match(await text('article'),/谁可以访问谁/)
 for(const width of [390,1366]){
  await page.setViewportSize({width,height:900})
  await click('strategy')
  assert.equal(await page.locator('select[name=mode]').count(),0)
  assert.equal(await page.locator('.guide .path span').count(),3)
  assert.ok(await page.locator('form .body').evaluate(e=>e.scrollWidth<=e.clientWidth))
  await click('close')
 }
 await click('tab:5');await click('restore');await submit()
 await click('tab:2')
 for(const width of [390,1366]){
  await page.setViewportSize({width,height:900})
  for(const id of ['routes','exit','policy','dns','daemon','account','logs','firewall']){
   assert.ok(await page.locator('[data-do="node:'+id+'"] svg > *').count(),id)
   await click('node:'+id)
   assert.ok(await page.locator('form').isVisible())
   assert.equal(await page.evaluate(()=>document.body.scrollWidth),width)
   if(id==='routes'){await click('addlan:0');assert.match(await page.locator('[name=routes]').inputValue(),/192\.168\.1\.0\/24/)}
   await click('close')
  }
 }
 assert.doesNotMatch(await text('article'),/北京分部/)
 await click('tab:0');await click('toggle:2');await click('check');await submit()
 await fillSearch()
 async function fillSearch(){await page.locator('#search').fill('深圳');assert.equal(await page.locator('tbody tr').count(),1)}
 for(const count of [0,1,2,3,4,5,7,16,19,256]){
  await page.evaluate(async n=>{
   const host=document.querySelector('way-gate')
   const next=document.createElement('way-gate')
   host.replaceWith(next)
   const data=await demo()('status')
   data.ts.devices=Array.from({length:n},(_,i)=>({...data.ts.devices[0],name:'Device-'+(i+1),ip:'100.64.0.'+(i+2)}))
   data.ts.total=n
   data.config.peers=[...data.config.peers,...data.config.peers].slice(0,Math.min(5,n))
   mount(next.attachShadow({mode:'open'}),async()=>JSON.parse(JSON.stringify(data)),true)
  },count)
  for(const width of [320,360,390,768,920,1100,1366,1680])await checkTopology(width)
  if(count>10){
   await click('locate')
   await fill('locate','Device-'+count)
   await page.locator('form input[name="locate"]').press('Enter')
   assert.equal(await page.locator('.peer-station .branch:focus b').textContent(),'Device-'+count)
   await click('tsnext')
   await click('tsprev')
   assert.equal(await page.locator('.peer-station').count(),count%5||5)
   assert.ok((await page.locator('.peer-station b').last().textContent())==='Device-'+count)
   await click('tsnext')
   assert.equal(await page.locator('.peer-station b').first().textContent(),'Device-1')
  }
  if(count===7){
   await click('tsnext');assert.equal(await page.locator('.peer-station').count(),2)
   await click('next');assert.equal(await page.locator('.wg-station').count(),2)
   await checkTopology(390)
 await checkTopology(1320)
  }
 }
 for(const count of [0,1]){
  await page.evaluate(async n=>{
   const next=document.createElement('way-gate')
   document.querySelector('way-gate').replaceWith(next)
   const data=await demo()('status')
   Object.assign(data.config,{enabled:false,mesh:true,direct:true,peers:data.config.peers.slice(0,n)})
   window.preview=null
   mount(next.attachShadow({mode:'open'}),async(method,req)=>{
    if(method==='status')return structuredClone(data)
    if(method==='plan'){window.preview=structuredClone(req.config);return {steps:[]}}
    throw Error('unexpected method '+method)
   },true)
  },count)
  await click('tab:4');await click('strategy')
  assert.equal((await text('form')).includes('旧模式'),count===1)
  await click('close');await click('tab:1');await click('server')
  await page.locator('[name=enabled]').selectOption('true')
  await submit();await click('check')
  const preview=await page.evaluate(()=>window.preview)
  assert.ok(preview.enabled&&preview.mesh)
  assert.equal('direct' in preview,false)
  assert.equal(preview.peers.length,count)
  assert.ok(preview.peers.every(p=>!('endpoint' in p)))
  await click('close')
 }
 assert.deepEqual(errors,[]);console.log('UI checks passed: radial layout, pagination, 0-256 peers, subnet details and multi-LAN workflow')
}finally{await browser.close()}
