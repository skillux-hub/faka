import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { pool } from "./db.js";
import { checkPassphrase, hashPassphrase } from "./crypto.js";
import { httpError } from "./access.js";

const credentials = z.object({ username: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{2,31}$/), password: z.string().min(6).max(128) });
const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
const dummy = hashPassphrase("not-a-password");
const attempts = new Map<string, { count: number; expires: number }>();

export function checkCustomerRate(ip: string) {
  const now = Date.now();
  for (const [key, value] of attempts) if (value.expires < now) attempts.delete(key);
  const entry = attempts.get(ip) ?? { count: 0, expires: now + 600000 };
  entry.count++; attempts.set(ip, entry);
  if (entry.count > 20) throw httpError(429, "尝试过于频繁，请稍后再试", "rate_limited");
}

async function session(customerId: string) {
  const token = randomBytes(32).toString("hex");
  await pool.query("DELETE FROM customer_sessions WHERE expires_at < now()");
  await pool.query("INSERT INTO customer_sessions VALUES ($1, $2, now() + interval '7 days')", [tokenHash(token), customerId]);
  return token;
}
export async function registerCustomer(input: unknown) {
  const body = credentials.extend({ displayName: z.string().trim().min(1).max(40) }).parse(input);
  const password = hashPassphrase(body.password);
  const id = randomUUID();
  try {
    await pool.query("INSERT INTO customers(id, username, display_name, password_salt, password_hash) VALUES ($1,$2,$3,$4,$5)", [id, body.username, body.displayName, password.salt, password.hash]);
  } catch (e) { if ((e as { code?: string }).code === "23505") throw httpError(409, "这个用户名已被使用", "username_taken"); throw e; }
  return { token: await session(id), user: { id, username: body.username, displayName: body.displayName } };
}
export async function loginCustomer(input: unknown) {
  const body = credentials.parse(input);
  const row = (await pool.query("SELECT * FROM customers WHERE username = $1", [body.username])).rows[0];
  const matches = checkPassphrase(body.password, row?.password_salt ?? dummy.salt, row?.password_hash ?? dummy.hash);
  if (!row || !matches) throw httpError(401, "用户名或密码不正确", "bad_credentials");
  return { token: await session(row.id), user: { id: row.id, username: row.username, displayName: row.display_name } };
}
export async function authenticateCustomer(token: string) {
  if (!token) throw httpError(401, "请先登录账户", "unauthorized");
  const row = (await pool.query(`SELECT c.id, c.username, c.display_name AS "displayName" FROM customer_sessions s JOIN customers c ON c.id = s.customer_id WHERE s.token_hash = $1 AND s.expires_at > now()`, [tokenHash(token)])).rows[0];
  if (!row) throw httpError(401, "登录已过期，请重新登录", "unauthorized");
  return row as { id: string; username: string; displayName: string };
}
export async function logoutCustomer(token: string) { await pool.query("DELETE FROM customer_sessions WHERE token_hash = $1", [tokenHash(token)]); }
export async function updateCustomer(id: string, input: unknown) {
  const body = z.object({ displayName: z.string().trim().min(1).max(40).optional(), oldPassword: z.string().max(128).optional(), newPassword: z.string().min(6).max(128).optional() }).refine((v) => v.displayName || v.newPassword).parse(input);
  const tx = await pool.connect();
  try {
    await tx.query("BEGIN");
    const row = (await tx.query("SELECT * FROM customers WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!row) throw httpError(401, "账户不存在", "unauthorized");
    if (body.newPassword && !checkPassphrase(body.oldPassword ?? "", row.password_salt, row.password_hash)) throw httpError(400, "当前密码不正确", "bad_password");
    const password = body.newPassword ? hashPassphrase(body.newPassword) : null;
    await tx.query("UPDATE customers SET display_name = COALESCE($2,display_name), password_salt = COALESCE($3,password_salt), password_hash = COALESCE($4,password_hash) WHERE id = $1", [id, body.displayName ?? null, password?.salt ?? null, password?.hash ?? null]);
    if (password) await tx.query("DELETE FROM customer_sessions WHERE customer_id = $1", [id]);
    await tx.query("COMMIT");
    return { relogin: Boolean(password) };
  } catch (e) { await tx.query("ROLLBACK"); throw e; } finally { tx.release(); }
}

export async function customerOrders(id: string, input: unknown) {
  const q = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1), cards: z.enum(["true", "false"]).default("false") }).parse(input);
  const filter = "o.customer_id = $1 AND ($2 = false OR o.status = 'delivered')";
  const [rows, count, summary] = await Promise.all([
    pool.query(`SELECT o.order_no AS "orderNo", o.status, o.price_cny_fen AS "priceCnyFen", o.created_at AS "createdAt", o.delivered_at AS "deliveredAt", p.name AS "productName", p.slug,
      c.last_four AS "lastFour", o.paid_at AS "paidAt" FROM orders o JOIN products p ON p.id=o.product_id LEFT JOIN virtual_cards c ON c.order_id=o.id WHERE ${filter} ORDER BY o.created_at DESC LIMIT 20 OFFSET $3`, [id, q.cards === "true", (q.page - 1) * 20]),
    pool.query(`SELECT count(*)::int AS total FROM orders o WHERE ${filter}`, [id, q.cards === "true"]),
    pool.query(`SELECT count(*)::int AS orders, count(*) FILTER (WHERE status='delivered')::int AS cards,
      count(*) FILTER (WHERE status IN ('pending_payment','inventory_held','issuing','refund_pending'))::int AS pending,
      COALESCE(sum(price_cny_fen) FILTER (WHERE paid_at IS NOT NULL AND status <> 'refunded'),0)::text AS spent FROM orders WHERE customer_id=$1`, [id]),
  ]);
  return { items: rows.rows, total: count.rows[0].total, summary: summary.rows[0], page: q.page };
}
export async function claimCustomerOrder(id: string, input: unknown) {
  const body = z.object({ orderNo: z.string().min(1).max(80), passphrase: z.string().min(6).max(64) }).parse(input);
  const tx = await pool.connect();
  try {
    await tx.query("BEGIN");
    const row = (await tx.query("SELECT id, customer_id, lookup_salt, lookup_hash FROM orders WHERE order_no=$1 FOR UPDATE", [body.orderNo])).rows[0];
    if (!row || !checkPassphrase(body.passphrase, row.lookup_salt, row.lookup_hash) || (row.customer_id && row.customer_id !== id)) throw httpError(404, "订单不存在、口令不正确或已归属其他账户", "not_found");
    await tx.query("UPDATE orders SET customer_id=$2 WHERE id=$1", [row.id, id]);
    await tx.query("COMMIT");
  } catch (e) { await tx.query("ROLLBACK"); throw e; } finally { tx.release(); }
}
