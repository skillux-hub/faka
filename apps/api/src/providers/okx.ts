import { createHmac } from 'node:crypto';
import { z } from 'zod';
import type { ProviderConfig,TreasuryAdapter,TransferRequest } from './types.js';
const hosts=new Set(['www.okx.com','us.okx.com','app.okx.com','my.okx.com','tr.okx.com']);
const decimal=z.string().regex(/^\d+(\.\d{1,6})?$/);
export function decimalToMicro(value:string,mode:'exact'|'floor'='exact'){const [whole,part='']=z.string().regex(/^\d+(\.\d{1,18})?$/).parse(value).split('.');if(mode==='exact'&&/[1-9]/.test(part.slice(6)))throw new Error('数量超过当前支持的六位小数');return (BigInt(whole)*1000000n+BigInt(part.slice(0,6).padEnd(6,'0'))).toString();}
export function microToDecimal(value:string){const n=BigInt(value);return `${n/1000000n}.${(n%1000000n).toString().padStart(6,'0')}`;}
function origin(cfg:ProviderConfig){const url=new URL(cfg.apiBase||'https://www.okx.com');if(url.protocol!=='https:'||!hosts.has(url.hostname)||url.port||url.username||url.password||!['','/'].includes(url.pathname)||url.search||url.hash)throw new Error('欧易 API 域名不正确');return url.origin;}
function validConfig(cfg:ProviderConfig){try {origin(cfg);return Boolean(cfg.key&&cfg.secret&&cfg.passphrase&&cfg.chain?.startsWith('USDT-')&&cfg.toAddress&&cfg.recipientIssuer);}catch{return false;}}
export function createOkxTreasury(transport:typeof fetch=fetch):TreasuryAdapter {
  async function call<T>(cfg:ProviderConfig,path:string,body?:unknown):Promise<T[]> {
    const method=body?'POST':'GET';const raw=body?JSON.stringify(body):'';const timestamp=new Date().toISOString();
    const sign=createHmac('sha256',cfg.secret).update(timestamp+method+path+raw).digest('base64');
    const response=await transport(origin(cfg)+path,{method,redirect:'error',headers:{'content-type':'application/json','OK-ACCESS-KEY':cfg.key,'OK-ACCESS-SIGN':sign,'OK-ACCESS-TIMESTAMP':timestamp,'OK-ACCESS-PASSPHRASE':cfg.passphrase},...(body?{body:raw}:{}),signal:AbortSignal.timeout(15000)});
    const result=await response.json() as {code:string;data:T[]};
    if(!response.ok||result.code!=='0'||!Array.isArray(result.data))throw Object.assign(new Error(`欧易接口请求失败，代码 ${String(result.code??response.status).replace(/[^\w-]/g,'').slice(0,40)}`),{code:'okx_error'});
    return result.data;
  }
  const prepare=async(amount:string,cfg:ProviderConfig)=>{
    const [currencies,balance]=await Promise.all([call<Record<string,unknown>>(cfg,'/api/v5/asset/currencies?ccy=USDT'),call<{availBal:string}>(cfg,'/api/v5/asset/balances?ccy=USDT')]);
    const chain=currencies.find(v=>v.chain===cfg.chain&&v.ccy==='USDT');
    if(!chain||chain.canWd!==true)throw new Error('当前 USDT 网络暂停提币或不支持');
    if(chain.needTag===true)throw new Error('当前实现不支持需要 Tag 的网络');
    if(chain.burningFeeRate&&Number(chain.burningFeeRate)!==0)throw new Error('当前实现不支持燃烧手续费币种');
    const min=decimalToMicro(String(chain.minWd));const max=decimalToMicro(String(chain.maxWd));
    if(BigInt(amount)<BigInt(min)||BigInt(amount)>BigInt(max))throw new Error('转账数量超出该网络提币限额');
    const precision=Number(chain.wdTickSz);if(!Number.isInteger(precision)||precision<0)throw new Error('网络精度不正确');
    if(precision<6&&BigInt(amount)%(10n**BigInt(6-precision))!==0n)throw new Error('转账数量超过该网络支持的小数位');
    const fee=decimalToMicro(String(chain.fee??chain.minFee));
    if(cfg.maxFeeUsdt&&BigInt(fee)>BigInt(decimalToMicro(cfg.maxFeeUsdt)))throw new Error('网络手续费超过配置上限');
    const available=decimalToMicro(balance[0]?.availBal??'0','floor');
    if(BigInt(available)<BigInt(amount)+BigInt(fee))throw new Error('欧易资金账户 USDT 余额不足');
    return {feeMicro:fee,availableMicro:available};
  };
  return {code:'okx',message:'欧易 USDT 链上提币与状态查询',ready:validConfig,prepareTransfer:prepare,
    async submitTransfer(input,cfg){
      const fresh=await prepare(input.amountMicro,{...cfg,chain:input.chain});
      if(fresh.feeMicro!==input.feeMicro)throw new Error('网络手续费已变化，请重新准备转账单');
      const body={ccy:'USDT',amt:microToDecimal(input.amountMicro),dest:'4',toAddr:input.toAddress,chain:input.chain,fee:microToDecimal(input.feeMicro),clientId:input.requestId.replaceAll('-',''),...(Object.keys(input.recipientInfo).length?{rcvrInfo:input.recipientInfo}:{})};
      const rows=await call<{wdId:string}>(cfg,'/api/v5/asset/withdrawal',body);
      return {withdrawalId:z.string().min(1).parse(rows[0]?.wdId)};
    },
    async queryTransfer(input,cfg){
      const query=new URLSearchParams({ccy:'USDT',...(input.withdrawalId?{wdId:input.withdrawalId}:{clientId:input.requestId.replaceAll('-','')})});
      const rows=await call<{wdId:string;clientId:string;state:string;txId:string;amt:string;chain:string;to:string;ccy:string}>(cfg,`/api/v5/asset/withdrawal-history?${query}`);
      const row=rows.find(v=>input.withdrawalId?v.wdId===input.withdrawalId:v.clientId===input.requestId.replaceAll('-',''));
      if(!row)return {found:false};
      if(row.ccy!=='USDT')throw new Error('提币记录币种不匹配');
      return {found:true,withdrawalId:row.wdId,status:row.state==='2'?'sent':['-1','-2','-3'].includes(row.state)?'failed':'processing',txId:row.txId||undefined,amountMicro:decimalToMicro(row.amt),chain:row.chain,toAddress:row.to};
    },
  };
}
