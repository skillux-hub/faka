CREATE TABLE card_stock_settings (
  product_id uuid PRIMARY KEY REFERENCES products(id),
  auto_buy boolean NOT NULL DEFAULT false,
  min_stock integer NOT NULL DEFAULT 2 CHECK (min_stock >= 0),
  target_stock integer NOT NULL DEFAULT 5 CHECK (target_stock > min_stock AND target_stock <= 100)
);
INSERT INTO card_stock_settings (product_id) SELECT id FROM products;

CREATE TABLE card_purchases (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL,
  product_id uuid NOT NULL REFERENCES products(id),
  provider text NOT NULL,
  cost_micro bigint NOT NULL CHECK (cost_micro > 0),
  status text NOT NULL CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'review')),
  attempts integer NOT NULL DEFAULT 0,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX card_purchases_pending ON card_purchases(status);

CREATE TABLE virtual_cards (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES products(id),
  purchase_id uuid UNIQUE REFERENCES card_purchases(id),
  provider text NOT NULL,
  provider_card_id text NOT NULL,
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'sold')),
  order_id uuid UNIQUE REFERENCES orders(id),
  last_four text NOT NULL,
  card_ciphertext text NOT NULL,
  card_iv text NOT NULL,
  card_tag text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sold_at timestamptz,
  UNIQUE (provider, provider_card_id),
  CHECK ((status = 'available' AND order_id IS NULL) OR (status = 'sold' AND order_id IS NOT NULL))
);
CREATE INDEX virtual_cards_available ON virtual_cards(product_id) WHERE status = 'available';

-- Unpaid legacy orders no longer reserve USDT under the stocked-card model.
WITH released AS (
  UPDATE orders SET usdt_hold = 'released' WHERE status = 'pending_payment' AND usdt_hold = 'held'
  RETURNING usdt_micro
), amount AS (SELECT coalesce(sum(usdt_micro), 0)::bigint AS micro FROM released),
balance AS (
  UPDATE usdt_balance SET available_micro = available_micro + amount.micro,
    held_micro = held_micro - amount.micro FROM amount WHERE id = 1 AND amount.micro > 0
  RETURNING available_micro, held_micro, amount.micro
)
INSERT INTO usdt_ledger (amount_micro, available_after, held_after, reason)
SELECT micro, available_micro, held_micro, 'stock_model_migration' FROM balance;
