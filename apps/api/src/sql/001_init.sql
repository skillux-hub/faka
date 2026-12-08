CREATE TABLE IF NOT EXISTS schema_migrations (
  id text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS providers (
  domain text NOT NULL CHECK (domain IN ('pay', 'treasury', 'issuer')),
  code text NOT NULL,
  name text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  is_default boolean NOT NULL DEFAULT false,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (domain, code)
);

CREATE TABLE IF NOT EXISTS products (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  summary text NOT NULL,
  description text NOT NULL,
  price_cny_fen integer NOT NULL CHECK (price_cny_fen > 0),
  usdt_micro bigint NOT NULL CHECK (usdt_micro > 0),
  published boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS usdt_balance (
  id integer PRIMARY KEY CHECK (id = 1),
  available_micro bigint NOT NULL CHECK (available_micro >= 0),
  held_micro bigint NOT NULL CHECK (held_micro >= 0)
);

CREATE TABLE IF NOT EXISTS usdt_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  amount_micro bigint NOT NULL,
  available_after bigint NOT NULL,
  held_after bigint NOT NULL,
  reason text NOT NULL,
  ref_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY,
  order_no text NOT NULL UNIQUE,
  product_id uuid NOT NULL REFERENCES products (id),
  price_cny_fen integer NOT NULL,
  usdt_micro bigint NOT NULL,
  status text NOT NULL CHECK (
    status IN (
      'pending_payment',
      'inventory_held',
      'issuing',
      'delivered',
      'refunded',
      'refund_pending',
      'closed'
    )
  ),
  pay_provider text NOT NULL,
  pay_trade_no text,
  issuer_provider text,
  issuer_card_id text,
  lookup_salt text NOT NULL,
  lookup_hash text NOT NULL,
  quote_expires_at timestamptz NOT NULL,
  paid_at timestamptz,
  usdt_hold text NOT NULL CHECK (usdt_hold IN ('held', 'released', 'consumed')),
  issue_attempts integer NOT NULL DEFAULT 0,
  card_ciphertext text,
  card_iv text,
  card_tag text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS orders_expire_idx
  ON orders (quote_expires_at)
  WHERE status = 'pending_payment';

CREATE TABLE IF NOT EXISTS order_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders (id),
  from_status text,
  to_status text NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO usdt_balance (id, available_micro, held_micro)
VALUES (1, 500000000, 0)
ON CONFLICT (id) DO NOTHING;

INSERT INTO products (id, slug, name, summary, description, price_cny_fen, usdt_micro)
VALUES
  (
    '11111111-1111-4111-8111-111111111111',
    'chatgpt-plus',
    'ChatGPT 订阅卡',
    '面额覆盖 ChatGPT Plus 一个月订阅的虚拟卡，支付成功后凭口令查看卡号。',
    '这张卡把开卡费和约一个月 Plus 订阅额度做在同一张虚拟卡里。你用支付宝或微信付款，到账后系统从 USDT 库存里开卡，卡号显示在订单页。OpenAI 是否接受这张卡取决于当时的卡段和账单地址，本站只保证把卡开出来并交付卡号。',
    15800,
    22000000
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    'claude-pro',
    'Claude 订阅卡',
    '面额覆盖 Claude Pro 一个月订阅的虚拟卡，卡段以当前发卡厂家为准。',
    'Claude 与 ChatGPT 都走卡组织收款，但接受的卡段经常不一样。这张卡单独开给 Claude 订阅，避免和 ChatGPT 绑在同一张卡上。支付完成后用下单时设置的口令查看卡号、有效期和安全码。',
    16800,
    24000000
  )
ON CONFLICT (slug) DO NOTHING;

INSERT INTO providers (domain, code, name, enabled, is_default, config)
VALUES
  ('pay', 'stub', '本地模拟收款', true, true, '{}'),
  ('pay', 'epay', '易支付', true, false, '{"pid":"","key":"","gateway":"","type":"alipay"}'),
  ('treasury', 'stub', '模拟 USDT 转账', true, true, '{"chain":"USDT-TRC20","toAddress":"MOCK-SUPPLIER-ADDRESS","recipientIssuer":"stub"}'),
  ('treasury', 'okx', '欧易', true, false, '{"apiBase":"https://www.okx.com","key":"","secret":"","passphrase":"","chain":"USDT-TRC20","toAddress":"","recipientIssuer":"","maxFeeUsdt":"5","recipientInfo":""}'),
  ('treasury', 'bitget', 'Bitget', true, false, '{}'),
  ('treasury', 'gate', 'Gate', true, false, '{}'),
  ('issuer', 'stub', '本地模拟发卡', true, true, '{}'),
  ('issuer', 'coinepay', 'Coinepay', true, false, '{}'),
  ('issuer', 'cryptocardium', 'Cryptocardium', true, false, '{}')
ON CONFLICT (domain, code) DO NOTHING;
