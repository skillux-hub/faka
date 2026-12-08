CREATE TABLE customers (
  id uuid PRIMARY KEY,
  username text NOT NULL UNIQUE,
  display_name text NOT NULL,
  password_salt text NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE customer_sessions (
  token_hash text PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX customer_sessions_user ON customer_sessions(customer_id);
ALTER TABLE orders ADD COLUMN customer_id uuid REFERENCES customers(id);
CREATE INDEX orders_customer ON orders(customer_id, created_at DESC);
