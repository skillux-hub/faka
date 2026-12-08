CREATE TABLE usdt_transfers (
  id uuid PRIMARY KEY,
  provider text NOT NULL,
  issuer_provider text NOT NULL,
  amount_micro bigint NOT NULL CHECK(amount_micro>0),
  fee_micro bigint NOT NULL CHECK(fee_micro>=0),
  chain text NOT NULL,
  to_address text NOT NULL,
  recipient_info jsonb NOT NULL DEFAULT '{}',
  source_key_hash text NOT NULL,
  status text NOT NULL CHECK(status IN ('draft','submitting','processing','awaiting_credit','completed','failed','cancelled','review')),
  withdrawal_id text,
  tx_id text UNIQUE,
  supplier_receipt text UNIQUE,
  note text,
  mock_sent boolean NOT NULL DEFAULT false,
  mock_received boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  completed_at timestamptz
);
CREATE UNIQUE INDEX usdt_transfers_one_active ON usdt_transfers((true)) WHERE status IN ('draft','submitting','processing','awaiting_credit','review');
CREATE UNIQUE INDEX usdt_transfers_withdrawal ON usdt_transfers(provider,withdrawal_id) WHERE withdrawal_id IS NOT NULL;
