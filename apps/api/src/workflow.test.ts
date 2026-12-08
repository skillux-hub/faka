import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import test from "node:test";
import { config as loadEnv } from "dotenv";
import pg from "pg";

test("stocked virtual card workflow in an isolated schema", async (t) => {
  loadEnv({ path: resolve("../../.env"), quiet: true });
  loadEnv({ path: resolve(".env"), quiet: true });
  const schema = `test_${randomUUID().replaceAll("-", "")}`;
  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("options", `-c search_path=${schema}`);
  process.env.DATABASE_URL = url.toString();
  process.env.DEV_MOCK_PAY = "true";
  process.env.CARD_QUEUE_NAME = `card-issue-${schema}`;
  const { pool } = await import("./db.js");
  const { migrate } = await import("./migrate.js");
  const { createOrder, markPaid, issueCard, viewOrder, expireOrders, recoverOrders } = await import("./orders.js");
  const { treasuryOverview,checkReplenishment,createTransfer,submitTransfer,syncTransfer,confirmTransfer,cancelTransfer,mockTransfer,transferDetails,saveTreasurySettings }=await import("./transfers.js");
  const { listProviders, updateProvider, paymentLedger, usdtLedger } = await import("./management.js");
  const { switchProvider, saveProviderConfig } = await import("./admin.js");
  const { registerCustomer, loginCustomer, authenticateCustomer, logoutCustomer, customerOrders, claimCustomerOrder, updateCustomer } = await import("./customers.js");
  const { createCardPurchases, processCardPurchase, saveCardStockSettings, runCardPurchases, cardStockOverview } = await import("./card-stock.js");
  const { registerIssuer, registerTreasury } = await import("./registry.js");
  const { cardQueue, enqueueIssue } = await import("./queue.js");
  const secret = "test-secret";
  const row = async (orderNo: string) => (await pool.query("SELECT * FROM orders WHERE order_no = $1", [orderNo])).rows[0];
  const balance = async () => (await pool.query("SELECT * FROM usdt_balance WHERE id = 1")).rows[0];
  const buy = async (quantity: number) => {
    const result = await createCardPurchases({ slug: "chatgpt-plus", quantity, requestId: randomUUID() });
    for (const id of result.ids) await processCardPurchase(id);
    return result;
  };
  try {
    await migrate();
    await t.test("issuer queries keep upstream balance separate, cache errors and invalidate on configuration changes", async () => {
      const { syncIssuerStats, issuerStats } = await import("./issuer-queries.js");
      const { createCoinepayIssuer } = await import("./providers/coinepay.js");
      const keys = { appId: `cp_${'a'.repeat(28)}`, secret: 'b'.repeat(64) };
      await saveProviderConfig({ domain: "issuer", code: "coinepay", config: keys });
      let fail = false;
      registerIssuer({ code: 'coinepay', ready: () => false, queryReady: () => true,
        async issue() { throw new Error('No issuing in query tests'); },
        async getOverview() {
          if (fail) throw new Error(keys.secret);
          return { balances: [{ asset: 'USD', available: '120.123456789', frozen: '5', source: 'test' }],
            totalCards: 71, activeCards: 50, cardLimit: null, remainingQuota: null,
            warnings: [], fetchedAt: new Date().toISOString(), pan: 'must-not-persist' };
        },
      });
      const before = await balance();
      const first = await syncIssuerStats('coinepay');
      assert.equal(first.upstream.totalCards, 71);
      assert.equal(first.local.available, 0);
      assert.ok(!('pan' in first.upstream));
      assert.deepEqual(await balance(), before);
      await assert.rejects(switchProvider({ domain: 'issuer', code: 'coinepay' }), { code: 'provider_not_ready' });
      fail = true;
      const failed = await syncIssuerStats('coinepay');
      assert.ok(failed.error); assert.ok(!failed.error.includes(keys.secret));
      assert.equal(failed.upstream.totalCards, 71);
      assert.equal(failed.syncedAt.toISOString(), first.syncedAt.toISOString());
      await saveProviderConfig({ domain: 'issuer', code: 'coinepay', config: { secret: 'c'.repeat(64) } });
      assert.equal((await issuerStats('coinepay')).upstream, null);
      assert.ok((await listProviders('issuer')).find((p) => p.code === 'dogpay'));
      registerIssuer(createCoinepayIssuer());
    });
    await t.test("manual purchase is idempotent and consumes USDT only on card receipt", async () => {
      const input = { slug: "chatgpt-plus", quantity: 3, requestId: randomUUID() };
      const [first, second] = await Promise.all([createCardPurchases(input), createCardPurchases(input)]);
      assert.deepEqual(first.ids.sort(), second.ids.sort());
      assert.equal((await balance()).available_micro, "434000000");
      assert.equal((await balance()).held_micro, "66000000");
      await Promise.all([processCardPurchase(first.ids[0]), processCardPurchase(first.ids[0])]);
      for (const id of first.ids) await processCardPurchase(id);
      assert.equal((await balance()).held_micro, "0");
      const overview = await cardStockOverview();
      assert.equal(overview.products.find((p) => p.slug === input.slug).available, 3);
      assert.ok(overview.cards.every((c) => c.lastFour && !("pan" in c) && !("cvv" in c)));
    });
    await t.test("payment checks, queue recovery and concurrent delivery never duplicate a card", async () => {
      const before = await balance();
      const a = await createOrder("chatgpt-plus", secret, "wxpay");
      const b = await createOrder("chatgpt-plus", secret);
      await assert.rejects(markPaid(a.orderNo, "A", a.priceCnyFen, "epay"), { code: "provider_mismatch" });
      await assert.rejects(markPaid(a.orderNo, "A", 1, "stub"), { code: "amount_mismatch" });
      await Promise.all([markPaid(a.orderNo, "A", a.priceCnyFen, "stub"), markPaid(a.orderNo, "A", a.priceCnyFen, "stub"), markPaid(b.orderNo, "B", b.priceCnyFen, "stub")]);
      const orderA = await row(a.orderNo);
      const orderB = await row(b.orderNo);
      await enqueueIssue(orderA.id);
      await (await cardQueue().getJob(orderA.id))!.remove();
      await recoverOrders();
      assert.ok(await cardQueue().getJob(orderA.id));
      await Promise.all([issueCard(orderA.id), issueCard(orderA.id), issueCard(orderB.id)]);
      assert.equal((await row(a.orderNo)).issue_attempts, 1);
      assert.equal((await viewOrder(a.orderNo, secret)).status, "delivered");
      assert.equal((await viewOrder(b.orderNo, secret)).status, "delivered");
      assert.notEqual((await row(a.orderNo)).issuer_card_id, (await row(b.orderNo)).issuer_card_id);
      assert.deepEqual(await balance(), before);
      await assert.rejects(markPaid(a.orderNo, "OTHER", a.priceCnyFen, "stub"), { code: "trade_mismatch" });
      await assert.rejects(viewOrder(a.orderNo, "wrong"), { code: "not_found" });
      await pool.query("UPDATE orders SET delivered_at = now() - interval '40 days' WHERE id = $1", [orderA.id]);
      assert.equal((await viewOrder(a.orderNo, secret)).card, null);
    });
    await t.test("last card race refunds the second customer without buying on the customer path", async () => {
      const before = await balance();
      const a = await createOrder("chatgpt-plus", secret);
      const b = await createOrder("chatgpt-plus", secret);
      await markPaid(a.orderNo, "LAST-A", a.priceCnyFen, "stub");
      await markPaid(b.orderNo, "LAST-B", b.priceCnyFen, "stub");
      await issueCard((await row(a.orderNo)).id);
      await issueCard((await row(b.orderNo)).id);
      assert.equal((await row(a.orderNo)).status, "delivered");
      assert.equal((await row(b.orderNo)).status, "refunded");
      assert.deepEqual(await balance(), before);
      await assert.rejects(createOrder("chatgpt-plus", secret), { code: "insufficient_card_stock" });
    });
    await t.test("expired payments refund and never consume stored cards", async () => {
      await buy(1);
      const before = await balance();
      const created = await createOrder("chatgpt-plus", secret);
      await pool.query("UPDATE orders SET quote_expires_at = now() - interval '1 minute' WHERE order_no = $1", [created.orderNo]);
      await expireOrders();
      await markPaid(created.orderNo, "LATE", created.priceCnyFen, "stub");
      await recoverOrders();
      assert.equal((await row(created.orderNo)).status, "refunded");
      await markPaid(created.orderNo, "LATE", created.priceCnyFen, "stub");
      assert.equal((await row(created.orderNo)).status, "refunded");
      assert.equal((await cardStockOverview()).products.find((p) => p.slug === "chatgpt-plus").available, 1);
      assert.deepEqual(await balance(), before);
    });
    await t.test("automatic purchase tops up cards, not customer USDT reservations", async () => {
      await saveCardStockSettings("chatgpt-plus", { autoBuy: true, minStock: 2, targetStock: 3 });
      await Promise.all([runCardPurchases(), runCardPurchases()]);
      await runCardPurchases();
      const product = (await cardStockOverview()).products.find((p) => p.slug === "chatgpt-plus");
      assert.equal(product.available, 3);
      assert.equal(product.purchasing, 0);
      await saveCardStockSettings("chatgpt-plus", { autoBuy: false, minStock: 2, targetStock: 3 });
    });
    await t.test("failed purchase releases USDT while unknown purchase retains it", async () => {
      const before = await balance();
      const failed = await createCardPurchases({ slug: "chatgpt-plus", quantity: 1, requestId: randomUUID() });
      await pool.query("UPDATE providers SET config = '{\"fail\":\"true\"}' WHERE domain = 'issuer' AND code = 'stub'");
      for (let i = 0; i < 3; i++) await processCardPurchase(failed.ids[0]);
      assert.equal((await pool.query("SELECT status FROM card_purchases WHERE id = $1", failed.ids)).rows[0].status, "failed");
      assert.deepEqual(await balance(), before);
      await pool.query("UPDATE providers SET config = '{}' WHERE domain = 'issuer' AND code = 'stub'");
      registerIssuer({ code: "uncertain", ready: () => true, issue: async () => { throw new Error("timeout"); } });
      const unknown = await createCardPurchases({ slug: "chatgpt-plus", quantity: 1, requestId: randomUUID() });
      await pool.query("UPDATE card_purchases SET provider = 'uncertain' WHERE id = $1", unknown.ids);
      for (let i = 0; i < 3; i++) await processCardPurchase(unknown.ids[0]);
      assert.equal((await pool.query("SELECT status FROM card_purchases WHERE id = $1", unknown.ids)).rows[0].status, "review");
      assert.equal((await balance()).held_micro, "22000000");
    });
    await t.test("stocked cards remain deliverable with an empty source balance", async () => {
      await pool.query("UPDATE usdt_balance SET available_micro=0 WHERE id=1");
      await assert.rejects(createCardPurchases({slug:"chatgpt-plus",quantity:1,requestId:randomUUID()}),{code:"insufficient_inventory"});
      const created=await createOrder("chatgpt-plus",secret);
      await markPaid(created.orderNo,"NO-USDT",created.priceCnyFen,"stub");
      assert.equal(await issueCard((await row(created.orderNo)).id),"delivered");
    });
    await t.test("USDT transfers submit once and credit only supplier receipt once",async()=>{
      const before=await balance();
      const input={requestId:randomUUID(),provider:"stub",amountMicro:"25000000"};
      const [a,b]=await Promise.all([createTransfer(input),createTransfer(input)]);
      assert.equal(a.id,b.id);assert.equal(a.status,"draft");assert.equal(a.feeMicro,"1000000");
      assert.deepEqual(await balance(),before);
      await assert.rejects(createTransfer({...input,amountMicro:"1"}),{code:"request_mismatch"});
      await assert.rejects(confirmTransfer(a.id,{verified:true,receipt:"fake",amountMicro:input.amountMicro}),{code:"bad_status"});
      await Promise.all([submitTransfer(a.id),submitTransfer(a.id)]);
      assert.equal((await transferDetails(a.id)).status,"processing");
      await assert.rejects(cancelTransfer(a.id),{code:"bad_status"});
      await assert.rejects(mockTransfer(a.id,{action:"received"}),{code:"bad_status"});
      await mockTransfer(a.id,{action:"sent"});
      assert.equal((await transferDetails(a.id)).status,"awaiting_credit");assert.deepEqual(await balance(),before);
      await Promise.all([mockTransfer(a.id,{action:"received"}),syncTransfer(a.id)]);
      await syncTransfer(a.id);
      assert.equal(BigInt((await balance()).available_micro)-BigInt(before.available_micro),25000000n);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM usdt_ledger WHERE ref_id=$1",[a.id])).rows[0].n,1);
      await confirmTransfer(a.id,{verified:true,receipt:`mock-supplier-${a.id}`,amountMicro:input.amountMicro});
      await assert.rejects(confirmTransfer(a.id,{verified:true,receipt:"different",amountMicro:input.amountMicro}),{code:"receipt_mismatch"});
      const ledger=await usdtLedger({q:`mock-supplier-${a.id}`});assert.equal(ledger.total,1);assert.equal(ledger.items[0].amount,input.amountMicro);
      const draft=await createTransfer({...input,requestId:randomUUID()});await cancelTransfer(draft.id);assert.equal((await submitTransfer(draft.id)).status,"cancelled");
      await saveTreasurySettings({thresholdMicro:"200000000",targetMicro:"300000000",autoEnabled:true});
      await Promise.all([checkReplenishment(),checkReplenishment()]);
      const pending=(await treasuryOverview()).transfers.filter((v)=>v.status==="draft");
      assert.equal(pending.length,1);assert.equal(pending[0].withdrawalId,null);
      assert.equal((await balance()).available_micro,"25000000");
      await cancelTransfer(pending[0].id);await saveTreasurySettings({thresholdMicro:"100000000",targetMicro:"500000000",autoEnabled:false});
    });
    await t.test("unknown withdrawal outcomes never resubmit and mismatched destinations never credit",async()=>{
      const before=await balance();let submits=0;let found=false;let mismatch=false;
      registerTreasury({code:"contract",message:"test",ready:()=>true,
        prepareTransfer:async()=>({feeMicro:"1000000",availableMicro:"1000000000"}),
        submitTransfer:async()=>{submits++;throw new Error("timeout after acceptance");},
        queryTransfer:async(input)=>found?{found:true,withdrawalId:"UPSTREAM-1",status:"sent",txId:"UPSTREAM-TX-1",amountMicro:input.amountMicro,chain:input.chain,toAddress:mismatch?"OTHER":input.toAddress}:{found:false}});
      await pool.query(`INSERT INTO providers(domain,code,name,config) VALUES('treasury','contract','Test','{"chain":"USDT-TRC20","toAddress":"TEST-ADDRESS","recipientIssuer":"stub"}')`);
      const input={requestId:randomUUID(),provider:"contract",amountMicro:"1000000"};
      const draft=await createTransfer(input);await submitTransfer(draft.id);assert.equal(submits,1);
      await Promise.all([submitTransfer(draft.id),syncTransfer(draft.id)]);
      assert.equal(submits,1);assert.equal((await transferDetails(draft.id)).status,"review");assert.deepEqual(await balance(),before);
      found=true;mismatch=true;await syncTransfer(draft.id);assert.equal((await transferDetails(draft.id)).status,"review");assert.deepEqual(await balance(),before);
      mismatch=false;await syncTransfer(draft.id);assert.equal((await transferDetails(draft.id)).status,"awaiting_credit");
      await Promise.all([confirmTransfer(draft.id,{verified:true,receipt:"supplier-receipt",amountMicro:input.amountMicro}),syncTransfer(draft.id)]);
      assert.equal((await transferDetails(draft.id)).status,"completed");
      assert.equal(BigInt((await balance()).available_micro)-BigInt(before.available_micro),1000000n);
      assert.equal(submits,1);
    });
    await t.test("provider management protects defaults and never exposes credentials", async () => {
      await assert.rejects(updateProvider({ domain: "pay", code: "stub", name: "Mock", enabled: false }), { code: "default_provider" });
      await updateProvider({ domain: "pay", code: "epay", name: "易支付测试", enabled: false });
      await assert.rejects(switchProvider({ domain: "pay", code: "epay" }), { code: "not_found" });
      await saveProviderConfig({ domain: "pay", code: "epay", config: { key: "private-test-key" } });
      const providers = await listProviders("pay");
      assert.equal(providers.find((p) => p.code === "epay").config.key, "已设置");
      await saveProviderConfig({ domain: "pay", code: "epay", config: { key: "" } });
      assert.equal((await pool.query("SELECT config->>'key' AS key FROM providers WHERE domain = 'pay' AND code = 'epay'")).rows[0].key, "private-test-key");
      await Promise.all([switchProvider({ domain: "pay", code: "stub" }), switchProvider({ domain: "pay", code: "stub" })]);
      assert.equal((await listProviders("pay")).filter((p) => p.is_default).length, 1);
      await assert.rejects(listProviders("invalid"));
    });
    await t.test("payment ledger separates successful receipts and completed refunds", async () => {
      const all = await paymentLedger({});
      const payments = await paymentLedger({ kind: "payment", provider: "stub" });
      const refunds = await paymentLedger({ kind: "refund" });
      assert.ok(payments.total > 0 && refunds.total > 0);
      assert.equal(all.total, payments.total + refunds.total);
      assert.ok(payments.items.every((v: { amount: string; trade_no: string }) => BigInt(v.amount) > 0n && v.trade_no));
      assert.ok(refunds.items.every((v: { amount: string; status: string }) => BigInt(v.amount) < 0n && v.status === "refunded"));
      assert.equal((await paymentLedger({ q: "LAST-B" })).total, 2);
      assert.equal((await paymentLedger({ page: 2 })).items.length, 0);
      assert.equal((await paymentLedger({ q: "' OR 1=1 --" })).total, 0);
      assert.ok(all.items.every((v: Record<string, unknown>) => !("lookup_hash" in v) && !("card_ciphertext" in v)));
      await assert.rejects(paymentLedger({ page: -1 }));
    });
    await t.test("customer sessions, ownership and historical order claiming are isolated", async () => {
      const alice = await registerCustomer({ username: "alice", displayName: "Alice", password: "123456" });
      const bob = await registerCustomer({ username: "bob", displayName: "Bob", password: "123456" });
      await assert.rejects(registerCustomer({ username: "ALICE", displayName: "Duplicate", password: "123456" }), { code: "username_taken" });
      await assert.rejects(loginCustomer({ username: "alice", password: "wrong-password" }), { code: "bad_credentials" });
      const auth = await loginCustomer({ username: "ALICE", password: "123456" });
      assert.equal((await authenticateCustomer(auth.token)).id, alice.user.id);
      assert.ok(!(await pool.query("SELECT token_hash FROM customer_sessions WHERE customer_id=$1", [alice.user.id])).rows.some((v: { token_hash: string }) => v.token_hash === auth.token));
      const owned = await createOrder("chatgpt-plus", secret, "alipay", alice.user.id);
      assert.equal((await viewOrder(owned.orderNo, "", alice.user.id)).orderNo, owned.orderNo);
      await assert.rejects(viewOrder(owned.orderNo, secret, bob.user.id), { code: "not_found" });
      await assert.rejects(claimCustomerOrder(bob.user.id, { orderNo: owned.orderNo, passphrase: secret }), { code: "not_found" });
      const legacy = await createOrder("chatgpt-plus", secret);
      await assert.rejects(claimCustomerOrder(alice.user.id, { orderNo: legacy.orderNo, passphrase: "wrong-secret" }), { code: "not_found" });
      await Promise.all([claimCustomerOrder(alice.user.id, { orderNo: legacy.orderNo, passphrase: secret }), claimCustomerOrder(alice.user.id, { orderNo: legacy.orderNo, passphrase: secret })]);
      assert.equal((await customerOrders(alice.user.id, {})).total, 2);
      assert.equal((await customerOrders(bob.user.id, {})).total, 0);
      await markPaid(owned.orderNo, "CUSTOMER-PAID", owned.priceCnyFen, "stub");
      await issueCard((await row(owned.orderNo)).id);
      assert.equal((await customerOrders(alice.user.id, { cards: "true" })).total, 1);
      const list = await customerOrders(alice.user.id, { cards: "true" });
      assert.ok(list.items.every((v: Record<string, unknown>) => !("pan" in v) && !("cvv" in v) && !("card_ciphertext" in v)));
      assert.ok((await viewOrder(owned.orderNo, "", alice.user.id)).card);
      await pool.query("UPDATE orders SET delivered_at=now()-interval '40 days' WHERE order_no=$1", [owned.orderNo]);
      assert.equal((await viewOrder(owned.orderNo, "", alice.user.id)).card, null);
      await updateCustomer(alice.user.id, { displayName: "New Alice" });
      assert.equal((await authenticateCustomer(auth.token)).displayName, "New Alice");
      await assert.rejects(updateCustomer(alice.user.id, { oldPassword: "wrong", newPassword: "abcdef" }), { code: "bad_password" });
      await updateCustomer(alice.user.id, { oldPassword: "123456", newPassword: "abcdef" });
      await assert.rejects(authenticateCustomer(auth.token), { code: "unauthorized" });
      await assert.rejects(authenticateCustomer(alice.token), { code: "unauthorized" });
      const changed = await loginCustomer({ username: "alice", password: "abcdef" });
      await logoutCustomer(changed.token);
      await assert.rejects(authenticateCustomer(changed.token), { code: "unauthorized" });
    });
  } finally {
    const redis = await cardQueue().client;
    await cardQueue().obliterate({ force: true });
    await cardQueue().close();
    await redis.quit();
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
