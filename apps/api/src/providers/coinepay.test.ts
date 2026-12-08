import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import test from "node:test";
import { createCoinepayIssuer } from "./coinepay.js";

const cfg = { appId: `cp_${"a".repeat(28)}`, secret: "b".repeat(64), headerId: "hdr_1", packageId: "pkg_2" };
const response = (data: unknown) => new Response(JSON.stringify({ code: 200, data }));

test("Coinepay signs exact request bytes and queries totals without opening cards", async () => {
  const nonces = new Set<string>();
  const transport: typeof fetch = async (url, options) => {
    const path = new URL(String(url)).pathname;
    assert.equal(new URL(String(url)).origin, "https://api.coinepay.net");
    assert.equal(options?.redirect, "error");
    const h = new Headers(options?.headers);
    const raw = String(options?.body);
    const hash = createHash("sha256").update(raw).digest("hex");
    const expected = createHmac("sha256", cfg.secret).update(["POST", path, "", h.get("X-Timestamp"), h.get("X-Nonce"), hash].join("\n")).digest("hex");
    assert.equal(h.get("X-Signature"), expected);
    assert.equal(h.get("X-App-Id"), cfg.appId);
    assert.ok(!nonces.has(h.get("X-Nonce")!)); nonces.add(h.get("X-Nonce")!);
    const input = JSON.parse(raw);
    if (path.endsWith("/preview")) {
      assert.deepEqual(input, { header_id: "hdr_1", package_id: "pkg_2" });
      return response({ pay_asset_symbol: "USDT", wallet_balance: "123.123456789", usd_balance: "4.00" });
    }
    assert.ok(path.endsWith("/cards/list"));
    assert.equal(input.page_size, 1);
    assert.equal(h.has("Idempotency-Key"), false);
    return response({ total: input.usable_only ? 231 : 1001 });
  };
  const adapter = createCoinepayIssuer(transport);
  assert.equal(adapter.ready(cfg), false);
  assert.equal(adapter.queryReady!(cfg), true);
  const data = await adapter.getOverview!(cfg);
  assert.equal(data.totalCards, 1001); assert.equal(data.activeCards, 231);
  assert.equal(data.remainingQuota, null);
  assert.equal(data.balances[0].available, "123.123456789");
  assert.equal(data.balances[0].frozen, null);
  assert.equal(data.balances[1].asset, "USD");
  assert.equal(nonces.size, 3);
  await assert.rejects(adapter.issue({ orderNo: "test", productSlug: "test", usdtMicro: 1n }, cfg), { code: "provider_not_ready" });
});

test("Coinepay missing balance configuration and partial failure are not fabricated zeros", async () => {
  const adapter = createCoinepayIssuer(async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    if (body.usable_only) return new Response('{"code":403,"data":null,"message_key":"forbidden"}', { status: 403 });
    return response({ total: 0 });
  });
  const data = await adapter.getOverview!({ appId: cfg.appId, secret: cfg.secret });
  assert.equal(data.totalCards, 0); assert.equal(data.activeCards, null);
  assert.deepEqual(data.balances, []);
  assert.ok(data.warnings.some((v) => v.includes("配置卡头")));
  assert.ok(data.warnings.some((v) => v.includes("数量查询失败")));
});

test("Coinepay rejects malformed results and missing credentials without leaking upstream secrets", async () => {
  let calls = 0;
  const adapter = createCoinepayIssuer(async () => { calls++; return response({ total: "123", secret: cfg.secret }); });
  await assert.rejects(adapter.getOverview!({}), /请先配置/); assert.equal(calls, 0);
  await assert.rejects(adapter.getOverview!(cfg), (error: Error) => !error.message.includes(cfg.secret) && error.message.includes("查询失败"));
});
