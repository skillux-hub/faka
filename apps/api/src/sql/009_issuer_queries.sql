INSERT INTO providers (domain, code, name, enabled, config) VALUES
  ('issuer', 'dogpay', 'DogPay', true, '{"environment":"sandbox","appId":"","secret":"","entityId":""}')
ON CONFLICT (domain, code) DO NOTHING;
UPDATE providers SET config = '{"appId":"","secret":"","headerId":"","packageId":"","firstDepositAmount":""}'::jsonb || config
WHERE domain = 'issuer' AND code = 'coinepay';

CREATE TABLE IF NOT EXISTS issuer_snapshots (
  provider text PRIMARY KEY,
  config_hash text NOT NULL,
  data jsonb,
  synced_at timestamptz,
  attempted_at timestamptz NOT NULL DEFAULT now(),
  error text
);
