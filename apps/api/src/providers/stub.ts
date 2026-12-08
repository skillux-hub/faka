import { createHash } from "node:crypto";
import type { IssuedCard, IssuerAdapter, PayAdapter } from "./types.js";

function digits(seed: string, length: number): string {
  const hash = createHash("sha256").update(seed).digest();
  let value = "";
  for (let index = 0; index < length; index += 1) {
    value += String(hash[index % hash.length] % 10);
  }
  return value;
}

export function createStubPay(webUrl: string): PayAdapter {
  return {
    code: "stub",
    ready() {
      return true;
    },
    async createPayment(input) {
      const payUrl = new URL("/pay/mock", webUrl);
      payUrl.searchParams.set("orderNo", input.orderNo);
      return { payUrl: payUrl.toString() };
    },
    verifyNotify(params) {
      if (params.mock !== "1" || !params.out_trade_no) {
        throw Object.assign(new Error("模拟通知无效"), { status: 400, code: "bad_notify" });
      }
      return {
        orderNo: params.out_trade_no,
        tradeNo: params.trade_no || `stub-${params.out_trade_no}`,
        amountFen: Number(params.amount_fen),
      };
    },
    async refund() {
      return "done";
    },
  };
}

export function createStubIssuer(): IssuerAdapter {
  return {
    code: "stub",
    ready() {
      return true;
    },
    async issue(input, config): Promise<IssuedCard> {
      if (config.fail === "true") {
        throw Object.assign(new Error("模拟厂家拒绝开卡，未扣款"), { safeToRefund: true });
      }
      return {
        cardId: `stub_${input.orderNo}`,
        pan: `4242${digits(input.orderNo, 12)}`,
        exp: "12/30",
        cvv: digits(`${input.orderNo}:cvv`, 3),
        holder: "FAKA",
        test: true,
      };
    },
  };
}

export function createClosedIssuer(code: string): IssuerAdapter {
  return {
    code,
    ready() {
      return false;
    },
    async issue() {
      throw Object.assign(new Error("发卡厂家尚未接入"), { status: 503, code: "provider_not_ready" });
    },
  };
}
