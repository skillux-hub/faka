import { providerDomains } from "@faka/shared";
import { z } from "zod";
import { pool } from "./db.js";
import { httpError } from "./access.js";
import { adapterReady, maskConfig, issuerAdapter, asConfig } from "./registry.js";

export async function listProviders(domain: unknown) {
  const selected = z.enum(providerDomains).parse(domain);
  const result = await pool.query("SELECT domain, code, name, enabled, is_default, config FROM providers WHERE domain = $1 ORDER BY is_default DESC, code", [selected]);
  return result.rows.map((p) => ({ ...p, config: maskConfig(p.config), ready: adapterReady(selected, p.code, p.config),
    queryReady: selected === 'issuer' && Boolean(issuerAdapter(p.code).queryReady?.(asConfig(p.config))),
    querySupported: selected === 'issuer' && Boolean(issuerAdapter(p.code).getOverview) }));
}

export async function updateProvider(input: unknown) {
  const body = z.object({ domain: z.enum(providerDomains), code: z.string().min(1).max(40), name: z.string().trim().min(1).max(80), enabled: z.boolean() }).parse(input);
  const tx = await pool.connect();
  try {
    await tx.query("BEGIN");
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`provider:${body.domain}`]);
    const row = (await tx.query("SELECT is_default FROM providers WHERE domain = $1 AND code = $2 FOR UPDATE", [body.domain, body.code])).rows[0];
    if (!row) throw httpError(404, "厂家不存在", "not_found");
    if (row.is_default && !body.enabled) throw httpError(409, "请先切换默认厂家，再停用此厂家", "default_provider");
    await tx.query("UPDATE providers SET name = $3, enabled = $4 WHERE domain = $1 AND code = $2", [body.domain, body.code, body.name, body.enabled]);
    await tx.query("COMMIT");
  } catch (error) { await tx.query("ROLLBACK"); throw error; }
  finally { tx.release(); }
}

const querySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  q: z.string().trim().max(100).default(""),
  provider: z.string().max(40).default(""),
  kind: z.string().max(40).default(""),
});

export async function paymentLedger(input: unknown) {
  const q = querySchema.extend({ kind: z.enum(["", "payment", "refund"]).default("") }).parse(input);
  // Refunds are recorded only after the payment adapter confirms completion.
  const source = `WITH entries AS (
    SELECT o.id::text || ':payment' AS id, o.order_no, o.pay_trade_no AS trade_no, o.pay_provider AS provider,
      p.name AS product, o.status, 'payment' AS kind, o.price_cny_fen::bigint AS amount, o.paid_at AS created_at
    FROM orders o JOIN products p ON p.id = o.product_id WHERE o.paid_at IS NOT NULL
    UNION ALL
    SELECT o.id::text || ':refund', o.order_no, o.pay_trade_no, o.pay_provider, p.name, o.status,
      'refund', -o.price_cny_fen::bigint, e.refunded_at
    FROM orders o JOIN products p ON p.id = o.product_id
    JOIN (SELECT order_id, max(created_at) AS refunded_at FROM order_events WHERE to_status = 'refunded' GROUP BY order_id) e ON e.order_id = o.id
    WHERE o.status = 'refunded'
  ), filtered AS (SELECT * FROM entries WHERE ($1 = '' OR position(lower($1) in lower(order_no || ' ' || COALESCE(trade_no, ''))) > 0)
    AND ($2 = '' OR provider = $2) AND ($3 = '' OR kind = $3))`;
  const params = [q.q, q.provider, q.kind];
  const [rows, summary] = await Promise.all([
    pool.query(`${source} SELECT * FROM filtered ORDER BY created_at DESC, id DESC LIMIT 30 OFFSET $4`, [...params, (q.page - 1) * 30]),
    pool.query(`${source} SELECT count(*)::int AS total, COALESCE(sum(amount) FILTER (WHERE kind = 'payment'),0)::text AS received, COALESCE(-sum(amount) FILTER (WHERE kind = 'refund'),0)::text AS refunded FROM filtered`, params),
  ]);
  return { items: rows.rows, ...summary.rows[0], page: q.page };
}

export async function usdtLedger(input: unknown) {
  const q = querySchema.parse(input);
  const source = `WITH entries AS (SELECT l.*, COALESCE(r.provider, b.provider, o.issuer_provider, '') AS provider,
    COALESCE(r.supplier_receipt, r.tx_id, o.order_no, l.ref_id::text, '') AS reference
    FROM usdt_ledger l LEFT JOIN usdt_transfers r ON r.id = l.ref_id
    LEFT JOIN card_purchases b ON b.id = l.ref_id LEFT JOIN orders o ON o.id = l.ref_id),
    filtered AS (SELECT * FROM entries WHERE ($1 = '' OR position(lower($1) in lower(reference || ' ' || reason)) > 0)
      AND ($2 = '' OR provider = $2) AND ($3 = '' OR reason = $3))`;
  const params = [q.q, q.provider, q.kind];
  const [rows, count] = await Promise.all([
    pool.query(`${source} SELECT id::text, amount_micro AS amount, available_after, held_after, reason, provider, reference, created_at FROM filtered ORDER BY id DESC LIMIT 30 OFFSET $4`, [...params, (q.page - 1) * 30]),
    pool.query(`${source} SELECT count(*)::int AS total FROM filtered`, params),
  ]);
  return { items: rows.rows, total: count.rows[0].total, page: q.page };
}
