import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import { config } from "dotenv";

config({ quiet: true });
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const login = await fetch("http://127.0.0.1:3001/admin/api/auth/login", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ username: "admin", password: process.env.ADMIN_TOKEN }),
});
assert.equal(login.ok, true);
const { token } = await login.json();
const providers = [
  { code: "coinepay", name: "Coinepay", config: { appId: "cp_mock", secret: "已设置", headerId: "hdr_1", packageId: "pkg_2", firstDepositAmount: "" } },
  { code: "dogpay", name: "DogPay", config: { environment: "sandbox", appId: "mock", secret: "已设置", entityId: "" } },
].map((p) => ({ ...p, domain: "issuer", enabled: true, is_default: false, ready: false, queryReady: true, querySupported: true }));
const stats = (code, failed = false) => ({
  local: { total: 15, available: 8, sold: 7 }, syncedAt: "2026-10-13T03:00:00.000Z", attemptedAt: "2026-10-13T03:00:01.000Z",
  error: failed ? "同步失败，请检查厂家凭证、权限、配置或网络；之前的数据未更新" : null,
  upstream: { balances: [{ asset: code === "dogpay" ? "USD" : "USDT", available: "123.123456789", frozen: code === "dogpay" ? "5.00" : null }],
    totalCards: 251, activeCards: 120, remainingQuota: code === "dogpay" ? 49 : null, cardLimit: code === "dogpay" ? 300 : null,
    warnings: code === "dogpay" ? ["卡片数量仅统计虚拟卡；开卡额度涵盖账户全部卡种"] : ["厂家未提供剩余开卡额度接口"] },
});
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE } : {}) });
await mkdir("data/screenshots", { recursive: true });
const errors = [];
try {
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript((value) => sessionStorage.setItem("faka-admin-session", value), token);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    let failNext = false;
    let saved = null;
    await page.route("**/admin/api/providers?domain=issuer", (route) => route.fulfill({ json: { providers } }));
    await page.route("**/admin/api/issuers/**", (route) => {
      const url = new URL(route.request().url());
      const code = url.pathname.split("/")[4];
      if (url.pathname.endsWith("/sync")) assert.equal(route.request().method(), "POST");
      return route.fulfill({ json: stats(code, failNext && url.pathname.endsWith("/sync")) });
    });
    await page.route("**/admin/api/providers/config", (route) => { saved = route.request().postDataJSON(); return route.fulfill({ json: {} }); });
    await page.goto("http://localhost:3002/cards/providers");
    const coinepay = page.getByRole("row").filter({ has: page.getByText("Coinepay", { exact: true }) });
    const dogpay = page.getByRole("row").filter({ has: page.getByText("DogPay", { exact: true }) });
    await coinepay.getByRole("button", { name: "同步", exact: true }).waitFor();
    assert.equal(await coinepay.getByRole("button", { name: "设为默认" }).isEnabled(), false);
    await coinepay.getByRole("button", { name: "同步", exact: true }).click();
    await page.getByRole("heading", { name: "Coinepay · 账户概况", exact: true }).waitFor();
    assert.match(await coinepay.innerText(), /123\.123456789/);
    await dogpay.getByRole("button", { name: "同步", exact: true }).click();
    await page.getByRole("heading", { name: "DogPay · 账户概况", exact: true }).waitFor();
    assert.match(await dogpay.innerText(), /49/);
    await dogpay.getByRole("button", { name: "编辑", exact: true }).click();
    assert.equal(await page.getByLabel("Secret Key", { exact: true }).inputValue(), "");
    await page.getByLabel("接口环境").selectOption("production");
    await page.getByRole("button", { name: "保存配置", exact: true }).click();
    await page.getByText("已保存", { exact: true }).waitFor();
    assert.equal(saved.config.environment, "production");
    assert.equal(saved.config.secret, "");
    await dogpay.getByRole("button", { name: "同步", exact: true }).click();
    await page.getByRole("heading", { name: "DogPay · 账户概况", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.locator(".table-scroll").evaluate((element) => { element.scrollLeft = 0; });
    await page.screenshot({ path: `data/screenshots/issuer-queries-${viewport.width}.png`, fullPage: true });
    failNext = true;
    await coinepay.getByRole("button", { name: "同步", exact: true }).click();
    await page.getByText("同步失败，数据未更新", { exact: true }).waitFor();
    assert.match(await coinepay.innerText(), /123\.123456789/);
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log("Issuer overview desktop/mobile, sync failure, currency precision and configuration controls passed; all supplier requests intercepted.");
} finally { await browser.close(); }
