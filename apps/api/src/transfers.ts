import { createHash,randomUUID } from 'node:crypto';
import { z } from 'zod';
import { pool } from './db.js';
import { config } from './config.js';
import { httpError } from './access.js';
import { adapterReady,asConfig,treasuryAdapter,issuerAdapter } from './registry.js';
import type { TransferRequest } from './providers/types.js';
const micro=z.string().regex(/^\d{1,18}$/);const positive=micro.refine(v=>BigInt(v)>0n);
const fingerprint=(provider:string,cfg:Record<string,string>)=>createHash('sha256').update(provider==='stub'?'stub':cfg.key??'').digest('hex');
const request=(row:Record<string,any>):TransferRequest=>({requestId:row.id,amountMicro:row.amount_micro,feeMicro:row.fee_micro,chain:row.chain,toAddress:row.to_address,recipientInfo:row.recipient_info});
async function source(row:Record<string,any>){
  const cfg=asConfig((await pool.query("SELECT config FROM providers WHERE domain='treasury' AND code=$1",[row.provider])).rows[0]?.config);
  if(fingerprint(row.provider,cfg)!==row.source_key_hash)throw httpError(409,'转出账户密钥已变化，请核对原账户转账','source_changed');
  if(row.provider==='stub'&&!config.DEV_MOCK_PAY)throw httpError(409,'模拟转账未启用','mock_disabled');
  return cfg;
}
export async function treasuryOverview(){
  const [settings,transfers,ledger,providers]=await Promise.all([
    pool.query('SELECT threshold_micro AS "thresholdMicro",target_micro AS "targetMicro",auto_enabled AS "autoEnabled" FROM treasury_settings WHERE id=1'),
    pool.query(`SELECT id,provider,issuer_provider AS "issuerProvider",amount_micro::text AS "amountMicro",fee_micro::text AS "feeMicro",chain,to_address AS "toAddress",status,withdrawal_id AS "withdrawalId",tx_id AS "txId",supplier_receipt AS receipt,note,created_at AS "createdAt" FROM usdt_transfers ORDER BY created_at DESC LIMIT 30`),
    pool.query('SELECT id,amount_micro AS "amountMicro",available_after AS "availableAfter",held_after AS "heldAfter",reason,created_at AS "createdAt" FROM usdt_ledger ORDER BY id DESC LIMIT 30'),
    pool.query("SELECT code,name,config FROM providers WHERE domain='treasury' AND enabled ORDER BY is_default DESC,code"),
  ]);
  return {settings:settings.rows[0],transfers:transfers.rows,ledger:ledger.rows,providers:providers.rows.filter(p=>adapterReady('treasury',p.code,p.config)).map(p=>({code:p.code,name:p.name}))};
}
export async function transferDetails(id:string){z.string().uuid().parse(id);const row=(await pool.query(`SELECT id,provider,issuer_provider AS "issuerProvider",amount_micro::text AS "amountMicro",fee_micro::text AS "feeMicro",chain,to_address AS "toAddress",status,withdrawal_id AS "withdrawalId",tx_id AS "txId",supplier_receipt AS receipt,note FROM usdt_transfers WHERE id=$1`,[id])).rows[0];if(!row)throw httpError(404,'转账单不存在','not_found');return row;}
export async function createTransfer(input:unknown){
  const body=z.object({requestId:z.string().uuid(),provider:z.string().min(1).max(40),amountMicro:positive}).parse(input);
  const tx=await pool.connect();
  try{
    await tx.query('BEGIN');await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`transfer-create:${body.requestId}`]);
    const existing=(await tx.query('SELECT provider,amount_micro FROM usdt_transfers WHERE id=$1',[body.requestId])).rows[0];
    if(existing){if(existing.provider!==body.provider||BigInt(existing.amount_micro)!==BigInt(body.amountMicro))throw httpError(409,'请求号已用于其他转账','request_mismatch');await tx.query('COMMIT');return transferDetails(body.requestId);}
    const row=(await tx.query("SELECT config,enabled FROM providers WHERE domain='treasury' AND code=$1",[body.provider])).rows[0];
    const adapter=treasuryAdapter(body.provider);
    if(!row?.enabled||!adapterReady('treasury',body.provider,row.config)||!adapter.prepareTransfer||!adapter.submitTransfer||!adapter.queryTransfer)throw httpError(409,'转出账户未配置或未接入','provider_not_ready');
    const cfg=asConfig(row.config);z.string().min(1).max(80).parse(cfg.chain);z.string().min(6).max(200).parse(cfg.toAddress);
    const issuer=(await tx.query("SELECT code FROM providers WHERE domain='issuer' AND code=$1 AND enabled",[cfg.recipientIssuer])).rows[0];
    if(!issuer)throw httpError(409,'收款厂家未配置或已停用','recipient_not_ready');
    const recipientInfo=z.record(z.string()).parse(cfg.recipientInfo?JSON.parse(cfg.recipientInfo):{});
    const quote=await adapter.prepareTransfer(body.amountMicro,cfg);micro.parse(quote.feeMicro);micro.parse(quote.availableMicro);
    if(BigInt(quote.availableMicro)<BigInt(body.amountMicro)+BigInt(quote.feeMicro))throw httpError(409,'转出账户余额不足','insufficient_source');
    await tx.query(`INSERT INTO usdt_transfers(id,provider,issuer_provider,amount_micro,fee_micro,chain,to_address,recipient_info,source_key_hash,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'draft')`,[body.requestId,body.provider,issuer.code,body.amountMicro,quote.feeMicro,cfg.chain,cfg.toAddress,JSON.stringify(recipientInfo),fingerprint(body.provider,cfg)]);
    await tx.query('COMMIT');return transferDetails(body.requestId);
  }catch(e){await tx.query('ROLLBACK');if((e as {code?:string}).code==='23505')throw httpError(409,'已有进行中的转账，请先处理','active_transfer');throw e;}finally{tx.release();}
}
export async function submitTransfer(id:string){
  z.string().uuid().parse(id);const tx=await pool.connect();let locked=false;
  try{
    await tx.query('SELECT pg_advisory_lock(hashtextextended($1,0))',[`transfer:${id}`]);locked=true;
    const row=(await tx.query('SELECT * FROM usdt_transfers WHERE id=$1',[id])).rows[0];if(!row)throw httpError(404,'转账单不存在','not_found');
    if(row.status!=='draft')return transferDetails(id);
    const cfg=await source(row);const provider=(await tx.query("SELECT enabled FROM providers WHERE domain='treasury' AND code=$1",[row.provider])).rows[0];
    if(!provider?.enabled||!adapterReady('treasury',row.provider,cfg))throw httpError(409,'转出账户已停用或未就绪','provider_not_ready');
    // Persist intent before the remote withdrawal. Unknown outcomes are queried, never resubmitted.
    const claimed=await tx.query("UPDATE usdt_transfers SET status='submitting',submitted_at=now() WHERE id=$1 AND status='draft' RETURNING id",[id]);
    if(!claimed.rowCount)return transferDetails(id);
    try{
      const result=await treasuryAdapter(row.provider).submitTransfer!(request(row),cfg);z.string().min(1).max(160).parse(result.withdrawalId);
      await tx.query("UPDATE usdt_transfers SET status='processing',withdrawal_id=$2,note=NULL WHERE id=$1",[id,result.withdrawalId]);
    }catch{
      await tx.query("UPDATE usdt_transfers SET status='review',note='转出结果不明确，查询原转账；禁止重复提交' WHERE id=$1",[id]);
    }
    return transferDetails(id);
  }finally{if(locked)await tx.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[`transfer:${id}`]);tx.release();}
}
export async function syncTransfer(id:string){
  z.string().uuid().parse(id);const tx=await pool.connect();let locked=false;
  try{
    locked=(await tx.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked',[`transfer:${id}`])).rows[0].locked;if(!locked)return;
    const row=(await tx.query('SELECT * FROM usdt_transfers WHERE id=$1',[id])).rows[0];if(!row||['draft','completed','cancelled','failed'].includes(row.status))return;
    const cfg=await source(row);const state=await treasuryAdapter(row.provider).queryTransfer!({...request(row),withdrawalId:row.withdrawal_id??undefined},cfg);
    if(!state.found){await tx.query("UPDATE usdt_transfers SET status='review',note='暂未找到原转账记录，请继续核对；不会自动重转' WHERE id=$1",[id]);return;}
    if((row.withdrawal_id&&state.withdrawalId!==row.withdrawal_id)||state.chain!==row.chain||state.toAddress!==row.to_address||!state.amountMicro||BigInt(state.amountMicro)!==BigInt(row.amount_micro)){
      await tx.query("UPDATE usdt_transfers SET status='review',note='转账记录与金额、链或收款地址不匹配' WHERE id=$1",[id]);return;
    }
    z.string().min(1).parse(state.withdrawalId);z.enum(['processing','sent','failed']).parse(state.status);
    if(state.status==='sent'&&!state.txId)throw new Error('转账成功但缺少交易哈希');
    await tx.query('UPDATE usdt_transfers SET status=$2,withdrawal_id=$3,tx_id=COALESCE($4,tx_id),note=NULL WHERE id=$1',[id,state.status==='sent'?'awaiting_credit':state.status,state.withdrawalId,state.txId??null]);
    if(state.status!=='sent')return;
    if(row.provider==='stub'){
      if(row.mock_received)await creditTransfer(tx,id,`mock-supplier-${id}`,row.amount_micro);
    }else{
      const issuer=issuerAdapter(row.issuer_provider);
      if(issuer.queryFunding){
        const issuerCfg=asConfig((await tx.query("SELECT config FROM providers WHERE domain='issuer' AND code=$1",[row.issuer_provider])).rows[0]?.config);
        const deposit=await issuer.queryFunding({txId:state.txId!,chain:row.chain,toAddress:row.to_address},issuerCfg);
        if(deposit.received){const amount=positive.parse(deposit.amountMicro);if(BigInt(amount)!==BigInt(row.amount_micro))throw httpError(409,'厂家到账金额不匹配','deposit_mismatch');await creditTransfer(tx,id,z.string().trim().min(1).max(200).parse(deposit.receipt),amount);}
      }
    }
  }catch(e){await tx.query('ROLLBACK');await tx.query("UPDATE usdt_transfers SET note='转账或厂家到账查询失败，请核对后重查；余额未增加' WHERE id=$1 AND status NOT IN ('completed','failed','cancelled')",[id]);throw e;}
  finally{if(locked)await tx.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[`transfer:${id}`]);tx.release();}
}
async function creditTransfer(tx:{query:typeof pool.query},id:string,receipt:string,amount:string){
  await tx.query('BEGIN');const row=(await tx.query('SELECT status,amount_micro,supplier_receipt FROM usdt_transfers WHERE id=$1 FOR UPDATE',[id])).rows[0];
  if(!row)throw httpError(404,'转账单不存在','not_found');
  if(row.status==='completed'){if(row.supplier_receipt!==receipt||BigInt(row.amount_micro)!==BigInt(amount))throw httpError(409,'到账确认信息不一致','receipt_mismatch');await tx.query('COMMIT');return;}
  if(row.status!=='awaiting_credit'||BigInt(row.amount_micro)!==BigInt(amount))throw httpError(409,'转账尚未成功或到账金额不匹配','bad_status');
  await tx.query("UPDATE usdt_transfers SET status='completed',supplier_receipt=$2,completed_at=now(),note=NULL WHERE id=$1",[id,receipt]);
  const balance=(await tx.query('UPDATE usdt_balance SET available_micro=available_micro+$1::bigint WHERE id=1 RETURNING available_micro,held_micro',[amount])).rows[0];
  await tx.query("INSERT INTO usdt_ledger(amount_micro,available_after,held_after,reason,ref_id) VALUES($1,$2,$3,'supplier_funding',$4)",[amount,balance.available_micro,balance.held_micro,id]);await tx.query('COMMIT');
}
export async function confirmTransfer(id:string,input:unknown){
  const body=z.object({receipt:z.string().trim().min(1).max(200),amountMicro:positive,verified:z.literal(true)}).parse(input);
  await syncTransfer(id);const tx=await pool.connect();let locked=false;try{await tx.query('SELECT pg_advisory_lock(hashtextextended($1,0))',[`transfer:${id}`]);locked=true;await creditTransfer(tx,id,body.receipt,body.amountMicro);}catch(e){await tx.query('ROLLBACK');throw e;}finally{if(locked)await tx.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[`transfer:${id}`]);tx.release();}return transferDetails(id);
}
export async function cancelTransfer(id:string){z.string().uuid().parse(id);const result=await pool.query("UPDATE usdt_transfers SET status='cancelled' WHERE id=$1 AND status='draft' RETURNING id",[id]);if(!result.rowCount)throw httpError(409,'仅待确认的转账单可取消','bad_status');return transferDetails(id);}
export async function mockTransfer(id:string,input:unknown){
  if(!config.DEV_MOCK_PAY)throw httpError(404,'未开放','not_found');const body=z.object({action:z.enum(['sent','received'])}).parse(input);z.string().uuid().parse(id);
  const result=await pool.query(body.action==='sent'?"UPDATE usdt_transfers SET mock_sent=true WHERE id=$1 AND provider='stub' AND status='processing' RETURNING id":"UPDATE usdt_transfers SET mock_received=true WHERE id=$1 AND provider='stub' AND mock_sent AND status IN ('awaiting_credit','completed') RETURNING id",[id]);
  if(!result.rowCount)throw httpError(409,'模拟转账状态不允许此操作','bad_status');await syncTransfer(id);return transferDetails(id);
}
export async function recoverTransfers(){const rows=(await pool.query("SELECT id FROM usdt_transfers WHERE status IN ('submitting','processing','awaiting_credit','review') ORDER BY created_at LIMIT 30")).rows;for(const row of rows){try{await syncTransfer(row.id);}catch{}}}
export async function checkReplenishment(){
  const row=(await pool.query(`SELECT p.code,p.config,(s.target_micro-b.available_micro)::text AS amount FROM usdt_balance b JOIN treasury_settings s ON s.id=b.id JOIN providers p ON p.domain='treasury' AND p.is_default AND p.enabled WHERE s.auto_enabled AND b.available_micro<s.threshold_micro AND NOT EXISTS(SELECT 1 FROM usdt_transfers WHERE status IN ('draft','submitting','processing','awaiting_credit','review'))`)).rows[0];
  if(!row||!adapterReady('treasury',row.code,row.config))return;try{await createTransfer({requestId:randomUUID(),provider:row.code,amountMicro:row.amount});}catch(e){if((e as {code?:string}).code!=='active_transfer')throw e;}
}
export async function saveTreasurySettings(input:unknown){const body=z.object({thresholdMicro:micro,targetMicro:positive,autoEnabled:z.boolean()}).refine(v=>BigInt(v.targetMicro)>BigInt(v.thresholdMicro)).parse(input);await pool.query('UPDATE treasury_settings SET threshold_micro=$1,target_micro=$2,auto_enabled=$3 WHERE id=1',[body.thresholdMicro,body.targetMicro,body.autoEnabled]);await checkReplenishment();}
