import { createHash } from "node:crypto";
import { z } from "zod";
import { pool } from "./db.js";
import { httpError } from "./access.js";
import { asConfig, issuerAdapter } from "./registry.js";

const decimal = z.string().regex(/^-?\d+(\.\d{1,18})?$/);
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable();
const overview = z.object({
  balances: z.array(z.object({ asset: z.string().max(12), available: decimal, frozen: decimal.nullable(), source: z.string().max(60) })).max(100),
  totalCards: count, activeCards: count, remainingQuota: count, cardLimit: count,
  warnings: z.array(z.string().max(300)).max(30), fetchedAt: z.string().datetime(),
});

export function issuerConfigHash(raw: unknown) {
  const cfg = asConfig(raw);
  return createHash("sha256").update(JSON.stringify(Object.fromEntries(Object.keys(cfg).sort().map((key) => [key, cfg[key]])))).digest("hex");
}

export async function issuerStats(code: string) {
  const provider = (await pool.query("SELECT config FROM providers WHERE domain = 'issuer' AND code = $1", [code])).rows[0];
  if (!provider) throw httpError(404, "厂家不存在", "not_found");
  const [stock, snapshot] = await Promise.all([
    pool.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'available')::int AS available,
      count(*) FILTER (WHERE status = 'sold')::int AS sold FROM virtual_cards WHERE provider = $1`, [code]),
    pool.query("SELECT * FROM issuer_snapshots WHERE provider = $1 AND config_hash = $2", [code, issuerConfigHash(provider.config)]),
  ]);
  const row = snapshot.rows[0];
  return { local: stock.rows[0], upstream: row?.data ?? null, syncedAt: row?.synced_at ?? null,
    attemptedAt: row?.attempted_at ?? null, error: row?.error ?? null };
}

export async function syncIssuerStats(code: string) {
  const tx = await pool.connect();
  let locked = false;
  try {
    locked = (await tx.query("SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked", [`issuer-query:${code}`])).rows[0].locked;
    if (!locked) throw httpError(409, "厂家数据正在同步，请稍后刷新", "sync_busy");
    const row = (await tx.query("SELECT config, enabled FROM providers WHERE domain = 'issuer' AND code = $1", [code])).rows[0];
    if (!row) throw httpError(404, "厂家不存在", "not_found");
    if (!row.enabled) throw httpError(409, "厂家已停用", "provider_disabled");
    const cfg = asConfig(row.config);
    const adapter = issuerAdapter(code);
    if (!adapter.getOverview || !adapter.queryReady?.(cfg)) throw httpError(409, "请先配置厂家的查询凭证", "query_not_ready");
    const hash = issuerConfigHash(row.config);
    let data = null;
    let error: string | null = null;
    try { data = overview.parse(await adapter.getOverview(cfg)); }
    catch { error = "同步失败，请检查厂家凭证、权限、配置或网络；之前的数据未更新"; }
    await tx.query("BEGIN");
    const current = (await tx.query("SELECT config FROM providers WHERE domain = 'issuer' AND code = $1 FOR UPDATE", [code])).rows[0];
    if (!current || issuerConfigHash(current.config) !== hash) throw httpError(409, "配置已变化，请重新同步", "config_changed");
    await tx.query(`INSERT INTO issuer_snapshots (provider, config_hash, data, synced_at, error)
      VALUES ($1,$2,$3::jsonb,CASE WHEN $3::jsonb IS NOT NULL THEN now() ELSE NULL END,$4)
      ON CONFLICT (provider) DO UPDATE SET config_hash = EXCLUDED.config_hash,
      data = CASE WHEN EXCLUDED.data IS NOT NULL THEN EXCLUDED.data WHEN issuer_snapshots.config_hash = EXCLUDED.config_hash THEN issuer_snapshots.data ELSE NULL END,
      synced_at = CASE WHEN EXCLUDED.data IS NOT NULL THEN EXCLUDED.synced_at WHEN issuer_snapshots.config_hash = EXCLUDED.config_hash THEN issuer_snapshots.synced_at ELSE NULL END,
      attempted_at = now(), error = EXCLUDED.error`, [code, hash, data ? JSON.stringify(data) : null, error]);
    await tx.query("COMMIT");
    return issuerStats(code);
  } catch (error) { await tx.query("ROLLBACK"); throw error; }
  finally {
    if (locked) await tx.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [`issuer-query:${code}`]);
    tx.release();
  }
}
