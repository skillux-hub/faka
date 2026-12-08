import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { config } from "dotenv";
config({ quiet: true });
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch();
const failures = []; const users = [];
await mkdir("data/screenshots", { recursive: true });
try {
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage(); page.on("pageerror", (e) => failures.push(e.message));
    for (const path of ["/", "/products/chatgpt-plus", "/checkout/chatgpt-plus", "/faq", "/orders"]) {
      await page.goto(`http://localhost:3000${path}`); await page.waitForLoadState("networkidle");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${path} overflow`);
      if (path === "/") {
        const hero = await page.locator(".hero-art").evaluate((img) => ({ width: img.naturalWidth, height: img.naturalHeight, loaded: img.complete }));
        assert.ok(hero.loaded && hero.width >= 300 && hero.height >= 150, JSON.stringify(hero));
        assert.equal(await page.getByRole("heading", { name: "为你的订阅而选" }).isVisible(), true);
      }
      await page.screenshot({ path: `data/screenshots/web-${path.slice(1).replaceAll("/", "-") || "home"}-${viewport.width}.png`, fullPage: true });
    }
    await page.goto("http://localhost:3000/account"); await page.waitForURL("**/login?next=**");
    await page.getByRole("button", { name: "创建账户", exact: true }).click();
    const username = `ui_${randomUUID().replaceAll("-", "").slice(0, 16)}`; users.push(username);
    await page.getByLabel("称呼", { exact: true }).fill("体验用户");
    await page.getByLabel("用户名", { exact: true }).fill(username);
    await page.getByLabel("密码", { exact: true }).fill("123456");
    await page.getByLabel("确认密码", { exact: true }).fill("123456");
    await page.getByRole("button", { name: "创建账户", exact: true }).click();
    await page.waitForURL("**/account"); await page.getByRole("heading", { name: "你的第一张卡，从这里开始" }).waitFor();
    const cookie = (await context.cookies()).find((c) => c.name === "faka_customer");
    assert.ok(cookie?.httpOnly && cookie.sameSite === "Lax");
    await page.reload(); await page.getByRole("heading", { name: "你的第一张卡，从这里开始" }).waitFor();
    await page.getByRole("button", { name: "退出账户" }).click(); await page.waitForURL("http://localhost:3000/");
    await page.goto("http://localhost:3000/login");
    await page.getByLabel("用户名", { exact: true }).fill(username); await page.getByLabel("密码", { exact: true }).fill("123456");
    await page.getByRole("button", { name: "登录账户", exact: true }).click(); await page.waitForURL("**/account");
    const order = { orderNo: "F-UI-TEST", productName: "ChatGPT 订阅卡", priceCnyFen: 15800, status: "delivered", slug: "chatgpt-plus", lastFour: "4242", createdAt: new Date().toISOString() };
    await page.route("**/api/customer/orders?**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [order], total: 1, summary: { cards: 1, orders: 1, pending: 0, spent: "15800" } }) }));
    await page.route("**/api/customer/orders/F-UI-TEST", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...order, statusLabel: "已交付", expiresAt: new Date().toISOString(), cardExpiresAt: new Date(Date.now() + 86400000).toISOString(), card: { pan: "4242424242424242", exp: "12/30", cvv: "123", holder: "TEST USER", test: true } }) }));
    await page.reload(); await page.getByRole("link", { name: "查看卡片", exact: true }).waitFor();
    await page.screenshot({ path: `data/screenshots/web-card-wallet-${viewport.width}.png`, fullPage: true });
    await page.getByRole("link", { name: "查看卡片", exact: true }).click();
    await page.getByRole("button", { name: "显示卡密", exact: true }).waitFor();
    assert.equal((await page.locator("body").innerText()).includes("4242 4242 4242 4242"), false);
    await page.getByRole("button", { name: "显示卡密", exact: true }).click();
    assert.equal(await page.getByText("4242 4242 4242 4242", { exact: true }).isVisible(), true);
    await page.getByRole("button", { name: "隐藏卡密", exact: true }).click();
    await page.getByRole("link", { name: "交易账单", exact: true }).click();
    await page.getByRole("heading", { name: "收录历史订单" }).waitFor();
    await page.screenshot({ path: `data/screenshots/web-transactions-${viewport.width}.png`, fullPage: true });
    await page.getByRole("link", { name: "账户设置", exact: true }).click();
    await page.getByLabel("称呼", { exact: true }).fill("数字旅人"); await page.getByRole("button", { name: "保存资料" }).click();
    await page.getByText("账户信息已更新", { exact: true }).waitFor();
    await page.screenshot({ path: `data/screenshots/web-settings-${viewport.width}.png`, fullPage: true });
    await page.goto("http://localhost:3000/checkout/chatgpt-plus");
    await page.getByText("卡片将归入 数字旅人 的卡包", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("订单口令", { exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, "Account checkout overflow");
    await page.route("**/api/orders", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ orderNo: order.orderNo, payUrl: `/pay/result?orderNo=${order.orderNo}` }) }));
    await page.getByRole("radio", { name: "微信支付" }).check();
    const checkout = page.waitForRequest((r) => r.url().endsWith("/api/orders") && r.method() === "POST");
    await page.getByRole("button", { name: "确认并支付" }).click();
    const body = (await checkout).postDataJSON(); assert.equal(body.paymentType, "wxpay"); assert.ok(body.passphrase.length >= 6);
    await page.waitForURL("**/pay/result?orderNo=**"); await page.getByRole("button", { name: "显示卡密", exact: true }).waitFor();
    assert.equal((await page.locator("body").innerText()).includes("4242 4242 4242 4242"), false);
    await context.close();
  }
  assert.deepEqual(failures, []);
  console.log("Web UI passed: desktop/mobile pages, image rendering, register/login/cookie persistence, card privacy, statements and settings. No purchase or payment was made.");
} finally {
  await browser.close();
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL }); await client.connect();
  await client.query("DELETE FROM customers WHERE username = ANY($1::text[]) AND NOT EXISTS(SELECT 1 FROM orders WHERE customer_id=customers.id)", [users]);
  await client.end();
}
