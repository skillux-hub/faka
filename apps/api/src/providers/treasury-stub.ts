import { config } from '../config.js';
import { pool } from '../db.js';
import type { TreasuryAdapter } from './types.js';
export function createStubTreasury(): TreasuryAdapter {
  return {
    code:'stub',message:'模拟 USDT 转出与厂家到账',ready:()=>config.DEV_MOCK_PAY,
    async prepareTransfer(){return {feeMicro:'1000000',availableMicro:'10000000000'};},
    async submitTransfer(input){return {withdrawalId:`STUB-${input.requestId}`};},
    async queryTransfer(input){
      const row=(await pool.query('SELECT mock_sent FROM usdt_transfers WHERE id=$1',[input.requestId])).rows[0];
      if(!input.withdrawalId)return {found:false};
      return {found:true,withdrawalId:input.withdrawalId,status:row?.mock_sent?'sent':'processing',txId:row?.mock_sent?`mock-tx-${input.requestId}`:undefined,amountMicro:input.amountMicro,chain:input.chain,toAddress:input.toAddress};
    },
  };
}
