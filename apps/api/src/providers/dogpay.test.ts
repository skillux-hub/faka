import assert from 'node:assert/strict';
import test from 'node:test';
import { createDogpayIssuer } from './dogpay.js';
import type { ProviderConfig } from './types.js';

const cfg = { environment: 'sandbox', appId: 'mock-app', secret: 'mock-secret', entityId: 'entity-1' };
const balance = { type: 'ca', currency: 'USD', availableBalance: 12.5, frozenBalance: 1.25 };
const quota = { limit: 100, used: 7, surplus: 93 };
const card = (id: string, type = 'virtual', status = 'active') => ({ id, entityId: cfg.entityId, type, status });
const ok = (data: unknown) => new Response(JSON.stringify({ code: 0, message: '', timestamp: 123, data }), { headers: { 'content-type': 'application/json' } });
const auth = (value = 'mock-token', expires = 7200) => ok({ access_token: value, token_type: 'bearer', expires_in: expires });
type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;
function mockTransport(handler?: Handler): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const request = init!;
    if (handler) return handler(url, request);
    return standard(url, request);
  };
}
function standard(url: URL, _init: RequestInit): Response {
  if (url.pathname.endsWith('/auth/access_token')) return auth();
  if (url.pathname.endsWith('/account/balance')) return ok(balance);
  if (url.pathname.endsWith('/cards/count')) return ok(quota);
  if (url.pathname.endsWith('/cards')) return ok({ total: 0, current: 0, list: [] });
  assert.fail(`Unexpected endpoint ${url.pathname}`);
}

test('DogPay uses documented OAuth body, Bearer header, scoped GETs and complete virtual pagination', async () => {
  const requests: { url: URL; init: RequestInit }[] = [];
  const rows = Array.from({ length: 12 }, (_, i) => card(String(i), i % 3 === 0 ? 'physical' : 'virtual', i % 2 ? 'active' : 'frozen'));
  const issuer = createDogpayIssuer(mockTransport((url, init) => {
    requests.push({ url, init });
    if (url.pathname.endsWith('/cards')) {
      const page = Number(url.searchParams.get('page'));
      const list = rows.slice((page - 1) * 10, page * 10);
      return ok({ total: rows.length, current: list.length, list });
    }
    return standard(url, init);
  }));
  assert.equal(issuer.queryReady(cfg), true);
  assert.equal(issuer.ready(cfg), false);
  const result = await issuer.getOverview(cfg);
  assert.deepEqual(result.balances, [{ asset: 'USD', available: '12.5', frozen: '1.25', source: 'dogpay:card-account' }]);
  assert.equal(result.totalCards, 8);
  assert.equal(result.activeCards, 4);
  assert.equal(result.remainingQuota, 93);
  assert.equal(result.cardLimit, 100);
  assert.ok(Number.isFinite(Date.parse(result.fetchedAt)));
  assert.match(result.warnings.join(' '), /开卡额度涵盖账户全部卡种/);
  assert.equal(requests.length, 5);
  const first = requests[0];
  assert.equal(first.init.method, 'POST');
  assert.deepEqual(JSON.parse(String(first.init.body)), { grant_type: 'client_credential', appid: cfg.appId, secret: cfg.secret });
  assert.equal(new Headers(first.init.headers).get('authorization'), null);
  for (const { url, init } of requests) {
    assert.equal(url.origin, 'https://sandbox-api-v2.dogpay.com');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    const headers = new Headers(init.headers);
    assert.equal(headers.get('sign'), null);
    assert.equal(headers.get('x-signature'), null);
    if (init.method === 'GET') {
      assert.equal(headers.get('authorization'), 'Bearer mock-token');
      assert.equal(headers.get('dgp-entity-id'), cfg.entityId);
      assert.equal(init.body, undefined);
    }
    if (url.pathname.endsWith('/cards')) {
      assert.equal(url.searchParams.get('take'), '10');
      assert.equal(url.searchParams.get('orderByCreatedAt'), 'asc');
      assert.equal(url.searchParams.has('includeEntities'), false);
    }
  }
  await assert.rejects(issuer.issue({ orderNo: 'test', usdtMicro: 1n, productSlug: 'test' }, cfg), { code: 'dogpay_not_ready' });
  assert.equal(requests.length, 5);
});

test('DogPay validates official HTTPS origins and configuration before sending anything', async () => {
  let calls = 0;
  const issuer = createDogpayIssuer(mockTransport((url, init) => { calls++; return standard(url, init); }));
  const invalid: ProviderConfig[] = [
    { ...cfg, appId: '' }, { ...cfg, secret: ' ' }, { ...cfg, entityId: 'bad\r\nheader' },
    { ...cfg, environment: 'test' }, { ...cfg, apiBase: 'http://sandbox-api-v2.dogpay.com' },
    { ...cfg, apiBase: 'https://api.dogpay.com' }, { ...cfg, apiBase: 'https://sandbox.dogpay.com' },
    { ...cfg, apiBase: 'https://sandbox-api-v2.dogpay.com.evil.example' },
    { ...cfg, apiBase: 'https://user:pass@sandbox-api-v2.dogpay.com' },
    { ...cfg, apiBase: 'https://sandbox-api-v2.dogpay.com:444' },
    { ...cfg, apiBase: 'https://sandbox-api-v2.dogpay.com/path' },
    { ...cfg, apiBase: 'https://sandbox-api-v2.dogpay.com?secret=value' },
    { ...cfg, apiBase: 'https://sandbox-api-v2.dogpay.com#fragment' },
  ];
  for (const config of invalid) {
    assert.equal(issuer.queryReady(config), false);
    await assert.rejects(issuer.getOverview(config), { code: 'dogpay_config' });
  }
  assert.equal(calls, 0);
  await issuer.getOverview({ ...cfg, environment: 'production', entityId: '' });
  assert.equal(calls, 4);
});

test('DogPay cache is isolated by credentials, environment and entity and shares concurrent authentication', async () => {
  const bodies: unknown[] = [];
  const origins: string[] = [];
  const headers: Headers[] = [];
  const issuer = createDogpayIssuer(mockTransport((url, init) => {
    origins.push(url.origin);
    if (init.method === 'POST') bodies.push(JSON.parse(String(init.body)));
    else headers.push(new Headers(init.headers));
    return standard(url, init);
  }));
  await Promise.all([issuer.getOverview(cfg), issuer.getOverview({ ...cfg })]);
  await issuer.getOverview(cfg);
  assert.equal(bodies.length, 1);
  await issuer.getOverview({ ...cfg, secret: 'rotated-secret' });
  await issuer.getOverview({ ...cfg, appId: 'other-app' });
  await issuer.getOverview({ ...cfg, entityId: '' });
  await issuer.getOverview({ ...cfg, environment: 'production' });
  assert.equal(bodies.length, 5);
  assert.ok(origins.includes('https://api.dogpay.com'));
  assert.ok(headers.some(h => !h.has('dgp-entity-id')));
});

test('DogPay coalesces 401 refresh and retries each GET only once', async () => {
  let authCalls = 0;
  let oldReads = 0;
  let newReads = 0;
  const issuer = createDogpayIssuer(mockTransport((url, init) => {
    if (init.method === 'POST') return auth(++authCalls === 1 ? 'old-token' : 'new-token');
    if (new Headers(init.headers).get('authorization') === 'Bearer old-token') {
      oldReads++;
      return new Response('sensitive rejection', { status: 401 });
    }
    newReads++;
    return standard(url, init);
  }));
  assert.equal((await issuer.getOverview(cfg)).totalCards, 0);
  assert.equal(authCalls, 2);
  assert.equal(oldReads, 3);
  assert.equal(newReads, 3);

  let calls = 0;
  const rejected = createDogpayIssuer(mockTransport((_url, init) => {
    calls++;
    return init.method === 'POST' ? auth(`token-${calls}`) : new Response('secret', { status: 401 });
  }));
  await assert.rejects(rejected.getOverview(cfg), (error: Error) => error.message.includes('all queries failed') && !error.message.includes('secret'));
  assert.equal(calls, 8);
});

test('DogPay proactively refreshes expired tokens', async t => {
  let now = 1_000_000;
  t.mock.method(Date, 'now', () => now);
  let authCalls = 0;
  const issuer = createDogpayIssuer(mockTransport((url, init) => {
    if (init.method === 'POST') { authCalls++; return auth('short-token', 10); }
    return standard(url, init);
  }));
  await issuer.getOverview(cfg);
  now += 8_000;
  await issuer.getOverview(cfg);
  assert.equal(authCalls, 1);
  now += 1_001;
  await issuer.getOverview(cfg);
  assert.equal(authCalls, 2);
});

test('DogPay preserves successful endpoints when an independent query fails', async () => {
  for (const endpoint of ['/account/balance', '/cards/count', '/cards']) {
    const issuer = createDogpayIssuer(mockTransport((url, init) => url.pathname.endsWith(endpoint)
      ? new Response('mock-secret and private upstream details', { status: 500 }) : standard(url, init)));
    const result = await issuer.getOverview(cfg);
    assert.equal(result.balances.length, endpoint === '/account/balance' ? 0 : 1);
    assert.equal(result.cardLimit, endpoint === '/cards/count' ? null : 100);
    assert.equal(result.totalCards, endpoint === '/cards' ? null : 0);
    assert.equal(result.activeCards, endpoint === '/cards' ? null : 0);
    assert.match(result.warnings.join(' '), /查询失败/);
    assert.ok(!JSON.stringify(result).includes('mock-secret'));
  }
});

test('DogPay unknown fields are discarded, missing balances are honest and unknown card enums are not zero', async () => {
  const issuer = createDogpayIssuer(mockTransport((url, init) => {
    if (url.pathname.endsWith('/account/balance')) return ok({ ...balance, frozenBalance: undefined, unknown: 'private-value' });
    if (url.pathname.endsWith('/cards/count')) return ok({ used: 999, surplus: -1, limit: -1, unknown: 'private-value' });
    if (url.pathname.endsWith('/cards')) return ok({ total: 2, current: 2, list: [card('a'), { ...card('b'), type: 'future', secret: 'private-value' }] });
    return standard(url, init);
  }));
  const result = await issuer.getOverview(cfg);
  assert.equal(result.balances[0].frozen, null);
  assert.equal(result.totalCards, null);
  assert.equal(result.activeCards, null);
  assert.equal(result.cardLimit, null);
  assert.equal(result.remainingQuota, null);
  assert.match(result.warnings.join(' '), /不限开卡额度/);
  assert.match(result.warnings.join(' '), /明确卡片类型/);
  assert.ok(!JSON.stringify(result).includes('private-value'));

  const unknownStatus = createDogpayIssuer(mockTransport((url, init) => url.pathname.endsWith('/cards')
    ? ok({ total: 2, current: 2, list: [card('a', 'virtual', 'future'), card('b', 'physical', 'future')] }) : standard(url, init)));
  const statusResult = await unknownStatus.getOverview(cfg);
  assert.equal(statusResult.totalCards, 1);
  assert.equal(statusResult.activeCards, null);
});

test('DogPay missing quota and invalid numeric fields never fall back to used or fabricated balances', async () => {
  for (const data of [{ used: 300 }, { limit: '100', surplus: 1 }, { limit: 1, used: 0, surplus: -2 }]) {
    const issuer = createDogpayIssuer(mockTransport((url, init) => {
      if (url.pathname.endsWith('/account/balance')) return ok({ type: 'ca', currency: 'USD' });
      if (url.pathname.endsWith('/cards/count')) return ok(data);
      if (url.pathname.endsWith('/cards')) return ok({ total: 1, current: 1, list: [card('physical', 'physical')] });
      return standard(url, init);
    }));
    const result = await issuer.getOverview(cfg);
    assert.deepEqual(result.balances, []);
    assert.equal(result.cardLimit, null);
    assert.equal(result.remainingQuota, null);
    assert.equal(result.totalCards, 0);
  }
});

test('DogPay preserves individual known quota fields and distinguishes missing card type from missing status', async () => {
  for (const field of ['type', 'status']) {
    const row: Record<string, unknown> = card('a');
    delete row[field];
    const issuer = createDogpayIssuer(mockTransport((url, init) => {
      if (url.pathname.endsWith('/cards/count')) return ok({ limit: 100, used: 37 });
      if (url.pathname.endsWith('/cards')) return ok({ total: 1, current: 1, list: [row] });
      return standard(url, init);
    }));
    const result = await issuer.getOverview(cfg);
    assert.equal(result.cardLimit, 100);
    assert.equal(result.remainingQuota, null);
    assert.equal(result.totalCards, field === 'type' ? null : 1);
    assert.equal(result.activeCards, null);
    assert.match(result.warnings.join(' '), /部分开卡额度/);
  }
});

test('DogPay applies the 15 second timeout to authentication and every read', async t => {
  const durations: number[] = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { durations.push(ms); return timeout(ms); });
  await createDogpayIssuer(mockTransport()).getOverview(cfg);
  assert.deepEqual(durations, [15_000, 15_000, 15_000, 15_000]);
});

test('DogPay incomplete, duplicate, changing or wrong-entity pagination discards all card statistics', async () => {
  for (const mode of ['empty', 'duplicate', 'changing', 'wrong-entity', 'missing-total']) {
    const issuer = createDogpayIssuer(mockTransport((url, init) => {
      if (!url.pathname.endsWith('/cards')) return standard(url, init);
      const page = Number(url.searchParams.get('page'));
      if (mode === 'missing-total') return ok({ current: 1, list: [card('a')] });
      if (mode === 'wrong-entity') return ok({ total: 1, current: 1, list: [{ ...card('a'), entityId: 'other' }] });
      if (page === 1) return ok({ total: 2, current: 1, list: [card('a')] });
      return ok({ total: mode === 'changing' ? 3 : 2, current: 1, list: mode === 'empty' ? [] : [card('a')] });
    }));
    const result = await issuer.getOverview(cfg);
    assert.equal(result.totalCards, null, mode);
    assert.equal(result.activeCards, null, mode);
    assert.equal(result.cardLimit, 100);
  }
});

test('DogPay pagination is bounded and a failed later page never yields a partial count', async () => {
  for (const mode of ['limit', 'failure']) {
    let pages = 0;
    const issuer = createDogpayIssuer(mockTransport((url, init) => {
      if (!url.pathname.endsWith('/cards')) return standard(url, init);
      pages++;
      if (mode === 'failure' && pages === 2) return new Response('failed page', { status: 500 });
      return ok({ total: 1001, current: 10, list: Array.from({ length: 10 }, (_, i) => card(`${pages}-${i}`)) });
    }));
    const result = await issuer.getOverview(cfg);
    assert.equal(result.totalCards, null);
    assert.equal(result.activeCards, null);
    assert.equal(pages, mode === 'limit' ? 100 : 2);
  }
});

test('DogPay sanitizes auth failures, invalid JSON/envelopes, redirects and timeouts without retries', async () => {
  const failures: Handler[] = [
    () => new Response('mock-secret', { status: 401 }),
    () => new Response('mock-secret', { status: 302, headers: { location: 'https://evil.example' } }),
    () => new Response('not JSON mock-secret'),
    () => ok({ access_token: 'mock-secret\r\n', expires_in: 7200, token_type: 'bearer' }),
    () => new Response(JSON.stringify({ code: 5, message: 'mock-secret', timestamp: 1, data: {} })),
    () => { throw new Error('mock-secret transport failure'); },
    () => { throw new DOMException('mock-secret timeout', 'TimeoutError'); },
  ];
  for (const handler of failures) {
    let calls = 0;
    const issuer = createDogpayIssuer(mockTransport((url, init) => { calls++; return handler(url, init); }));
    await assert.rejects(issuer.getOverview(cfg), e => e instanceof Error && e.message.startsWith('DogPay:') && !e.message.includes('mock-secret'));
    assert.equal(calls, 1);
  }
});
