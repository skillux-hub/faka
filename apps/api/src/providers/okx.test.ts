import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import test from 'node:test';
import {createOkxTreasury,decimalToMicro} from './okx.js';
const cfg={key:'test-key',secret:'test-secret',passphrase:'test-pass',chain:'USDT-TRC20',toAddress:'TEST-SUPPLIER-ADDRESS',recipientIssuer:'stub',maxFeeUsdt:'2',apiBase:'https://www.okx.com'};
test('OKX signs exact requests, prepares fees and queries withdrawal identity without real calls',async()=>{
 let posts=0;
 const transport:typeof fetch=async(input,init)=>{
  const url=new URL(String(input));const h=new Headers(init?.headers);const method=init?.method??'GET';const body=String(init?.body??'');
  assert.equal(h.get('OK-ACCESS-SIGN'),createHmac('sha256',cfg.secret).update(h.get('OK-ACCESS-TIMESTAMP')+method+url.pathname+url.search+body).digest('base64'));
  assert.equal(h.get('OK-ACCESS-KEY'),cfg.key);assert.equal(h.get('OK-ACCESS-PASSPHRASE'),cfg.passphrase);
  let data:unknown[]=[];
  if(url.pathname.endsWith('currencies'))data=[{ccy:'USDT',chain:cfg.chain,canWd:true,minWd:'1',maxWd:'1000',wdTickSz:'6',fee:'1',burningFeeRate:'0'}];
  else if(url.pathname.endsWith('balances'))data=[{availBal:'100.00000001'}];
  else if(url.pathname.endsWith('/withdrawal')){posts++;const p=JSON.parse(body);assert.equal(p.dest,'4');assert.equal(p.clientId,'aaaaaaaaaaaa4aaa8aaaaaaaaaaaaaaa');assert.equal(p.amt,'25.000000');assert.equal(p.fee,'1.000000');assert.equal(p.toAddr,cfg.toAddress);data=[{wdId:'W-1'}];}
  else if(url.pathname.endsWith('withdrawal-history')){assert.equal(url.searchParams.get('wdId'),'W-1');data=[{wdId:'W-1',clientId:'aaaaaaaaaaaa4aaa8aaaaaaaaaaaaaaa',state:'2',txId:'TX-1',amt:'25',chain:cfg.chain,to:cfg.toAddress,ccy:'USDT'}];}
  else assert.fail('Unexpected endpoint');return new Response(JSON.stringify({code:'0',data}),{status:200,headers:{'content-type':'application/json'}});
 };
 const adapter=createOkxTreasury(transport);assert.equal(adapter.ready(cfg),true);assert.equal(adapter.ready({...cfg,apiBase:'https://example.com'}),false);assert.equal(adapter.ready({...cfg,passphrase:''}),false);
 assert.deepEqual(await adapter.prepareTransfer!('25000000',cfg),{feeMicro:'1000000',availableMicro:'100000000'});
 const input={requestId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',amountMicro:'25000000',feeMicro:'1000000',chain:cfg.chain,toAddress:cfg.toAddress,recipientInfo:{walletType:'private'}};
 assert.equal((await adapter.submitTransfer!(input,cfg)).withdrawalId,'W-1');assert.equal(posts,1);
 const state=await adapter.queryTransfer!({...input,withdrawalId:'W-1'},cfg);assert.equal(state.status,'sent');assert.equal(state.amountMicro,'25000000');assert.equal(state.txId,'TX-1');
 await assert.rejects(adapter.prepareTransfer!('200000000',cfg));await assert.rejects(adapter.prepareTransfer!('25000000',{...cfg,maxFeeUsdt:'0.5'}));
 await assert.rejects(adapter.submitTransfer!({...input,feeMicro:'500000'},cfg));assert.equal(posts,1);
 assert.equal(decimalToMicro('1.00000001','floor'),'1000000');assert.throws(()=>decimalToMicro('1.00000001'));
});
test('OKX failed or empty queries do not imply a transfer or expose credential response text',async()=>{
 const input={requestId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',amountMicro:'25000000',feeMicro:'1000000',chain:cfg.chain,toAddress:cfg.toAddress,recipientInfo:{}};
 const empty=createOkxTreasury(async()=>new Response(JSON.stringify({code:'0',data:[]})));assert.deepEqual(await empty.queryTransfer!(input,cfg),{found:false});
 const failed=createOkxTreasury(async()=>new Response(JSON.stringify({code:'50113',msg:'secret-test-value',data:[]})));
 await assert.rejects(failed.queryTransfer!(input,cfg),e=>e instanceof Error&&!e.message.includes('secret-test-value'));
});
