import { config } from "./config.js";
import { createEpayAdapter } from "./providers/epay.js";
import { createClosedIssuer, createStubIssuer, createStubPay } from "./providers/stub.js";
import { createTreasury } from "./providers/treasury.js";
import { createStubTreasury } from "./providers/treasury-stub.js";
import { createOkxTreasury } from "./providers/okx.js";
import { createCoinepayIssuer } from "./providers/coinepay.js";
import { createDogpayIssuer } from "./providers/dogpay.js";
import type { IssuerAdapter, PayAdapter, ProviderConfig, TreasuryAdapter } from "./providers/types.js";

const payAdapters = new Map<string, PayAdapter>([
  ["stub", createStubPay(config.PUBLIC_WEB_URL)],
  ["epay", createEpayAdapter()],
]);

const issuerAdapters = new Map<string, IssuerAdapter>([
  ["stub", createStubIssuer()],
  ["coinepay", createCoinepayIssuer()],
  ["dogpay", createDogpayIssuer()],
  ["cryptocardium", createClosedIssuer("cryptocardium")],
]);

const treasuryAdapters = new Map<string, TreasuryAdapter>([
  ["stub", createStubTreasury()],
  ["okx", createOkxTreasury()],
  ["bitget", createTreasury("bitget", "Bitget 补仓接口留到下一期", false)],
  ["gate", createTreasury("gate", "Gate 补仓接口留到下一期", false)],
]);

export function payAdapter(code: string): PayAdapter {
  const adapter = payAdapters.get(code);
  if (!adapter) throw Object.assign(new Error("未知收款厂家"), { status: 404, code: "unknown_provider" });
  return adapter;
}

export function issuerAdapter(code: string): IssuerAdapter {
  const adapter = issuerAdapters.get(code);
  if (!adapter) throw Object.assign(new Error("未知发卡厂家"), { status: 404, code: "unknown_provider" });
  return adapter;
}

export function registerIssuer(adapter: IssuerAdapter) {
  issuerAdapters.set(adapter.code, adapter);
}

export function registerTreasury(adapter: TreasuryAdapter) {
  treasuryAdapters.set(adapter.code, adapter);
}

export function treasuryAdapter(code: string): TreasuryAdapter {
  const adapter = treasuryAdapters.get(code);
  if (!adapter) throw Object.assign(new Error("未知补仓厂家"), { status: 404, code: "unknown_provider" });
  return adapter;
}

export function asConfig(value: unknown): ProviderConfig {
  if (!value || typeof value !== "object") return {};
  const config: ProviderConfig = {};
  for (const [key, entry] of Object.entries(value)) {
    config[key] = entry == null ? "" : String(entry);
  }
  return config;
}

export function adapterReady(domain: "pay" | "treasury" | "issuer", code: string, rawConfig: unknown) {
  if (code === "stub" && !config.DEV_MOCK_PAY) return false;
  const parsed = asConfig(rawConfig);
  if (domain === "pay") return payAdapter(code).ready(parsed);
  if (domain === "issuer") return issuerAdapter(code).ready(parsed);
  return treasuryAdapter(code).ready(parsed);
}

const secretKeys = ["key", "secret", "token", "password", "passphrase"];

export function maskConfig(rawConfig: unknown) {
  const parsed = asConfig(rawConfig);
  return Object.fromEntries(
    Object.entries(parsed).map(([key, value]) => [key, secretKeys.includes(key) && value ? "已设置" : value]),
  );
}
