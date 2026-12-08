CREATE UNIQUE INDEX orders_payment_trade_unique ON orders (pay_provider, pay_trade_no)
  WHERE pay_trade_no IS NOT NULL AND pay_trade_no <> '';

ALTER TABLE orders ADD COLUMN delivered_at timestamptz;
UPDATE orders SET delivered_at = created_at WHERE status = 'delivered';

CREATE TABLE treasury_settings (
  id integer PRIMARY KEY CHECK (id = 1),
  threshold_micro bigint NOT NULL CHECK (threshold_micro >= 0),
  target_micro bigint NOT NULL CHECK (target_micro > threshold_micro)
  ,auto_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO treasury_settings VALUES (1, 100000000, 500000000, false);

