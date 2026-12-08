import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import { config as loadEnv } from "dotenv";

loadEnv({ quiet: true });
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch({ headless: true });
await mkdir("data/screenshots", { recursive: true });
const failures = [];
try {
  const login = await fetch("http://127.0.0.1:3001/admin/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "admin", password: process.env.ADMIN_TOKEN }),
  });
  assert.equal(login.ok, true, "Admin login failed");
  const { token } = await login.json();
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript((value) => sessionStorage.setItem("faka-admin-session", value), token);
    const page = await context.newPage();
    page.on("pageerror", (error) => failures.push(error.message));
    await page.goto("http://localhost:3002/treasury");
    await page.getByRole("heading", { name: "USDT 转账", exact: true }).waitFor();
    await page.getByRole("heading", { name: "低余额转账提醒" }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, "Treasury page overflows viewport");
    await page.screenshot({ path: `data/screenshots/treasury-${viewport.width}.png`, fullPage: true });
    await page.goto("http://localhost:3002/cards");
    await page.getByRole("heading", { name: "虚拟卡库存", exact: true }).waitFor();
    await page.getByRole("heading", { name: "卡库存明细", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, "Card stock page overflows viewport");
    await page.screenshot({ path: `data/screenshots/cards-${viewport.width}.png`, fullPage: true });
    for (const [path, heading] of [["/treasury/providers", "USDT 转出账户"], ["/payments/providers", "支付厂家管理"], ["/cards/providers", "虚拟卡厂家管理"], ["/treasury/ledger", "USDT 流水"], ["/payments", "支付流水"], ["/cards/purchases", "虚拟卡采购"]]) {
      await page.goto(`http://localhost:3002${path}`);
      await page.getByRole("heading", { name: heading, exact: true }).waitFor();
      if (path.endsWith("providers")) {
        await page.getByRole("button", { name: "编辑", exact: true }).first().click();
        await page.getByLabel("厂家名称", { exact: true }).waitFor();
        assert.equal(await page.getByRole("button", { name: "保存厂家" }).isEnabled(), true);
        await page.getByRole("button", { name: "关闭编辑" }).click();
      } else if (path.endsWith("purchases")) {
        await page.getByRole("heading", { name: "手动购卡", exact: true }).waitFor();
        await page.route("**/admin/api/cards/purchase", (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"ids":[]}' }));
        await page.getByLabel("数量", { exact: true }).fill("2");
        const request = page.waitForRequest((r) => r.url().endsWith("/admin/api/cards/purchase") && r.method() === "POST");
        await page.getByRole("button", { name: "购买虚拟卡", exact: true }).click();
        assert.equal((await request).postDataJSON().quantity, 2);
        await page.getByText("采购单已创建", { exact: true }).waitFor();
        await page.unroute("**/admin/api/cards/purchase");
      } else {
        await page.locator('[aria-busy="false"]').waitFor();
        await page.getByPlaceholder("搜索流水").fill("UI-NO-MATCH-TEST");
        await page.getByRole("button", { name: "查询", exact: true }).click();
        await page.getByRole("cell", { name: "暂无流水", exact: true }).waitFor();
        await page.getByPlaceholder("搜索流水").fill("");
        await page.getByRole("button", { name: "查询", exact: true }).click();
        await page.locator('[aria-busy="false"]').waitFor();
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${heading} overflows viewport`);
      await page.screenshot({ path: `data/screenshots/${path.slice(1).replaceAll("/", "-")}-${viewport.width}.png`, fullPage: true });
    }
    for (const [path, heading] of [["/", "业务概览"], ["/admins", "管理员"], ["/roles", "角色权限"], ["/logs", "操作日志"]]) {
      await page.goto(`http://localhost:3002${path}`);
      await page.getByRole("heading", { name: heading, exact: true }).waitFor();
      if (path === "/") {
        await page.getByText("最近订单待退款", { exact: true }).waitFor();
        for (const name of ["商品管理", "通道配置", "余额调整", "最近订单"]) {
          const tab = page.getByRole("tab", { name, exact: true });
          await tab.click();
          assert.equal(await tab.getAttribute("aria-selected"), "true");
          assert.equal(await page.getByRole("tabpanel").count(), 1);
          if (name === "商品管理") {
            const fields = await page.locator('form[id^="product-"]').first().evaluate((form) => [...new FormData(form).keys()]);
            assert.equal(fields.includes("yuan") && fields.includes("usdt"), true, "Product fields must remain associated with their save form");
          }
          if (name === "余额调整") {
            await page.route("**/admin/api/inventory", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
            await page.getByLabel("调整金额（USDT）").fill("1.000001");
            await page.getByLabel("调整原因").fill("UI test intercepted request");
            const submitted = page.waitForRequest((req) => req.url().endsWith("/admin/api/inventory") && req.method() === "POST");
            await page.getByRole("button", { name: "确认调整", exact: true }).click();
            assert.equal((await submitted).postDataJSON().amountMicro, "1000001");
            await page.waitForFunction(() => document.querySelector('input[placeholder="0.00"]')?.value === "");
            await page.unroute("**/admin/api/inventory");
          }
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${name} overflows viewport`);
        }
      }
      if (path === "/admins") {
        await page.locator('form[id^="admin-"]').first().waitFor();
        const fields = await page.locator('form[id^="admin-"]').first().evaluate((form) => [...new FormData(form).keys()]);
        assert.equal(fields.includes("displayName") && fields.includes("roleId") && fields.includes("password"), true, "Admin fields must remain associated with their save form");
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${heading} overflows viewport`);
      await page.screenshot({ path: `data/screenshots/admin-${path.slice(1) || "overview"}-${viewport.width}.png`, fullPage: true });
    }
    if (viewport.width < 760) {
      await page.getByRole("button", { name: "切换导航" }).click();
      await page.getByRole("link", { name: "转账与到账", exact: true }).click();
      await page.getByRole("heading", { name: "USDT 转账", exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: "切换导航" }).getAttribute("aria-expanded"), "false");
    }
    await page.getByRole("button", { name: "修改密码", exact: true }).click();
    await page.getByPlaceholder("原密码", { exact: true }).waitFor();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await page.goto("http://localhost:3000/checkout/chatgpt-plus");
    await page.getByRole("radio", { name: "微信支付" }).check();
    assert.equal(await page.getByRole("radio", { name: "微信支付" }).isChecked(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, "Checkout overflows viewport");
    await page.screenshot({ path: `data/screenshots/checkout-${viewport.width}.png`, fullPage: true });
    await context.close();
  }
  await fetch("http://127.0.0.1:3001/admin/api/auth/logout", { method: "POST", headers: { authorization: `Bearer ${token}` } });
  assert.deepEqual(failures, []);
  console.log("UI smoke passed: all admin pages, overview tabs, mobile navigation, password form and payment selection");
} finally { await browser.close(); }
