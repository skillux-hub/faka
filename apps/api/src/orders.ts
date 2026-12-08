import { randomBytes, randomUUID } from "node:crypto";
import type { CardSecret, OrderStatus, OrderView } from "@faka/shared";
import { orderStatusLabel } from "@faka/shared";
import { cardKey, config } from "./config.js";
import { checkPassphrase, decryptCard, hashPassphrase } from "./crypto.js";
import { pool } from "./db.js";
import { release } from "./ledger.js";
import { enqueueIssue } from "./queue.js";
import { adapterReady, asConfig, payAdapter } from "./registry.js";
import { checkReplenishment } from "./transfers.js";

type OrderRow = {
  id: string;
  order_no: string;
  product_slug: string;
  product_name: string;
  price_cny_fen: number;
  usdt_micro: string;
  status: OrderStatus;
  pay_provider: string;
  pay_trade_no: string | null;
  issuer_provider: string | null;
  issuer_card_id: string | null;
  lookup_salt: string;
  lookup_hash: string;
  quote_expires_at: Date;
  usdt_hold: "held" | "released" | "consumed";
  issue_attempts: number;
  card_ciphertext: string | null;
  card_iv: string | null;
  card_tag: string | null;
  delivered_at?: Date | null;
  customer_id?: string | null;
};

const orderSelect = `
  SELECT o.id, o.order_no, p.slug AS product_slug, p.name AS product_name,
         o.price_cny_fen, o.usdt_micro, o.status, o.pay_provider, o.pay_trade_no,
         o.issuer_provider, o.issuer_card_id, o.lookup_salt, o.lookup_hash,
         o.quote_expires_at, o.usdt_hold, o.issue_attempts,
         o.card_ciphertext, o.card_iv, o.card_tag, o.delivered_at, o.customer_id
  FROM orders o
  JOIN products p ON p.id = o.product_id
`;

function httpError(status: number, message: string, code: string) {
  return Object.assign(new Error(message), { status, code });
}

function newOrderNo() {
  const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  return `F${day}${randomBytes(4).toString("hex").toUpperCase()}`;
}

async function addEvent(
  client: { query: typeof pool.query },
  orderId: string,
  fromStatus: string | null,
  toStatus: string,
  note: string,
) {
  await client.query(
    `INSERT INTO order_events (order_id, from_status, to_status, note) VALUES ($1, $2, $3, $4)`,
    [orderId, fromStatus, toStatus, note],
  );
}

async function defaultProvider(client: { query: typeof pool.query }, domain: "pay" | "issuer") {
  const result = await client.query<{ code: string; config: unknown }>(
    `SELECT code, config FROM providers WHERE domain = $1 AND is_default AND enabled`,
    [domain],
  );
  const row = result.rows[0];
  if (!row) throw httpError(503, "没有可用的厂家", "no_provider");
  if (!adapterReady(domain, row.code, row.config)) {
    throw httpError(503, "当前厂家还不能用", "provider_not_ready");
  }
  return row;
}

export async function createOrder(slug: string, passphrase: string, paymentType: "alipay" | "wxpay" = "alipay", customerId: string | null = null) {
  const client = await pool.connect();
  let created: OrderRow | null = null;
  try {
    await client.query("BEGIN");
    const product = await client.query<{
      id: string;
      name: string;
      price_cny_fen: number;
      usdt_micro: string;
    }>(
      `SELECT id, name, price_cny_fen, usdt_micro FROM products WHERE slug = $1 AND published`,
      [slug],
    );
    const item = product.rows[0];
    if (!item) throw httpError(404, "商品不存在", "not_found");
    const pay = await defaultProvider(client, "pay");
    const stock = await client.query("SELECT id FROM virtual_cards WHERE product_id = $1 AND status = 'available' LIMIT 1", [item.id]);
    if (!stock.rowCount) throw httpError(409, "虚拟卡库存不足", "insufficient_card_stock");
    const id = randomUUID();
    const orderNo = newOrderNo();
    const secret = hashPassphrase(passphrase);
    const micro = BigInt(item.usdt_micro);

    const inserted = await client.query<OrderRow>(
      `INSERT INTO orders (
         id, order_no, product_id, price_cny_fen, usdt_micro, status, pay_provider,
         lookup_salt, lookup_hash, quote_expires_at, usdt_hold, issuer_provider, customer_id
       ) VALUES (
         $1, $2, $3, $4, $5, 'pending_payment', $6, $7, $8, now() + interval '5 minutes', 'released', $9, $10
       ) RETURNING id`,
      [id, orderNo, item.id, item.price_cny_fen, micro.toString(), pay.code, secret.salt, secret.hash, null, customerId],
    );
    await addEvent(client, id, null, "pending_payment", "创建订单，付款后从虚拟卡库存发货");
    await client.query("COMMIT");
    created = {
      id,
      order_no: orderNo,
      product_slug: slug,
      product_name: item.name,
      price_cny_fen: item.price_cny_fen,
      usdt_micro: micro.toString(),
      status: "pending_payment",
      pay_provider: pay.code,
      pay_trade_no: null,
      issuer_provider: null,
      issuer_card_id: null,
      lookup_salt: secret.salt,
      lookup_hash: secret.hash,
      quote_expires_at: new Date(Date.now() + 5 * 60 * 1000),
      usdt_hold: "released",
      issue_attempts: 0,
      card_ciphertext: null,
      card_iv: null,
      card_tag: null,
    };
    void inserted;
    const payment = await payAdapter(pay.code).createPayment(
      {
        orderNo,
        amountFen: item.price_cny_fen,
        title: item.name,
        paymentType,
        notifyUrl: `${config.API_PUBLIC_URL}/api/pay/notify/${pay.code}`,
        returnUrl: `${config.PUBLIC_WEB_URL}/pay/result?orderNo=${orderNo}`,
      },
      asConfig(pay.config),
    );
    return {
      orderNo,
      payUrl: payment.payUrl,
      priceCnyFen: item.price_cny_fen,
      expiresAt: created.quote_expires_at.toISOString(),
    };
  } catch (error) {
    await client.query("ROLLBACK");
    if (created) await closeFailedPayment(created.id);
    throw error;
  } finally {
    client.release();
  }
}

async function closeFailedPayment(orderId: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<OrderRow>(`${orderSelect} WHERE o.id = $1 FOR UPDATE`, [orderId]);
    const order = result.rows[0];
    if (order?.status === "pending_payment") {
      if (order.usdt_hold === "held") await release(client, BigInt(order.usdt_micro), order.id, "release");
      await client.query(`UPDATE orders SET status = 'closed', usdt_hold = 'released' WHERE id = $1`, [order.id]);
      await addEvent(client, order.id, "pending_payment", "closed", "创建支付链接失败，关闭订单");
    }
    await client.query("COMMIT");
  } catch {
    await client.query("ROLLBACK");
  } finally {
    client.release();
  }
}

export async function markPaid(orderNo: string, tradeNo: string, amountFen: number, providerCode: string) {
  if (!tradeNo || !Number.isSafeInteger(amountFen) || amountFen <= 0) throw httpError(400, "支付通知无效", "bad_notify");
  const client = await pool.connect();
  let enqueueId: string | null = null;
  try {
    await client.query("BEGIN");
    const result = await client.query<OrderRow>(`${orderSelect} WHERE o.order_no = $1 FOR UPDATE`, [orderNo]);
    const order = result.rows[0];
    if (!order) throw httpError(404, "订单不存在", "not_found");
    if (order.pay_provider !== providerCode) throw httpError(400, "收款厂家与订单不一致", "provider_mismatch");
    if (order.price_cny_fen !== amountFen) throw httpError(400, "支付金额与订单不一致", "amount_mismatch");
    if (order.pay_trade_no && order.pay_trade_no !== tradeNo) throw httpError(409, "订单已绑定其他支付单", "trade_mismatch");
    if (order.status === "refunded" || order.status === "refund_pending") {
      await client.query("COMMIT");
      return;
    }
    if (order.status === "inventory_held" || order.status === "issuing" || order.status === "delivered") {
      await client.query("COMMIT");
      return;
    }
    if (order.status === "closed" || order.quote_expires_at.getTime() <= Date.now()) {
      if (order.usdt_hold === "held") await release(client, BigInt(order.usdt_micro), order.id, "late_payment");
      await client.query("UPDATE orders SET status = 'refund_pending', usdt_hold = 'released', pay_trade_no = $2, paid_at = now() WHERE id = $1", [order.id, tradeNo]);
      await addEvent(client, order.id, order.status, "refund_pending", "报价过期后到账，等待原路退款");
      await client.query("COMMIT");
      return;
    }
    if (order.status !== "pending_payment") {
      throw httpError(409, "订单状态不能收款", "bad_status");
    }
    await client.query(
      `UPDATE orders
       SET status = 'inventory_held', pay_trade_no = $2, paid_at = now()
       WHERE id = $1`,
      [order.id, tradeNo],
    );
    await addEvent(client, order.id, order.status, "inventory_held", `收款确认 ${tradeNo}`);
    await client.query("COMMIT");
    enqueueId = order.id;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  if (enqueueId) void enqueueIssue(enqueueId).catch(() => console.error("Queue unavailable; paid order retained for recovery"));
  void checkReplenishment().catch(() => console.error("Replenishment check failed; periodic check will retry"));
}

export async function expireOrders() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<OrderRow>(
      `${orderSelect}
       WHERE o.status = 'pending_payment' AND o.quote_expires_at < now()
       FOR UPDATE SKIP LOCKED`,
    );
    for (const order of result.rows) {
      if (order.usdt_hold === "held") {
        await release(client, BigInt(order.usdt_micro), order.id, "release");
      }
      await client.query(`UPDATE orders SET status = 'closed', usdt_hold = 'released' WHERE id = $1`, [order.id]);
      await addEvent(client, order.id, "pending_payment", "closed", "报价过期");
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function issueCard(orderId: string): Promise<"delivered" | "refunded" | "retry" | "skipped"> {
  const client = await pool.connect();
  let missingStock = false;
  try {
    await client.query("BEGIN");
    const order = (await client.query<OrderRow>(`${orderSelect} WHERE o.id = $1 FOR UPDATE`, [orderId])).rows[0];
    if (!order || !["inventory_held", "issuing"].includes(order.status)) {
      await client.query("COMMIT");
      return order?.status === "delivered" ? "delivered" : "skipped";
    }
    const stock = (await client.query(`SELECT c.* FROM virtual_cards c JOIN products p ON p.id = c.product_id
      WHERE p.slug = $1 AND c.status = 'available' ORDER BY c.created_at, c.id LIMIT 1 FOR UPDATE OF c SKIP LOCKED`, [order.product_slug])).rows[0];
    if (!stock) {
      const count = await client.query("SELECT 1 FROM virtual_cards c JOIN products p ON p.id = c.product_id WHERE p.slug = $1 AND c.status = 'available' LIMIT 1", [order.product_slug]);
      await client.query("COMMIT");
      if (count.rowCount) return "retry";
      missingStock = true;
    } else {
      // Stock consumption and customer delivery commit together.
      await client.query("UPDATE virtual_cards SET status = 'sold', order_id = $2, sold_at = now() WHERE id = $1", [stock.id, order.id]);
      if (order.usdt_hold === "held") await release(client, BigInt(order.usdt_micro), order.id, "legacy_customer_hold_release");
      await client.query(`UPDATE orders SET status = 'delivered', delivered_at = now(), issue_attempts = issue_attempts + 1,
        issuer_provider = $2, issuer_card_id = $3, usdt_hold = 'released', card_ciphertext = $4, card_iv = $5, card_tag = $6 WHERE id = $1`,
        [order.id, stock.provider, stock.provider_card_id, stock.card_ciphertext, stock.card_iv, stock.card_tag]);
      await addEvent(client, order.id, order.status, "delivered", "从虚拟卡库存交付，卡尾号 " + stock.last_four);
      await client.query("COMMIT");
      return "delivered";
    }
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
  if (missingStock) {
    await refundOrder(orderId, "付款后虚拟卡库存不足，原路退款");
    return "refunded";
  }
  return "skipped";
}

async function refundOrder(orderId: string, reason: string) {
  const client = await pool.connect();
  let remote: { orderNo: string; tradeNo: string | null; amountFen: number; provider: string } | null = null;
  try {
    await client.query("BEGIN");
    const result = await client.query<OrderRow>(`${orderSelect} WHERE o.id = $1 FOR UPDATE`, [orderId]);
    const order = result.rows[0];
    if (!order || order.status === "refunded" || order.status === "delivered") {
      await client.query("COMMIT");
      return;
    }
    if (order.usdt_hold === "held") {
      await release(client, BigInt(order.usdt_micro), order.id, "refund");
    }
    await client.query(`UPDATE orders SET status = 'refund_pending', usdt_hold = 'released' WHERE id = $1`, [order.id]);
    await addEvent(client, order.id, order.status, "refund_pending", reason);
    await client.query("COMMIT");
    remote = {
      orderNo: order.order_no,
      tradeNo: order.pay_trade_no,
      amountFen: order.price_cny_fen,
      provider: order.pay_provider,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  if (!remote) return;
  await retryRefund(orderId);
}

export async function retryRefund(orderId: string) {
  const lock = await pool.connect();
  const acquired = await lock.query("SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked", [`refund:${orderId}`]);
  if (!acquired.rows[0].locked) { lock.release(); return; }
  try { await retryRefundLocked(orderId); }
  finally { await lock.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [`refund:${orderId}`]); lock.release(); }
}

async function retryRefundLocked(orderId: string) {
  const found = await pool.query<OrderRow>(`${orderSelect} WHERE o.id = $1`, [orderId]);
  const order = found.rows[0];
  if (!order || order.status !== "refund_pending") return;
  const remote = { provider: order.pay_provider, orderNo: order.order_no, tradeNo: order.pay_trade_no, amountFen: order.price_cny_fen };
  const providerRow = await pool.query<{ config: unknown }>(
    `SELECT config FROM providers WHERE domain = 'pay' AND code = $1`,
    [remote.provider],
  );
  const outcome = await payAdapter(remote.provider).refund(
    { orderNo: remote.orderNo, tradeNo: remote.tradeNo, amountFen: remote.amountFen },
    asConfig(providerRow.rows[0]?.config),
  );
  if (outcome === "done") {
    await pool.query(`WITH changed AS (
      UPDATE orders SET status = 'refunded' WHERE id = $1 AND status = 'refund_pending' RETURNING id
    ) INSERT INTO order_events (order_id, from_status, to_status, note)
      SELECT id, 'refund_pending', 'refunded', '收款厂家已退款' FROM changed`, [orderId]);
  }
}

export async function viewOrder(orderNo: string, passphrase: string, customerId?: string): Promise<OrderView> {
  const result = await pool.query<OrderRow>(`${orderSelect} WHERE o.order_no = $1`, [orderNo]);
  const order = result.rows[0];
  if (!order || (customerId ? order.customer_id !== customerId : !checkPassphrase(passphrase, order.lookup_salt, order.lookup_hash))) {
    throw httpError(404, "订单不存在或口令不正确", "not_found");
  }
  let card: CardSecret | null = null;
  if (order.status === "delivered" && order.delivered_at && Date.now() < order.delivered_at.getTime() + config.CARD_VIEW_DAYS * 86400000 && order.card_ciphertext && order.card_iv && order.card_tag) {
    card = decryptCard({ ciphertext: order.card_ciphertext, iv: order.card_iv, tag: order.card_tag }, cardKey);
  }
  return {
    orderNo: order.order_no,
    status: order.status,
    statusLabel: orderStatusLabel[order.status],
    productName: order.product_name,
    priceCnyFen: order.price_cny_fen,
    expiresAt: order.quote_expires_at.toISOString(),
    card,
    cardExpiresAt: order.delivered_at ? new Date(order.delivered_at.getTime() + config.CARD_VIEW_DAYS * 86400000).toISOString() : null,
  };
}

export async function mockPay(orderNo: string) {
  if (!config.DEV_MOCK_PAY) throw httpError(404, "未开放", "not_found");
  const result = await pool.query<{ pay_provider: string; price_cny_fen: number }>(
    `SELECT pay_provider, price_cny_fen FROM orders WHERE order_no = $1`,
    [orderNo],
  );
  const order = result.rows[0];
  if (!order || order.pay_provider !== "stub") throw httpError(404, "这张订单不能模拟支付", "not_found");
  await markPaid(orderNo, `stub-${orderNo}`, order.price_cny_fen, "stub");
}

export async function recoverOrders() {
  const result = await pool.query<{ id: string }>("SELECT id FROM orders WHERE status IN ('inventory_held', 'issuing') ORDER BY created_at LIMIT 100");
  for (const row of result.rows) await enqueueIssue(row.id);
  const refunds = await pool.query<{ id: string }>("SELECT id FROM orders WHERE status = 'refund_pending' AND pay_provider = 'stub' LIMIT 100");
  for (const row of refunds.rows) await retryRefund(row.id);
  await checkReplenishment();
}
