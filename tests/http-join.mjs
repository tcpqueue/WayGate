import {chromium} from '../.tools/node_modules/playwright-core/index.mjs'
import assert from 'node:assert/strict'
const browser=await chromium.launch({executablePath:process.cwd()+'/.tools/browser/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox','--disable-dev-shm-usage']})
import {readFileSync} from 'node:fs'
try {
 for(const scheme of ['http','https']){
  const page=await browser.newPage()
  page.setDefaultTimeout(3000)
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<body></body>'}))
  await page.goto(scheme+'://router.test/')
  await page.evaluate(([src,fixture])=>{
   const mock=new Function(fixture+';return demo()')()
   const rpc={declare:({method})=>async payload=>{
    if(method==='join'){window.submitted=JSON.parse(payload).key;return {data:'ok'}}
    const data=await mock(method)
    if(method==='status')Object.assign(data.ts,{running:false,state:'NeedsLogin'})
    return {data}
   }}
   document.body.append(new Function('view','rpc',src)({extend:v=>v},rpc).render())
  },[readFileSync('dist/waygate.js','utf8'),readFileSync('web/demo.js','utf8').split('\nmount(')[0]])
  await page.locator('[data-do="tab:2"]').first().click()
  await page.locator('[data-do="join"]').click()
  assert.equal(await page.getByText(/密钥将明文传输/).count(),scheme==='http'?1:0)
  await page.fill('[name=server]','https://control.test')
  await page.fill('[name=host]','test-router')
  await page.fill('[name=prekey]','fake-test-only-123456')
  await page.click('form button[type=submit]')
  await page.waitForFunction(()=>window.submitted==='fake-test-only-123456')
  console.log(scheme,'join OK')
  await page.close()
 }
} finally {await browser.close()}
