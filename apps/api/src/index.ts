import cors from "@fastify/cors";
import cookie from "@fastify/cookie";
import { authenticateCustomer, registerCustomer, loginCustomer, logoutCustomer, updateCustomer, customerOrders, claimCustomerOrder, checkCustomerRate } from "./customers.js";
import { createOrderSchema } from "@faka/shared";
import Fastify from "fastify";
import { ZodError } from "zod";
import { adjustInventory, adminOverview, saveProviderConfig, switchProvider, updateProduct } from "./admin.js";
import {
  assertAnyPermission,
  assertPermission,
  authenticate,
  bearerToken,
  changePassword,
  httpError,
  login,
  logout,
  permissionList,
} from "./access.js";
import { listAuditLogs, writeAudit } from "./audit.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { migrate } from "./migrate.js";
import { createOrder, expireOrders, mockPay, viewOrder, recoverOrders, retryRefund } from "./orders.js";
import { treasuryOverview, saveTreasurySettings, createTransfer, transferDetails, submitTransfer, syncTransfer, confirmTransfer, cancelTransfer, mockTransfer } from "./transfers.js";
import { listProviders, updateProvider, paymentLedger, usdtLedger } from "./management.js";
import { cardStockOverview, createCardPurchases, saveCardStockSettings } from "./card-stock.js";
import { issuerStats, syncIssuerStats } from "./issuer-queries.js";
import { markPaid } from "./orders.js";
import { createAdmin, createRole, deleteAdmin, deleteRole, listAdmins, listRoles, updateAdmin, updateRole } from "./rbac.js";
import { asConfig, payAdapter } from "./registry.js";
import type { FastifyRequest } from "fastify";

const app = Fastify({
  logger: {
    redact: ["req.headers.x-order-secret", "req.headers.authorization", "req.headers.cookie"],
  },
});

await app.register(cors, {
  credentials: true,
  origin: [config.WEB_ORIGIN, config.ADMIN_ORIGIN],
  methods: ["GET", "HEAD", "POST", "PATCH", "DELETE"],
  allowedHeaders: ["content-type", "authorization", "x-order-secret"],
});
await app.register(cookie);
const customerCookie = "faka_customer";
const cookieOptions = { path: "/api", httpOnly: true, sameSite: "lax" as const, secure: config.PUBLIC_WEB_URL.startsWith("https://"), maxAge: 604800 };
app.addHook("onRequest", async (request, reply) => {
  if (request.url.startsWith("/api/customer")) reply.header("cache-control", "no-store");
  if (request.method !== "GET" && request.method !== "HEAD" && (request.url.startsWith("/api/customer") || (request.url === "/api/orders" && request.cookies[customerCookie]))) {
    const origin = request.headers.origin;
    if (origin && origin !== config.WEB_ORIGIN) throw httpError(403, "请求来源不正确", "bad_origin");
  }
});
async function customer(request: FastifyRequest) { return authenticateCustomer(request.cookies[customerCookie] ?? ""); }

app.post("/api/customer/register", async (request, reply) => {
  checkCustomerRate(request.ip);
  const result = await registerCustomer(request.body);
  reply.setCookie(customerCookie, result.token, cookieOptions);
  return result.user;
});
app.post("/api/customer/login", async (request, reply) => {
  checkCustomerRate(request.ip);
  const result = await loginCustomer(request.body);
  reply.setCookie(customerCookie, result.token, cookieOptions);
  return result.user;
});
app.post("/api/customer/logout", async (request, reply) => {
  await logoutCustomer(request.cookies[customerCookie] ?? "");
  reply.clearCookie(customerCookie, { path: "/api" });
  return { ok: true };
});
app.get("/api/customer/me", async (request) => customer(request));
app.post("/api/customer/profile", async (request, reply) => {
  const user = await customer(request);
  const result = await updateCustomer(user.id, request.body);
  if (result.relogin) reply.clearCookie(customerCookie, { path: "/api" });
  return result;
});
app.get("/api/customer/orders", async (request) => customerOrders((await customer(request)).id, request.query));
app.get("/api/customer/orders/:orderNo", async (request) => {
  const user = await customer(request);
  return viewOrder((request.params as { orderNo: string }).orderNo, "", user.id);
});
app.post("/api/customer/claim", async (request) => {
  const user = await customer(request);
  checkCustomerRate(`claim:${user.id}`);
  await claimCustomerOrder(user.id, request.body);
  return { ok: true };
});

app.removeContentTypeParser("application/json");
app.addContentTypeParser("application/json", { parseAs: "string" }, (_request, body, done) => {
  if (!body) return done(null, {});
  try {
    done(null, JSON.parse(body as string));
  } catch {
    done(Object.assign(new Error("JSON 不正确"), { statusCode: 400 }), undefined);
  }
});
app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_request, body, done) => {
  done(null, Object.fromEntries(new URLSearchParams(body as string)));
});

app.setErrorHandler((error, request, reply) => {
  const err = error as { status?: number; statusCode?: number; code?: string; message?: string };
  if (error instanceof ZodError) {
    return reply.code(400).send({ error: "参数不正确", code: "bad_request" });
  }
  const status = typeof err.status === "number" ? err.status : err.statusCode;
  const code = typeof err.code === "string" && err.code !== "FST_ERR_VALIDATION" ? err.code : "internal";
  if (status && status < 500) return reply.code(status).send({ error: err.message, code });
  request.log.error(error);
  return reply.code(500).send({ error: "服务器错误", code: "internal" });
});

function clientMeta(request: FastifyRequest) {
  const agent = request.headers["user-agent"];
  return {
    ip: request.ip,
    userAgent: (Array.isArray(agent) ? agent[0] : agent)?.slice(0, 200),
  };
}

async function requireAdmin(request: FastifyRequest, permission: string) {
  const actor = await authenticate(bearerToken(request.headers.authorization));
  assertPermission(actor, permission);
  return actor;
}

app.get("/api/health", async () => {
  await pool.query("SELECT 1");
  return { ok: true };
});

app.get("/api/products", async () => {
  const result = await pool.query(
    `SELECT slug, name, summary, description, price_cny_fen AS "priceCnyFen",
      (SELECT count(*)::int FROM virtual_cards c WHERE c.product_id = products.id AND c.status = 'available') AS stock
     FROM products WHERE published ORDER BY price_cny_fen`,
  );
  return result.rows;
});

app.get("/api/products/:slug", async (request) => {
  const { slug } = request.params as { slug: string };
  const result = await pool.query(
    `SELECT slug, name, summary, description, price_cny_fen AS "priceCnyFen",
      (SELECT count(*)::int FROM virtual_cards c WHERE c.product_id = products.id AND c.status = 'available') AS stock
     FROM products WHERE slug = $1 AND published`,
    [slug],
  );
  if (!result.rows[0]) throw Object.assign(new Error("商品不存在"), { status: 404, code: "not_found" });
  return result.rows[0];
});

app.post("/api/orders", async (request) => {
  const body = createOrderSchema.parse(request.body);
  const user = request.cookies[customerCookie] ? await customer(request) : null;
  return createOrder(body.slug, body.passphrase, body.paymentType, user?.id ?? null);
});

app.get("/api/orders/:orderNo", async (request, reply) => {
  const { orderNo } = request.params as { orderNo: string };
  const secret = request.headers["x-order-secret"];
  reply.header("cache-control", "no-store");
  return viewOrder(orderNo, typeof secret === "string" ? secret : "");
});

app.post("/api/pay/notify/:provider", async (request, reply) => {
  const { provider } = request.params as { provider: string };
  if (provider === "stub" && !config.DEV_MOCK_PAY) return reply.code(404).send("fail");
  const params = asStringRecord(request.body);
  const row = await pool.query("SELECT config FROM providers WHERE domain = 'pay' AND code = $1", [provider]);
  if (!row.rows[0]) return reply.code(404).send("fail");
  const notice = payAdapter(provider).verifyNotify(params, asConfig(row.rows[0].config));
  await markPaid(notice.orderNo, notice.tradeNo, notice.amountFen, provider);
  return reply.type("text/plain").send("success");
});

app.get("/api/pay/notify/:provider", async (request, reply) => {
  const { provider } = request.params as { provider: string };
  if (provider === "stub" && !config.DEV_MOCK_PAY) return reply.code(404).send("fail");
  const params = asStringRecord(request.query);
  const row = await pool.query("SELECT config FROM providers WHERE domain = 'pay' AND code = $1", [provider]);
  if (!row.rows[0]) return reply.code(404).send("fail");
  const notice = payAdapter(provider).verifyNotify(params, asConfig(row.rows[0].config));
  await markPaid(notice.orderNo, notice.tradeNo, notice.amountFen, provider);
  return reply.type("text/plain").send("success");
});

if (config.DEV_MOCK_PAY) {
  app.post("/api/dev/orders/:orderNo/mock-pay", async (request) => {
    const { orderNo } = request.params as { orderNo: string };
    await mockPay(orderNo);
    return { ok: true };
  });
}

app.post("/admin/api/auth/login", async (request) => {
  return login(request.body, clientMeta(request));
});

app.post("/admin/api/auth/logout", async (request) => {
  await logout(bearerToken(request.headers.authorization), request.ip);
  return { ok: true };
});

app.get("/admin/api/auth/me", async (request) => {
  const actor = await authenticate(bearerToken(request.headers.authorization));
  return {
    id: actor.id,
    username: actor.username,
    displayName: actor.displayName,
    role: { id: actor.roleId, code: actor.roleCode, name: actor.roleName },
    permissions: actor.permissions,
  };
});

app.post("/admin/api/auth/password", async (request) => {
  const actor = await authenticate(bearerToken(request.headers.authorization));
  await changePassword(actor, request.body, request.ip);
  return { ok: true };
});

app.get("/admin/api/overview", async (request) => {
  const actor = await authenticate(bearerToken(request.headers.authorization));
  assertAnyPermission(actor, ["dashboard.view", "order.view", "product.view", "inventory.view", "provider.view"]);
  return adminOverview(actor.permissions);
});

app.post("/admin/api/providers/active", async (request) => {
  const actor = await requireAdmin(request, "provider.switch");
  await switchProvider(request.body);
  const body = request.body as { domain?: string; code?: string };
  await writeAudit({
    adminId: actor.id,
    username: actor.username,
    action: "切换厂家",
    target: `${body.domain ?? ""}/${body.code ?? ""}`,
    ip: request.ip,
  });
  return { ok: true };
});

app.get("/admin/api/providers", async (request) => {
  await requireAdmin(request, "provider.view");
  return { providers: await listProviders((request.query as { domain?: string }).domain) };
});
app.get("/admin/api/issuers/:code/stats", async (request, reply) => {
  const actor = await requireAdmin(request, "provider.view");
  assertPermission(actor, "inventory.view");
  reply.header("cache-control", "no-store");
  return issuerStats((request.params as { code: string }).code);
});
app.post("/admin/api/issuers/:code/sync", async (request, reply) => {
  const actor = await requireAdmin(request, "provider.view");
  assertPermission(actor, "inventory.view");
  reply.header("cache-control", "no-store");
  return syncIssuerStats((request.params as { code: string }).code);
});
app.post("/admin/api/providers/update", async (request) => {
  const actor = await requireAdmin(request, "provider.config");
  await updateProvider(request.body);
  const body = request.body as { domain: string; code: string };
  await writeAudit({ adminId: actor.id, username: actor.username, action: "更新厂家", target: `${body.domain}/${body.code}`, ip: request.ip });
  return { ok: true };
});
app.get("/admin/api/payments", async (request) => {
  await requireAdmin(request, "order.view");
  return paymentLedger(request.query);
});
app.get("/admin/api/treasury/ledger", async (request) => {
  await requireAdmin(request, "inventory.view");
  return usdtLedger(request.query);
});
app.post("/admin/api/treasury/transfers", async (request) => {
  const actor = await requireAdmin(request, "inventory.adjust");
  const result = await createTransfer(request.body);
  await writeAudit({ adminId: actor.id, username: actor.username, action: "准备USDT转账", target: result.id, ip: request.ip });
  return result;
});

app.post("/admin/api/providers/config", async (request) => {
  const actor = await requireAdmin(request, "provider.config");
  await saveProviderConfig(request.body);
  const body = request.body as { domain?: string; code?: string; config?: Record<string, string> };
  await writeAudit({
    adminId: actor.id,
    username: actor.username,
    action: "保存厂家配置",
    target: `${body.domain ?? ""}/${body.code ?? ""}`,
    detail: { keys: Object.keys(body.config ?? {}) },
    ip: request.ip,
  });
  return { ok: true };
});

app.post("/admin/api/inventory", async (request) => {
  const actor = await requireAdmin(request, "inventory.adjust");
  await adjustInventory(request.body);
  const body = request.body as { amountMicro?: string; reason?: string };
  await writeAudit({
    adminId: actor.id,
    username: actor.username,
    action: "调整库存",
    target: body.amountMicro,
    detail: { reason: body.reason },
    ip: request.ip,
  });
  return { ok: true };
});

app.get("/admin/api/treasury", async (request) => {
  await requireAdmin(request, "inventory.view");
  return treasuryOverview();
});
app.get("/admin/api/treasury/transfers/:id", async (request) => {
  await requireAdmin(request,"inventory.view");
  return transferDetails((request.params as {id:string}).id);
});
app.post("/admin/api/treasury/transfers/:id/sync", async (request) => {
  await requireAdmin(request,"inventory.adjust");
  const id=(request.params as {id:string}).id;
  await syncTransfer(id); return transferDetails(id);
});
app.post("/admin/api/treasury/transfers/:id/mock", async (request) => {
  const actor=await requireAdmin(request,"inventory.adjust");
  const id=(request.params as {id:string}).id;
  const result=await mockTransfer(id,request.body);
  await writeAudit({adminId:actor.id,username:actor.username,action:"模拟USDT转账",target:id,ip:request.ip});
  return result;
});

app.get("/admin/api/cards", async (request) => {
  await requireAdmin(request, "inventory.view");
  return cardStockOverview();
});

app.post("/admin/api/cards/purchase", async (request) => {
  const actor = await requireAdmin(request, "inventory.adjust");
  const result = await createCardPurchases(request.body);
  await writeAudit({ adminId: actor.id, username: actor.username, action: "采购虚拟卡", detail: { purchaseIds: result.ids }, ip: request.ip });
  return result;
});

app.post("/admin/api/cards/:slug/settings", async (request) => {
  const actor = await requireAdmin(request, "inventory.adjust");
  const { slug } = request.params as { slug: string };
  await saveCardStockSettings(slug, request.body);
  await writeAudit({ adminId: actor.id, username: actor.username, action: "设置自动购卡", target: slug, ip: request.ip });
  return { ok: true };
});

app.post("/admin/api/treasury/settings", async (request) => {
  const actor = await requireAdmin(request, "inventory.adjust");
  await saveTreasurySettings(request.body);
  await writeAudit({ adminId: actor.id, username: actor.username, action: "调整补仓阈值", ip: request.ip });
  return { ok: true };
});

app.post("/admin/api/treasury/transfers/:id/:action", async (request) => {
  const actor = await requireAdmin(request, "inventory.adjust");
  const { id,action } = request.params as { id: string;action:string };
  const result=action==='submit'?await submitTransfer(id):action==='confirm'?await confirmTransfer(id,request.body):action==='cancel'?await cancelTransfer(id):null;
  if(!result)throw httpError(404,'操作不存在','not_found');
  await writeAudit({ adminId: actor.id, username: actor.username, action: `USDT转账:${action}`, target: id, ip: request.ip });
  return result;
});

app.post("/admin/api/orders/:orderNo/refund", async (request) => {
  const actor = await requireAdmin(request, "order.refund");
  const { orderNo } = request.params as { orderNo: string };
  const found = await pool.query("SELECT id, status FROM orders WHERE order_no = $1", [orderNo]);
  if (!found.rows[0]) throw httpError(404, "订单不存在", "not_found");
  if (found.rows[0].status !== "refund_pending") throw httpError(409, "订单未处于退款状态", "bad_status");
  await retryRefund(found.rows[0].id);
  await writeAudit({ adminId: actor.id, username: actor.username, action: "重试原路退款", target: orderNo, ip: request.ip });
  return { ok: true };
});

app.post("/admin/api/products/:slug", async (request) => {
  const actor = await requireAdmin(request, "product.update");
  const { slug } = request.params as { slug: string };
  const changed = await updateProduct(slug, request.body);
  await writeAudit({
    adminId: actor.id,
    username: actor.username,
    action: "修改商品",
    target: slug,
    detail: changed,
    ip: request.ip,
  });
  return { ok: true };
});

app.get("/admin/api/admins", async (request) => {
  await requireAdmin(request, "admin.view");
  return { admins: await listAdmins() };
});

app.post("/admin/api/admins", async (request) => {
  const actor = await requireAdmin(request, "admin.manage");
  await createAdmin(actor, request.body, request.ip);
  return { ok: true };
});

app.patch("/admin/api/admins/:id", async (request) => {
  const actor = await requireAdmin(request, "admin.manage");
  const { id } = request.params as { id: string };
  await updateAdmin(actor, id, request.body, request.ip);
  return { ok: true };
});

app.delete("/admin/api/admins/:id", async (request) => {
  const actor = await requireAdmin(request, "admin.manage");
  const { id } = request.params as { id: string };
  await deleteAdmin(actor, id, request.ip);
  return { ok: true };
});

app.get("/admin/api/roles", async (request) => {
  const actor = await authenticate(bearerToken(request.headers.authorization));
  assertAnyPermission(actor, ["role.view", "admin.manage"]);
  return { roles: await listRoles() };
});

app.get("/admin/api/permissions", async (request) => {
  await requireAdmin(request, "role.view");
  return { permissions: permissionList() };
});

app.post("/admin/api/roles", async (request) => {
  const actor = await requireAdmin(request, "role.manage");
  await createRole(actor, request.body, request.ip);
  return { ok: true };
});

app.patch("/admin/api/roles/:id", async (request) => {
  const actor = await requireAdmin(request, "role.manage");
  const { id } = request.params as { id: string };
  await updateRole(actor, id, request.body, request.ip);
  return { ok: true };
});

app.delete("/admin/api/roles/:id", async (request) => {
  const actor = await requireAdmin(request, "role.manage");
  const { id } = request.params as { id: string };
  await deleteRole(actor, id, request.ip);
  return { ok: true };
});

app.get("/admin/api/logs", async (request) => {
  await requireAdmin(request, "log.view");
  const query = request.query as { limit?: string; offset?: string };
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 30));
  const offset = Math.max(0, Number(query.offset) || 0);
  return listAuditLogs(limit, offset);
});

function asStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, entry == null ? "" : String(entry)]));
}

await migrate();
let recovering = false;
setInterval(async () => {
  if (recovering) return;
  recovering = true;
  try { await recoverOrders(); } catch (error) { app.log.error(error); }
  finally { recovering = false; }
}, 15000);
setInterval(() => {
  expireOrders().catch((error) => app.log.error(error));
}, 30_000);
await expireOrders();

await app.listen({ port: config.PORT, host: "0.0.0.0" });
