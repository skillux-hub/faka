import { randomUUID } from "node:crypto";
import { z } from "zod";
import { httpError } from "./access.js";
import { cardKey } from "./config.js";
import { encryptCard } from "./crypto.js";
import { pool } from "./db.js";
import { consume, release, reserve } from "./ledger.js";
import { adapterReady, asConfig, issuerAdapter } from "./registry.js";

const purchaseSchema = z.object({ slug: z.string().min(1).max(80), quantity: z.number().int().min(1).max(100), requestId: z.string().uuid() });
const settingsSchema = z.object({ autoBuy: z.boolean(), minStock: z.number().int().min(0).max(99), targetStock: z.number().int().min(1).max(100) }).refine((v) => v.targetStock > v.minStock);

export async function cardStockOverview() {
  const [products, cards, purchases] = await Promise.all([
    pool.query(`SELECT p.slug, p.name, p.usdt_micro AS "costMicro", s.auto_buy AS "autoBuy", s.min_stock AS "minStock", s.target_stock AS "targetStock",
      (SELECT count(*)::int FROM virtual_cards c WHERE c.product_id = p.id AND c.status = 'available') AS available,
      (SELECT count(*)::int FROM virtual_cards c WHERE c.product_id = p.id AND c.status = 'sold') AS sold,
      (SELECT count(*)::int FROM card_purchases b WHERE b.product_id = p.id AND b.status IN ('pending', 'processing', 'review')) AS purchasing
      FROM products p JOIN card_stock_settings s ON s.product_id = p.id ORDER BY p.name`),
    pool.query(`SELECT c.id, p.name AS "productName", c.provider, c.last_four AS "lastFour", c.status, o.order_no AS "orderNo", c.created_at AS "createdAt"
      FROM virtual_cards c JOIN products p ON p.id = c.product_id LEFT JOIN orders o ON o.id = c.order_id ORDER BY c.created_at DESC LIMIT 100`),
    pool.query(`SELECT b.id, p.name AS "productName", b.provider, b.cost_micro AS "costMicro", b.status, b.attempts, b.note, b.created_at AS "createdAt"
      FROM card_purchases b JOIN products p ON p.id = b.product_id ORDER BY b.created_at DESC LIMIT 100`),
  ]);
  return { products: products.rows, cards: cards.rows, purchases: purchases.rows };
}

export async function saveCardStockSettings(slug: string, input: unknown) {
  const body = settingsSchema.parse(input);
  const result = await pool.query(`UPDATE card_stock_settings SET auto_buy = $2, min_stock = $3, target_stock = $4
    WHERE product_id = (SELECT id FROM products WHERE slug = $1)`, [slug, body.autoBuy, body.minStock, body.targetStock]);
  if (!result.rowCount) throw httpError(404, "商品不存在", "not_found");
}

export async function createCardPurchases(input: unknown, automatic = false) {
  const body = purchaseSchema.parse(input);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`purchase-request:${body.requestId}`]);
    const product = (await client.query(`SELECT p.*, s.auto_buy, s.min_stock, s.target_stock FROM products p
      JOIN card_stock_settings s ON s.product_id = p.id WHERE p.slug = $1 FOR UPDATE OF s`, [body.slug])).rows[0];
    if (!product) throw httpError(404, "商品不存在", "not_found");
    const existing = await client.query("SELECT id, product_id FROM card_purchases WHERE request_id = $1", [body.requestId]);
    if (existing.rowCount) {
      if (existing.rowCount !== body.quantity || existing.rows.some((v) => v.product_id !== product.id)) throw httpError(409, "采购请求号已使用", "request_mismatch");
      await client.query("COMMIT");
      return { ids: existing.rows.map((v) => v.id) };
    }
    let quantity = body.quantity;
    if (automatic) {
      const counts = (await client.query(`SELECT
        (SELECT count(*)::int FROM virtual_cards WHERE product_id = $1 AND status = 'available') AS available,
        (SELECT count(*)::int FROM card_purchases WHERE product_id = $1 AND status IN ('pending', 'processing', 'review')) AS buying`, [product.id])).rows[0];
      if (!product.auto_buy || !product.published || counts.available + counts.buying >= product.min_stock) {
        await client.query("COMMIT"); return { ids: [] };
      }
      quantity = product.target_stock - counts.available - counts.buying;
    }
    const provider = (await client.query("SELECT code, config FROM providers WHERE domain = 'issuer' AND is_default AND enabled")).rows[0];
    if (!provider || !adapterReady("issuer", provider.code, provider.config)) throw httpError(409, "采购厂家未就绪", "provider_not_ready");
    const ids: string[] = [];
    for (let i = 0; i < quantity; i++) {
      const id = randomUUID();
      await reserve(client, BigInt(product.usdt_micro), id);
      await client.query(`INSERT INTO card_purchases (id, request_id, product_id, provider, cost_micro, status)
        VALUES ($1, $2, $3, $4, $5, 'pending')`, [id, body.requestId, product.id, provider.code, product.usdt_micro]);
      ids.push(id);
    }
    await client.query("COMMIT");
    return { ids };
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

export async function processCardPurchase(id: string) {
  const client = await pool.connect();
  let locked = false;
  try {
    locked = (await client.query("SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked", [`purchase:${id}`])).rows[0].locked;
    if (!locked) return;
    const purchase = (await client.query(`SELECT b.*, p.slug FROM card_purchases b JOIN products p ON p.id = b.product_id WHERE b.id = $1`, [id])).rows[0];
    if (!purchase || !['pending', 'processing'].includes(purchase.status) || purchase.attempts >= 3) return;
    const attempts = purchase.attempts + 1;
    await client.query("UPDATE card_purchases SET status = 'processing', attempts = $2, updated_at = now() WHERE id = $1", [id, attempts]);
    const provider = (await client.query("SELECT config FROM providers WHERE domain = 'issuer' AND code = $1", [purchase.provider])).rows[0];
    let card;
    try {
      card = await issuerAdapter(purchase.provider).issue({ orderNo: `BUY-${id}`, productSlug: purchase.slug, usdtMicro: BigInt(purchase.cost_micro) }, asConfig(provider?.config));
      z.object({ cardId: z.string().min(1), pan: z.string().regex(/^\d{12,19}$/), exp: z.string().min(1), cvv: z.string().regex(/^\d{3,4}$/), holder: z.string(), test: z.boolean() }).parse(card);
    } catch (error) {
      const definite = (error as { safeToRefund?: boolean }).safeToRefund === true;
      await client.query("BEGIN");
      if (attempts >= 3 && definite) await release(client, BigInt(purchase.cost_micro), id, "card_purchase_failed");
      await client.query("UPDATE card_purchases SET status = $2, note = $3, updated_at = now() WHERE id = $1", [id, attempts < 3 ? 'pending' : definite ? 'failed' : 'review', definite ? '厂家确认未扣款、未开卡' : '采购结果不明确，请核对上游']);
      await client.query("COMMIT");
      return;
    }
    const encrypted = encryptCard({ pan: card.pan, exp: card.exp, cvv: card.cvv, holder: card.holder, test: card.test }, cardKey);
    await client.query("BEGIN");
    await client.query(`INSERT INTO virtual_cards (id, product_id, purchase_id, provider, provider_card_id, last_four, card_ciphertext, card_iv, card_tag)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [randomUUID(), purchase.product_id, id, purchase.provider, card.cardId, card.pan.slice(-4), encrypted.ciphertext, encrypted.iv, encrypted.tag]);
    await consume(client, BigInt(purchase.cost_micro), id);
    await client.query("UPDATE card_purchases SET status = 'completed', note = NULL, updated_at = now() WHERE id = $1", [id]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    // Remote success with a local write failure must retain funds for reconciliation.
    await client.query("UPDATE card_purchases SET status = 'review', note = '入库异常，请核对上游与库存', updated_at = now() WHERE id = $1 AND status = 'processing'", [id]);
    throw error;
  } finally {
    if (locked) await client.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [`purchase:${id}`]);
    client.release();
  }
}

export async function runCardPurchases() {
  const products = await pool.query("SELECT p.slug FROM products p JOIN card_stock_settings s ON s.product_id = p.id WHERE s.auto_buy AND p.published");
  for (const product of products.rows) {
    try { await createCardPurchases({ slug: product.slug, quantity: 1, requestId: randomUUID() }, true); }
    catch (error) { console.error("Automatic card purchase unavailable", (error as { code?: string }).code ?? 'internal'); }
  }
  const pending = await pool.query("SELECT id FROM card_purchases WHERE status IN ('pending', 'processing') AND attempts < 3 ORDER BY created_at LIMIT 100");
  for (const purchase of pending.rows) await processCardPurchase(purchase.id).catch(() => console.error("Card purchase requires reconciliation"));
  await pool.query("UPDATE card_purchases SET status = 'review', note = '采购任务中断，请核对上游' WHERE status = 'processing' AND attempts >= 3 AND updated_at < now() - interval '5 minutes'");
}
