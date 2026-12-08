import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { IssuerAdapter, IssuerOverview, ProviderConfig } from './types.js';

// Official hosts: https://docs.dogpay.com/docs/environments-hosts.md
const hosts = new Set(['sandbox-api-v2.dogpay.com', 'api.dogpay.com']);
const prefix = '/open-api/v1';
const timeoutMs = 15_000;
const pageSize = 10;
const maxPages = 100;
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const amount = z.number().finite().refine(v => Math.abs(v) <= Number.MAX_SAFE_INTEGER);
const text = z.string().min(1);
const envelope = z.object({ code: z.literal(0), message: z.string(), timestamp: z.number().finite(), data: z.unknown() });
const tokenSchema = z.object({
  access_token: text.regex(/^[\x21-\x7e]+$/),
  expires_in: z.number().positive().max(7200),
  token_type: z.string().refine(v => v.toLowerCase() === 'bearer'),
});
const balanceSchema = z.object({
  currency: text.regex(/^[A-Z0-9]{2,12}$/),
  availableBalance: amount,
  frozenBalance: amount.nullish(),
  type: z.literal('ca'),
});
const quotaValue = z.union([count, z.literal(-1)]);
const quotaSchema = z.object({ limit: quotaValue.optional(), used: count.optional(), surplus: quotaValue.optional() });
// Validate only the projection needed for statistics; discard private/unknown fields.
const cardsSchema = z.object({
  total: count,
  current: count,
  list: z.array(z.object({ id: text, entityId: text, type: text.optional(), status: text.optional() })).max(pageSize),
});
const statuses = new Set(['active', 'deleted', 'frozen', 'opening', 'reviewing', 'rejected', 'processing', 'pre_delete', 'expired']);
const decimalText = (value: number) => value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 18 });

function failure(message: string, code = 'dogpay_error') {
  return Object.assign(new Error(`DogPay: ${message}`), { code });
}

function settings(config: ProviderConfig) {
  try {
    const environment = config.environment || 'sandbox';
    if (environment !== 'sandbox' && environment !== 'production') throw new Error();
    const expectedHost = environment === 'sandbox' ? 'sandbox-api-v2.dogpay.com' : 'api.dogpay.com';
    const base = new URL(config.apiBase || `https://${expectedHost}`);
    if (base.protocol !== 'https:' || !hosts.has(base.hostname) || base.port || base.username || base.password ||
        base.hostname !== expectedHost ||
        base.pathname !== '/' || base.search || base.hash ||
        !config.appId?.trim() || !config.secret?.trim() ||
        (config.entityId && !/^[\x21-\x7e]{1,255}$/.test(config.entityId))) {
      throw new Error();
    }
    return { origin: base.origin, appid: config.appId, secret: config.secret, entityId: config.entityId || '' };
  } catch {
    throw failure('invalid query configuration', 'dogpay_config');
  }
}

export function dogpayQueryReady(config: ProviderConfig): boolean {
  try { settings(config); return true; } catch { return false; }
}

type Settings = ReturnType<typeof settings>;
type CachedToken = { value: string; expiresAt: number };
export type DogpayIssuer = IssuerAdapter & {
  queryReady(config: ProviderConfig): boolean;
  getOverview(config: ProviderConfig): Promise<IssuerOverview>;
};

export function createDogpayIssuer(transport: typeof fetch = fetch): DogpayIssuer {
  const cache = new Map<string, CachedToken>();
  const pending = new Map<string, Promise<CachedToken>>();
  // Include environment, credentials and entity scope without retaining plaintext cache keys.
  const cacheKey = (cfg: Settings) => createHash('sha256').update(JSON.stringify(cfg)).digest('hex');

  async function request(cfg: Settings, path: string, token?: string): Promise<unknown> {
    try {
      const response = await transport(cfg.origin + prefix + path, {
        method: token ? 'GET' : 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          accept: 'application/json',
          ...(token ? { Authorization: `Bearer ${token}`, ...(cfg.entityId ? { 'dgp-entity-id': cfg.entityId } : {}) } : { 'content-type': 'application/json' }),
        },
        ...(!token ? { body: JSON.stringify({ grant_type: 'client_credential', appid: cfg.appid, secret: cfg.secret }) } : {}),
      });
      if (response.status === 401) throw failure('authentication rejected', 'dogpay_unauthorized');
      if (!response.ok || response.redirected || (response.status >= 300 && response.status < 400)) {
        throw failure(`HTTP ${response.status}`);
      }
      const parsed = envelope.safeParse(await response.json());
      if (!parsed.success) throw failure('invalid or unsuccessful response');
      return parsed.data.data;
    } catch (error) {
      // Never return upstream messages, response bodies, URLs, credentials or transport errors.
      if (error instanceof Error && 'code' in error && error.code === 'dogpay_unauthorized') throw failure('authentication rejected', 'dogpay_unauthorized');
      throw failure('request failed');
    }
  }

  async function accessToken(cfg: Settings): Promise<CachedToken> {
    const key = cacheKey(cfg);
    const cached = cache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached;
    const inflight = pending.get(key);
    if (inflight) return inflight;
    const work = (async () => {
      const startedAt = Date.now();
      const parsed = tokenSchema.safeParse(await request(cfg, '/auth/access_token'));
      if (!parsed.success) throw failure('invalid authentication response');
      const result = { value: parsed.data.access_token, expiresAt: startedAt + parsed.data.expires_in * 1000 - Math.min(300_000, parsed.data.expires_in * 100) };
      if (cache.size >= 100) cache.delete(cache.keys().next().value!);
      cache.set(key, result);
      return result;
    })();
    pending.set(key, work);
    try { return await work; } finally { pending.delete(key); }
  }

  async function read<T>(cfg: Settings, path: string, schema: z.ZodType<T>): Promise<T> {
    let token = await accessToken(cfg);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const parsed = schema.safeParse(await request(cfg, path, token.value));
        if (!parsed.success) throw failure('invalid query response');
        return parsed.data;
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'dogpay_unauthorized')) throw error;
        const key = cacheKey(cfg);
        // A concurrent reader may already have replaced this rejected token.
        if (cache.get(key) === token) cache.delete(key);
        if (attempt === 1) throw error;
        token = await accessToken(cfg);
      }
    }
    throw failure('authentication rejected');
  }

  async function virtualCards(cfg: Settings) {
    const startedAt = Date.now();
    let expectedTotal: number | undefined;
    let virtual = 0;
    let active = 0;
    let knownTypes = true;
    let knownStatuses = true;
    const ids = new Set<string>();
    for (let page = 1; page <= maxPages; page++) {
      if (Date.now() - startedAt > 30_000) throw failure('card pagination time limit reached');
      const query = new URLSearchParams({ page: String(page), take: String(pageSize), orderByCreatedAt: 'asc' });
      const data = await read(cfg, `/cards?${query}`, cardsSchema);
      if (expectedTotal === undefined) expectedTotal = data.total;
      if (expectedTotal !== data.total || ids.size + data.list.length > expectedTotal || (data.list.length === 0 && ids.size < expectedTotal)) {
        throw failure('incomplete or changing card pagination');
      }
      for (const card of data.list) {
        if (ids.has(card.id) || (cfg.entityId && card.entityId !== cfg.entityId)) throw failure('inconsistent card scope or pagination');
        ids.add(card.id);
        if (card.type !== 'virtual' && card.type !== 'physical') knownTypes = false;
        if (card.type === 'virtual') {
          virtual++;
          if (!card.status || !statuses.has(card.status)) knownStatuses = false;
          if (card.status === 'active') active++;
        }
      }
      if (ids.size === expectedTotal) return {
        totalCards: knownTypes ? virtual : null,
        activeCards: knownTypes && knownStatuses ? active : null,
        warnings: [
          ...(!knownTypes ? ['厂家未返回明确卡片类型，虚拟卡数量不可用'] : []),
          ...(!knownStatuses ? ['厂家未返回明确卡片状态，可用虚拟卡数量不可用'] : []),
        ],
      };
    }
    throw failure('card pagination limit reached');
  }

  return {
    code: 'dogpay',
    ready: () => false,
    queryReady: dogpayQueryReady,
    async issue() {
      throw failure('issuance not ready: durable callId recovery, prepaid funding/currency mapping and encrypted private-data delivery are not implemented', 'dogpay_not_ready');
    },
    async getOverview(config) {
      const cfg = settings(config);
      // Fail authentication as a whole; subsequent independent reads can produce partial results.
      await accessToken(cfg);
      const overview: IssuerOverview = {
        balances: [], totalCards: null, activeCards: null, remainingQuota: null, cardLimit: null,
        warnings: ['采购未开通', '卡片数量仅统计虚拟卡；开卡额度涵盖账户全部卡种'],
        fetchedAt: '',
      };
      const [balance, quota, cards] = await Promise.allSettled([
        read(cfg, '/account/balance', balanceSchema),
        read(cfg, '/cards/count', quotaSchema),
        virtualCards(cfg),
      ]);
      if ([balance, quota, cards].every(result => result.status === 'rejected')) throw failure('all queries failed');
      if (balance.status === 'fulfilled') {
        const row = balance.value;
        overview.balances.push({ asset: row.currency, available: decimalText(row.availableBalance), frozen: row.frozenBalance == null ? null : decimalText(row.frozenBalance), source: 'dogpay:card-account' });
        if (row.frozenBalance == null) overview.warnings.push('厂家未提供冻结余额');
      } else overview.warnings.push('卡账户余额查询失败，请检查权限与配置');
      if (quota.status === 'fulfilled') {
        overview.cardLimit = quota.value.limit === -1 ? null : quota.value.limit ?? null;
        overview.remainingQuota = quota.value.surplus === -1 ? null : quota.value.surplus ?? null;
        if (quota.value.limit === -1 || quota.value.surplus === -1) overview.warnings.push('厂家返回不限开卡额度（-1），未转换为普通数量');
        if (quota.value.limit === undefined || quota.value.surplus === undefined) overview.warnings.push('厂家仅提供部分开卡额度数据');
      } else overview.warnings.push('开卡额度查询失败，请检查权限与配置');
      if (cards.status === 'fulfilled') {
        overview.totalCards = cards.value.totalCards;
        overview.activeCards = cards.value.activeCards;
        overview.warnings.push(...cards.value.warnings);
      } else overview.warnings.push('虚拟卡数量查询失败或分页未完整返回，请稍后同步');
      overview.fetchedAt = new Date().toISOString();
      return overview;
    },
  };
}

export const dogpayIssuer = createDogpayIssuer();
