import { randomUUID } from "node:crypto";
import { config as loadEnv } from "dotenv";
loadEnv({ quiet: true });
const api = "http://127.0.0.1:3001";
const passphrase = "secret-pass";

const products = await fetch(`${api}/api/products`).then((response) => response.json());
if (!products[0]?.slug) throw new Error("no products");

if (products[0].stock < 2) {
  if (process.env.DEV_MOCK_PAY !== "true") throw new Error("Smoke procurement requires mock mode");
  const login = await fetch(`${api}/admin/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "admin", password: process.env.ADMIN_TOKEN }),
  });
  if (!login.ok) throw new Error("Smoke admin login failed");
  const { token } = await login.json();
  const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };
  try {
    const overview = await fetch(`${api}/admin/api/overview`, { headers }).then((r) => r.json());
    if (!overview.providers.some((p) => p.domain === "issuer" && p.code === "stub" && p.is_default)) throw new Error("Smoke requires simulated issuer");
    const purchase = await fetch(`${api}/admin/api/cards/purchase`, { method: "POST", headers,
      body: JSON.stringify({ slug: products[0].slug, quantity: 2 - products[0].stock, requestId: randomUUID() }) });
    if (!purchase.ok) throw new Error("Smoke card purchase failed");
    let ready = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      const product = await fetch(`${api}/api/products/${products[0].slug}`).then((r) => r.json());
      if (product.stock >= 2) { ready = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (!ready) throw new Error("Smoke cards did not arrive");
  } finally { await fetch(`${api}/admin/api/auth/logout`, { method: "POST", headers }); }
}

const created = await fetch(`${api}/api/orders`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ slug: products[0].slug, passphrase }),
}).then(async (response) => {
  const body = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(body));
  return body;
});

const paid = await fetch(`${api}/api/dev/orders/${created.orderNo}/mock-pay`, { method: "POST" });
if (!paid.ok) throw new Error(await paid.text());

let view = null;
for (let attempt = 0; attempt < 20; attempt += 1) {
  view = await fetch(`${api}/api/orders/${created.orderNo}`, {
    headers: { "x-order-secret": passphrase },
  }).then((response) => response.json());
  if (view.status === "delivered" || view.status === "refunded" || view.status === "refund_pending") break;
  await new Promise((resolve) => setTimeout(resolve, 500));
}

if (view?.status !== "delivered" || !view.card?.pan?.startsWith("4242")) {
  throw new Error(JSON.stringify(view));
}

const page = await fetch("http://localhost:3000/products/chatgpt-plus").then((response) => response.text());
if (!page.includes("ChatGPT 订阅卡") || !page.includes("application/ld+json")) {
  throw new Error("product html missing seo content");
}

const checkout = await fetch("http://localhost:3000/checkout/chatgpt-plus").then((response) => response.text());
if (!checkout.includes("noindex")) throw new Error("checkout is indexable");

console.log("smoke ok", created.orderNo, view.card.pan);
