import { providerDomains, type ProviderDomain } from "@faka/shared";
import { z } from "zod";
import { pool } from "./db.js";
import { credit } from "./ledger.js";
import { adapterReady, asConfig, maskConfig, treasuryAdapter } from "./registry.js";

const switchSchema = z.object({
  domain: z.enum(providerDomains),
  code: z.string().min(1).max(40),
});

const configSchema = z.object({
  domain: z.enum(providerDomains),
  code: z.string().min(1).max(40),
  config: z.record(z.string()),
});

const inventorySchema = z.object({
  amountMicro: z.string().regex(/^-?\d+$/),
  reason: z.string().min(1).max(80),
});

const productSchema = z
  .object({
    priceCnyFen: z.number().int().positive().optional(),
    published: z.boolean().optional(),
    usdtMicro: z.string().regex(/^\d{1,18}$/).refine((v) => BigInt(v) > 0n).optional(),
  })
  .refine((body) => body.priceCnyFen !== undefined || body.published !== undefined || body.usdtMicro !== undefined);

function httpError(status: number, message: string, code: string) {
  return Object.assign(new Error(message), { status, code });
}

export async function adminOverview(permissions: string[]) {
  const see = (code: string) => permissions.includes("dashboard.view") || permissions.includes(code);
  const [balance, providers, orders, products] = await Promise.all([
    pool.query<{ available_micro: string; held_micro: string }>(
      "SELECT available_micro, held_micro FROM usdt_balance WHERE id = 1",
    ),
    pool.query("SELECT domain, code, name, enabled, is_default, config FROM providers ORDER BY domain, code"),
    pool.query(
      `SELECT o.order_no, o.status, o.issue_attempts, o.price_cny_fen, o.pay_provider, o.issuer_provider, o.created_at, p.name AS product_name
       FROM orders o JOIN products p ON p.id = o.product_id
       ORDER BY o.created_at DESC LIMIT 30`,
    ),
    pool.query("SELECT slug, name, price_cny_fen, usdt_micro, published FROM products ORDER BY name"),
  ]);
  return {
    balance: see("inventory.view") ? balance.rows[0] : null,
    providers: see("provider.view")
      ? providers.rows.map((row) => {
      const domain = row.domain as ProviderDomain;
      const ready = adapterReady(domain, row.code, row.config);
      const message = domain === "treasury" ? treasuryAdapter(row.code).message : ready ? "可切换" : "尚未接入或未填密钥";
      return { ...row, config: maskConfig(row.config), ready, message };
    })
      : [],
    orders: see("order.view") ? orders.rows : [],
    products: see("product.view") ? products.rows : [],
  };
}

export async function switchProvider(input: unknown) {
  const body = switchSchema.parse(input);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`provider:${body.domain}`]);
    const found = await client.query<{ enabled: boolean; config: unknown }>(
      `SELECT enabled, config FROM providers WHERE domain = $1 AND code = $2 FOR UPDATE`,
      [body.domain, body.code],
    );
    const row = found.rows[0];
    if (!row || !row.enabled) throw httpError(404, "厂家不存在或已停用", "not_found");
    if (!adapterReady(body.domain, body.code, row.config)) {
      throw httpError(409, "这家还不能作为当前厂家", "provider_not_ready");
    }
    await client.query("UPDATE providers SET is_default = false WHERE domain = $1", [body.domain]);
    await client.query("UPDATE providers SET is_default = true WHERE domain = $1 AND code = $2", [
      body.domain,
      body.code,
    ]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function saveProviderConfig(input: unknown) {
  const body = configSchema.parse(input);
  const current = await pool.query<{ config: unknown }>(
    "SELECT config FROM providers WHERE domain = $1 AND code = $2",
    [body.domain, body.code],
  );
  if (!current.rows[0]) throw httpError(404, "厂家不存在", "not_found");
  const previous = asConfig(current.rows[0].config);
  const next = { ...previous };
  for (const [key, value] of Object.entries(body.config)) {
    if (["key","secret","token","password","passphrase"].includes(key) && (value === "" || value === "已设置")) {
      continue;
    }
    next[key] = value;
  }
  await pool.query("UPDATE providers SET config = $3::jsonb WHERE domain = $1 AND code = $2", [
    body.domain,
    body.code,
    JSON.stringify(next),
  ]);
}

export async function adjustInventory(input: unknown) {
  const body = inventorySchema.parse(input);
  const amount = BigInt(body.amountMicro);
  if (amount === 0n) throw httpError(400, "数量不能为 0", "bad_request");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (amount > 0n) await credit(client, amount, body.reason);
    else await releaseAvailable(client, -amount);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  async function releaseAvailable(tx: typeof client, micro: bigint) {
    const updated = await tx.query(
      `UPDATE usdt_balance
       SET available_micro = available_micro - $1::bigint
       WHERE id = 1 AND available_micro >= $1::bigint
       RETURNING available_micro, held_micro`,
      [micro.toString()],
    );
    if (updated.rowCount !== 1) throw httpError(409, "可用库存不足", "insufficient_inventory");
    await tx.query(
      `INSERT INTO usdt_ledger (amount_micro, available_after, held_after, reason, ref_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        (-micro).toString(),
        updated.rows[0].available_micro,
        updated.rows[0].held_micro,
        body.reason,
        "00000000-0000-4000-8000-000000000000",
      ],
    );
  }
}

export async function updateProduct(slug: string, input: unknown) {
  const body = productSchema.parse(input);
  const result = await pool.query(
    `UPDATE products
     SET price_cny_fen = COALESCE($2, price_cny_fen),
         published = COALESCE($3, published),
         usdt_micro = COALESCE($4::bigint, usdt_micro)
     WHERE slug = $1`,
    [slug, body.priceCnyFen ?? null, body.published ?? null, body.usdtMicro ?? null],
  );
  if (result.rowCount !== 1) throw httpError(404, "商品不存在", "not_found");
  return body;
}
