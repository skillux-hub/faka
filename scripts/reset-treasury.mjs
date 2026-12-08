import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {config} from 'dotenv';
config({quiet:true});
const target=new URL(process.env.DATABASE_URL);
if(!['127.0.0.1','localhost'].includes(target.hostname)||target.pathname!=='/faka'||process.env.DEV_MOCK_PAY!=='true')throw new Error('Reset is restricted to the local faka development database');
const client=new pg.Client({connectionString:process.env.DATABASE_URL});
await client.connect();
try{
 await client.query('BEGIN');
 await client.query('DELETE FROM usdt_ledger WHERE reason IN ($1,$2)',['replenishment','supplier_funding']);
 await client.query('DROP TABLE IF EXISTS replenishments');
 await client.query('DROP TABLE IF EXISTS usdt_transfers');
 await client.query(await readFile('apps/api/src/sql/treasury_schema.sql','utf8'));
 await client.query('ALTER TABLE treasury_settings ADD COLUMN IF NOT EXISTS auto_enabled boolean NOT NULL DEFAULT false');
 await client.query('UPDATE treasury_settings SET auto_enabled=false');
 await client.query("DELETE FROM providers WHERE domain='treasury' AND code='manual'");
 const stub={chain:'USDT-TRC20',toAddress:'MOCK-SUPPLIER-ADDRESS',recipientIssuer:'stub'};
 await client.query("INSERT INTO providers(domain,code,name,config,is_default) VALUES('treasury','stub','模拟 USDT 转账',$1,false) ON CONFLICT(domain,code) DO UPDATE SET name=EXCLUDED.name,config=EXCLUDED.config",[JSON.stringify(stub)]);
 await client.query("UPDATE providers SET config=$1::jsonb || config WHERE domain='treasury' AND code='okx'",[JSON.stringify({apiBase:'https://www.okx.com',key:'',secret:'',passphrase:'',chain:'USDT-TRC20',toAddress:'',recipientIssuer:'',maxFeeUsdt:'5',recipientInfo:''})]);
 await client.query("UPDATE providers SET is_default=true WHERE domain='treasury' AND code='stub' AND NOT EXISTS(SELECT 1 FROM providers WHERE domain='treasury' AND is_default)");
 await client.query("INSERT INTO schema_migrations(id) VALUES('treasury_schema') ON CONFLICT DO NOTHING");
 await client.query("DELETE FROM schema_migrations WHERE id='009_recharge_api'");
 await client.query('COMMIT');console.log('Development treasury reset to USDT transfers. Old recharge records and related ledger entries removed; other business data retained.');
}catch(e){await client.query('ROLLBACK');throw e;}finally{await client.end();}
