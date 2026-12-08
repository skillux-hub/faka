import { createHash, timingSafeEqual } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { createEpayAdapter, epaySign } from "./epay.js";

test("epay sign ignores empty values and sign itself", () => {
  const params = {
    pid: "1001",
    type: "alipay",
    out_trade_no: "F1",
    money: "10.00",
    name: "card",
    sign: "ignored",
    sign_type: "MD5",
    empty: "",
  };
  const sign = epaySign(params, "secret");
  const again = epaySign({ ...params, sign: "something-else" }, "secret");
  assert.equal(sign, again);
  assert.equal(sign, createHash("md5").update("money=10.00&name=card&out_trade_no=F1&pid=1001&type=alipaysecret").digest("hex"));
  const left = Buffer.from(sign);
  const right = Buffer.from(again);
  assert.equal(timingSafeEqual(left, right), true);
});

test("epay validates merchant, signature, status and trade number", () => {
  const adapter = createEpayAdapter();
  const config = { pid: "1001", key: "secret", gateway: "https://example.com" };
  const sign = (params: Record<string, string>) => ({ ...params, sign: epaySign(params, config.key) });
  const notice = { pid: "1001", out_trade_no: "F1", trade_no: "T1", money: "10.00", trade_status: "TRADE_SUCCESS", sign_type: "MD5" };
  assert.deepEqual(adapter.verifyNotify(sign(notice), config), { orderNo: "F1", tradeNo: "T1", amountFen: 1000 });
  for (const change of [{ pid: "1002" }, { trade_no: "" }, { trade_status: "WAIT_BUYER_PAY" }, { sign_type: "RSA" }]) {
    assert.throws(() => adapter.verifyNotify(sign({ ...notice, ...change }), config));
  }
  assert.throws(() => adapter.verifyNotify({ ...sign(notice), money: "9.00" }, config));
});

test("epay selects WeChat and parses refund status instead of message text", async () => {
  const adapter = createEpayAdapter();
  const config = { pid: "1001", key: "secret", gateway: "https://example.com" };
  const payment = await adapter.createPayment({ orderNo: "F1", amountFen: 1000, title: "card", notifyUrl: "https://example.com/notify", returnUrl: "https://example.com/return", paymentType: "wxpay" }, config);
  assert.equal(new URL(payment.payUrl).searchParams.get("type"), "wxpay");
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ code: -1, msg: "unsuccessful" }));
    assert.equal(await adapter.refund({ orderNo: "F1", tradeNo: "T1", amountFen: 1000 }, config), "manual");
    globalThis.fetch = async () => new Response(JSON.stringify({ code: 0, msg: "ok" }));
    assert.equal(await adapter.refund({ orderNo: "F1", tradeNo: "T1", amountFen: 1000 }, config), "done");
  } finally { globalThis.fetch = original; }
});
