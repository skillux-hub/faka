import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir} from 'node:fs/promises';
import {config} from 'dotenv';
config({quiet:true});const require=createRequire(import.meta.url);const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');const browser=await chromium.launch();let token;
await mkdir('data/screenshots',{recursive:true});
try{
 const login=await fetch('http://127.0.0.1:3001/admin/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'admin',password:process.env.ADMIN_TOKEN})});assert.equal(login.ok,true);token=(await login.json()).token;
 for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
  const context=await browser.newContext({viewport});await context.addInitScript(t=>sessionStorage.setItem('faka-admin-session',t),token);const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const fixture={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',provider:'stub',issuerProvider:'stub',status:'draft',amountMicro:'25000000',feeMicro:'1000000',chain:'USDT-TRC20',toAddress:'MOCK-SUPPLIER-ADDRESS',withdrawalId:null,txId:null,receipt:null,note:null,createdAt:new Date().toISOString()};let created=false;
  const send=(route,data)=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  await page.route('**/admin/api/treasury',route=>send(route,{settings:{thresholdMicro:'100000000',targetMicro:'500000000',autoEnabled:false},providers:[{code:'stub',name:'模拟 USDT 转账'}],transfers:created?[fixture]:[]}));
  await page.route('**/admin/api/treasury/transfers',route=>{assert.equal(route.request().postDataJSON().amountMicro,'25000000');created=true;return send(route,fixture);});
  await page.route('**/admin/api/treasury/transfers/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/submit',route=>{fixture.status='processing';fixture.withdrawalId='STUB-1';return send(route,fixture);});
  await page.route('**/admin/api/treasury/transfers/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/mock',route=>{const action=route.request().postDataJSON().action;fixture.status=action==='sent'?'awaiting_credit':'completed';fixture.txId='MOCK-TX-1';return send(route,fixture);});
  await page.goto('http://localhost:3002/treasury');await page.getByLabel('转账数量（USDT）',{exact:true}).fill('25');await page.getByRole('button',{name:'准备转账',exact:true}).click();await page.getByRole('heading',{name:'转账详情',exact:true}).waitFor();
  assert.ok((await page.locator('body').innerText()).includes('26.000000 USDT'));assert.equal((await page.locator('body').innerText()).includes('人民币'),false);
  await page.getByRole('button',{name:'确认转出 USDT'}).click();await page.getByRole('button',{name:'模拟转账成功'}).click();await page.getByRole('button',{name:'模拟厂家到账'}).waitFor();assert.equal(await page.getByRole('button',{name:'确认转出 USDT'}).count(),0);
  await page.screenshot({path:`data/screenshots/transfer-pending-${viewport.width}.png`,fullPage:true});
  await page.getByRole('button',{name:'模拟厂家到账'}).click();await page.getByRole('button',{name:'模拟厂家到账'}).waitFor({state:'hidden'});assert.equal(fixture.status,'completed');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);await page.screenshot({path:`data/screenshots/transfer-complete-${viewport.width}.png`,fullPage:true});assert.deepEqual(errors,[]);await context.close();
 }
 console.log('USDT transfer UI passed: prepare -> submit -> sent -> supplier received; desktop/mobile. All money movement requests intercepted.');
}finally{await browser.close();if(token)await fetch('http://127.0.0.1:3001/admin/api/auth/logout',{method:'POST',headers:{authorization:`Bearer ${token}`}});}
