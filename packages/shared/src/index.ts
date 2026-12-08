import { z } from "zod";

export const providerDomains = ["pay", "treasury", "issuer"] as const;
export type ProviderDomain = (typeof providerDomains)[number];

export const orderStatuses = [
  "pending_payment",
  "inventory_held",
  "issuing",
  "delivered",
  "refunded",
  "refund_pending",
  "closed",
] as const;
export type OrderStatus = (typeof orderStatuses)[number];

export const orderStatusLabel: Record<OrderStatus, string> = {
  pending_payment: "待支付",
  inventory_held: "已支付，等待发货",
  issuing: "发货中",
  delivered: "已交付",
  refunded: "已退款",
  refund_pending: "退款处理中",
  closed: "已关闭",
};

export const createOrderSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{1,80}$/),
  passphrase: z.string().min(6).max(64),
  paymentType: z.enum(["alipay", "wxpay"]).default("alipay"),
});
export type CreateOrderRequest = z.infer<typeof createOrderSchema>;

export type PublicProduct = {
  slug: string;
  name: string;
  summary: string;
  description: string;
  priceCnyFen: number;
  stock: number;
};

export type CreateOrderResponse = {
  orderNo: string;
  payUrl: string;
  priceCnyFen: number;
  expiresAt: string;
};

export type CardSecret = {
  pan: string;
  exp: string;
  cvv: string;
  holder: string;
  test: boolean;
};

export type OrderView = {
  orderNo: string;
  status: OrderStatus;
  statusLabel: string;
  productName: string;
  priceCnyFen: number;
  expiresAt: string;
  card: CardSecret | null;
  cardExpiresAt?: string | null;
};

export function formatCny(fen: number): string {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
  }).format(fen / 100);
}

export function yuanToFen(input: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(input)) {
    throw new Error("金额格式不正确");
  }
  const [yuan, frac = ""] = input.split(".");
  return Number(yuan) * 100 + Number((frac + "00").slice(0, 2));
}

export function fenToYuan(fen: number): string {
  const yuan = Math.floor(fen / 100);
  const frac = String(fen % 100).padStart(2, "0");
  return `${yuan}.${frac}`;
}
