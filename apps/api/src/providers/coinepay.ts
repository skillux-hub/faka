import { createHash, createHmac, randomBytes } from "node:crypto";
import { z } from "zod";
import type { IssuerAdapter, IssuerOverview, ProviderConfig } from "./types.js";

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const decimal = z.string().regex(/^\d+(\.\d{1,18})?$/);
const pageResult = z.object({ total: count });
const base = "https://api.coinepay.net";

function queryReady(cfg: ProviderConfig) {
  return /^cp_[a-f0-9]{28}$/.test(cfg.appId ?? "") && /^[a-f0-9]{64}$/i.test(cfg.secret ?? "");
}

export function coinepaySignature(path: string, body: string, timestamp: string, nonce: string, secret: string) {
  const hash = createHash("sha256").update(body).digest("hex");
  return createHmac("sha256", secret).update(`POST\n${path}\n\n${timestamp}\n${nonce}\n${hash}`).digest("hex");
}

export function createCoinepayIssuer(transport: typeof fetch = fetch): IssuerAdapter {
  async function call(cfg: ProviderConfig, endpoint: string, input: unknown): Promise<unknown> {
    const path = `/api/v1/openapi/${endpoint}`;
    const body = JSON.stringify(input);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = randomBytes(16).toString("hex");
    let response: Response;
    try {
      response = await transport(base + path, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15000), body,
        headers: { "content-type": "application/json", "X-App-Id": cfg.appId, "X-Timestamp": timestamp,
          "X-Nonce": nonce, "X-Signature": coinepaySignature(path, body, timestamp, nonce, cfg.secret) },
      });
    } catch { throw new Error("Coinepay 查询超时或网络不可用"); }
    let result;
    try { result = z.object({ code: z.number(), message_key: z.string().optional(), data: z.unknown() }).parse(await response.json()); }
    catch { throw new Error("Coinepay 返回数据格式不正确"); }
    if (!response.ok || result.code !== 200) {
      const code = (result.message_key ?? String(response.status)).replace(/[^a-zA-Z0-9_]/g, "").slice(0, 80);
      throw new Error(`Coinepay 查询失败：${code}`);
    }
    return result.data;
  }

  async function balances(cfg: ProviderConfig): Promise<IssuerOverview["balances"]> {
    if (!/^hdr_\d+$/.test(cfg.headerId ?? "") || !/^pkg_\d+$/.test(cfg.packageId ?? "")) {
      throw new Error("账户余额查询需要配置有效的卡头 ID 和套餐 ID");
    }
    const input = { header_id: cfg.headerId, package_id: cfg.packageId,
      ...(cfg.firstDepositAmount ? { first_deposit_amount: z.string().regex(/^\d+$/).parse(cfg.firstDepositAmount) } : {}) };
    const data = z.object({ pay_asset_symbol: z.string().min(1).max(12), wallet_balance: decimal,
      usd_balance: decimal.optional() }).parse(await call(cfg, "card/first_deposit/preview", input));
    const rows: IssuerOverview["balances"] = [{ asset: data.pay_asset_symbol, available: data.wallet_balance, frozen: null, source: "first_deposit_preview" }];
    if (data.pay_asset_symbol !== "USD" && data.usd_balance !== undefined) {
      rows.push({ asset: "USD", available: data.usd_balance, frozen: null, source: "first_deposit_preview" });
    }
    return rows;
  }

  return {
    code: "coinepay", queryReady,
    // Procurement requires product mappings and persistent asynchronous issuance state.
    ready: () => false,
    async issue() { throw Object.assign(new Error("Coinepay 查询已接入，采购尚未开通"), { code: "provider_not_ready", safeToRefund: true }); },
    async getOverview(cfg) {
      if (!queryReady(cfg)) throw new Error("请先配置 Coinepay App ID 和 Secret");
      const result: IssuerOverview = { balances: [], totalCards: null, activeCards: null, remainingQuota: null,
        cardLimit: null, fetchedAt: new Date().toISOString(), warnings: ["厂家未提供剩余开卡额度接口"] };
      const tasks = await Promise.allSettled([
        balances(cfg),
        call(cfg, "cards/list", { statuses: [1, 2, 3, 4, 5, 6], page: 1, page_size: 1 }).then((data) => pageResult.parse(data).total),
        call(cfg, "cards/list", { usable_only: true, page: 1, page_size: 1 }).then((data) => pageResult.parse(data).total),
      ]);
      for (const [index, task] of tasks.entries()) {
        if (task.status === "rejected") {
          result.warnings.push(index === 0 && (!cfg.headerId || !cfg.packageId) ? "配置卡头和套餐后可查询账户余额" : `${["账户余额", "虚拟卡总数", "可用虚拟卡数量"][index]}查询失败，请检查凭证、权限与配置`);
        } else if (index === 0) result.balances = task.value as IssuerOverview["balances"];
        else if (index === 1) result.totalCards = task.value as number;
        else result.activeCards = task.value as number;
      }
      if (tasks.every((task) => task.status === "rejected")) throw new Error("Coinepay 查询失败，请检查凭证、权限与配置");
      result.fetchedAt = new Date().toISOString();
      return result;
    },
  };
}
