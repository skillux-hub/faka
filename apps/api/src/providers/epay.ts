import { createHash, timingSafeEqual } from "node:crypto";
import { fenToYuan, yuanToFen } from "@faka/shared";
import type { PayAdapter } from "./types.js";

export function epaySign(params: Record<string, string>, key: string): string {
  const raw = Object.keys(params)
    .filter((name) => name !== "sign" && name !== "sign_type" && params[name] !== "")
    .sort()
    .map((name) => `${name}=${params[name]}`)
    .join("&");
  return createHash("md5").update(raw + key).digest("hex");
}

function safeEqual(leftText: string, rightText: string): boolean {
  const left = Buffer.from(leftText);
  const right = Buffer.from(rightText);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function createEpayAdapter(): PayAdapter {
  return {
    code: "epay",
    ready(config) {
      return Boolean(config.pid && config.key && config.gateway);
    },
    async createPayment(input, config) {
      const gateway = config.gateway.replace(/\/$/, "");
      const params: Record<string, string> = {
        pid: config.pid ?? "",
        type: input.paymentType || config.type || "alipay",
        out_trade_no: input.orderNo,
        notify_url: input.notifyUrl,
        return_url: input.returnUrl,
        name: input.title,
        money: fenToYuan(input.amountFen),
        sign_type: "MD5",
      };
      params.sign = epaySign(params, config.key ?? "");
      return { payUrl: `${gateway}/submit.php?${new URLSearchParams(params).toString()}` };
    },
    verifyNotify(params, config) {
      if (!config.pid || !config.key || params.pid !== config.pid || !params.trade_no ||
          (params.sign_type && params.sign_type !== "MD5")) {
        throw Object.assign(new Error("支付通知参数不正确"), { status: 400, code: "bad_notify" });
      }
      const expected = epaySign(params, config.key ?? "");
      if (!params.sign || !safeEqual(params.sign.toLowerCase(), expected.toLowerCase())) {
        throw Object.assign(new Error("签名不正确"), { status: 400, code: "bad_sign" });
      }
      if (params.trade_status !== "TRADE_SUCCESS") {
        throw Object.assign(new Error("支付未成功"), { status: 400, code: "not_paid" });
      }
      if (!params.out_trade_no) {
        throw Object.assign(new Error("缺少订单号"), { status: 400, code: "bad_notify" });
      }
      return {
        orderNo: params.out_trade_no,
        tradeNo: params.trade_no ?? "",
        amountFen: yuanToFen(params.money ?? ""),
      };
    },
    async refund(input, config) {
      const gateway = (config.gateway ?? "").replace(/\/$/, "");
      const body = new URLSearchParams({
        pid: config.pid ?? "",
        key: config.key ?? "",
        out_trade_no: input.orderNo,
        money: fenToYuan(input.amountFen),
      });
      try {
        const response = await fetch(`${gateway}/api.php?act=refund`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body,
          signal: AbortSignal.timeout(15000),
        });
        const result = await response.json() as { code?: number };
        if (response.ok && result.code === Number(config.refundSuccessCode ?? "0")) return "done";
      } catch {
        return "manual";
      }
      return "manual";
    },
  };
}
