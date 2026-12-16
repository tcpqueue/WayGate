import {chromium} from '../.tools/node_modules/playwright-core/index.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
const key=fs.readFileSync(0,'utf8').trim()
const browser=await chromium.launch({executablePath:process.cwd()+'/.tools/browser/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox','--disable-dev-shm-usage']})
const page=await browser.newPage({viewport:{width:1480,height:1020},ignoreHTTPSErrors:true})
const phase=process.argv[2]||'status'
const click=id=>page.locator('[data-do="'+id+'"]').first().click()
const fill=(name,value)=>page.locator('[name="'+name+'"]').fill(value)
const submit=()=>page.locator('way-gate form button[type=submit]').click()
const shot=name=>page.screenshot({path:'work/'+name+'.png',fullPage:true})
page.on('pageerror',e=>console.log('pageerror',e.message.slice(0,135)))
page.on('response',r=>{if(r.status()>399)console.log('HTTP',r.status(),new URL(r.url()).pathname)})
page.setDefaultTimeout(6500)
try{
 const url='https://127.0.0.1:8443/cgi-bin/luci/admin/network/waygate'
 await page.goto(url)
 if(await page.locator('[name=luci_username]').count()){
  await page.locator('[name=luci_username]').fill('root')
  await page.locator('[name=luci_password]').fill('')
  await page.locator('[name=luci_password]').press('Enter')
  await page.waitForTimeout(650)
 }
 await page.locator('way-gate .metrics').waitFor()
 if(phase==='join'){
  await click('tab:2');await click('join')
  await fill('server','https://172.18.100.1:8080')
  await fill('host','gateway')
  await fill('prekey',key)
  await page.locator('select[name=enable]').selectOption('false')
  await submit()
  await page.locator('way-gate form').waitFor({state:'detached',timeout:26000})
  await page.locator('way-gate .kv').getByText('已连接').waitFor()
  await click('node:routes')
  await fill('routes','172.28.0.0/24')
  await submit()
  await page.locator('way-gate form').waitFor({state:'detached'})
  await page.locator('way-gate article').getByText('172.28.0.0/24',{exact:true}).first().waitFor()
  console.log('LuCI registration and independent route RPC passed')
 }else{
  await shot('live')
  assert.equal(await page.locator('.peer-station .net').count(),2)
  assert.equal(await page.locator('.wg-station').first().locator('.net').count(),2)
  await page.locator('.peer-station .nets').first().click()
  assert.equal(await page.locator('way-gate form tbody tr').count(),2)
  assert.equal(await page.locator('way-gate form').getByText('主路由').count(),2)
  assert.equal(await page.locator('way-gate form').getByText('已接收').count(),2)
  await click('close');await click('wgnets:0')
  assert.equal(await page.locator('way-gate form').getByText('已安装').count(),2)
  await click('close')
  console.log('Live topology: Headscale peer with 2 primary routes, both accepted, WG peer with 2 installed LANs')
  await click('tab:2')
  await click('ping:0')
  await page.locator('way-gate form tbody').waitFor({timeout:15000})
  await click('close');await click('netcheck')
  await page.locator('way-gate form .kv').waitFor({timeout:19000})
  await click('close')
  await click('tab:1');await click('peer:new');await fill('name','Office3');await fill('cidr','192.168.9.0/24, 192.168.10.0/24');await fill('peerhost','[2001:db8:2::4]:51820');await click('keygen')
  const pub=await page.locator('[name=key]').inputValue()
  assert.equal(pub.length,44)
  await submit();await click('check');await page.locator('way-gate form ol').waitFor()
  console.log('Live LuCI reads, ping, relay latency, key generation, plan passed')
  const requests=[]
  page.on('request',r=>{if(r.postData())requests.push(r.postData())})
  const saved=page.waitForEvent('download',{timeout:21000})
  await submit()
  const file=await saved
  assert.match(file.suggestedFilename(),/^wg-10-10-10-4\.conf$/)
  const config=fs.readFileSync(await file.path(),'utf8')
  const secret=config.match(/^PrivateKey = (.+)$/m)?.[1]
  assert.ok(secret?.length===44)
  assert.equal(execFileSync('wg',['pubkey'],{input:secret+'\n',encoding:'utf8'}).trim(),pub)
  assert.ok(!requests.some(x=>x.includes(secret)||x.includes(encodeURIComponent(secret))))
  assert.ok(config.includes('10.60.22.0/24'))
  assert.ok(config.includes('Endpoint = [2001:db8:1::1]:51820')&&config.includes('100.64.0.0/10')&&config.includes('192.168.1.0/24')&&config.includes('10.60.3.0/24')&&!config.includes('0.0.0.0/0'))
  assert.equal(config.match(/^\[Peer\]/gm)?.length,3)
  await file.delete()
  await click('tab:5');await click('restore');await submit()
  await page.locator('way-gate form').waitFor({state:'detached',timeout:20000})
  await click('tab:1');assert.equal(await page.locator('way-gate table tbody tr').count(),2)
  console.log('LuCI apply, automatic download, wg pubkey, private-key isolation, direct peer config and rollback passed')
 }
}catch(e){
 console.log('error',e.message.slice(0,400))
 const text=(await page.locator('body').innerText()).slice(0,450);console.log(text.replaceAll(key||'-----','[hidden]'))
 if(await page.locator('way-gate').count())console.log((await page.locator('way-gate #error,way-gate .warning').allTextContents()).join('\n').slice(0,200))
 await shot('live-error')
 process.exitCode=1
}finally{await browser.close()}
