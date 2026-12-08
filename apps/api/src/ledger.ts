import type pg from "pg";

type Balance = { available_micro: string; held_micro: string };

async function writeLedger(
  client: pg.PoolClient,
  amount: bigint,
  balance: Balance,
  reason: string,
  refId: string,
) {
  await client.query(
    `INSERT INTO usdt_ledger (amount_micro, available_after, held_after, reason, ref_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [amount.toString(), balance.available_micro, balance.held_micro, reason, refId],
  );
}

export async function reserve(client: pg.PoolClient, micro: bigint, refId: string) {
  const updated = await client.query<Balance>(
    `UPDATE usdt_balance
     SET available_micro = available_micro - $1::bigint,
         held_micro = held_micro + $1::bigint
     WHERE id = 1 AND available_micro >= $1::bigint
     RETURNING available_micro, held_micro`,
    [micro.toString()],
  );
  if (updated.rowCount !== 1) {
    throw Object.assign(new Error("USDT 库存不足"), { status: 409, code: "insufficient_inventory" });
  }
  await writeLedger(client, -micro, updated.rows[0], "reserve", refId);
}

export async function release(client: pg.PoolClient, micro: bigint, refId: string, reason: string) {
  const updated = await client.query<Balance>(
    `UPDATE usdt_balance
     SET available_micro = available_micro + $1::bigint,
         held_micro = held_micro - $1::bigint
     WHERE id = 1 AND held_micro >= $1::bigint
     RETURNING available_micro, held_micro`,
    [micro.toString()],
  );
  if (updated.rowCount !== 1) {
    throw Object.assign(new Error("冻结库存不足，无法退回"), { status: 409, code: "hold_mismatch" });
  }
  await writeLedger(client, micro, updated.rows[0], reason, refId);
}

export async function consume(client: pg.PoolClient, micro: bigint, refId: string) {
  const updated = await client.query<Balance>(
    `UPDATE usdt_balance
     SET held_micro = held_micro - $1::bigint
     WHERE id = 1 AND held_micro >= $1::bigint
     RETURNING available_micro, held_micro`,
    [micro.toString()],
  );
  if (updated.rowCount !== 1) {
    throw Object.assign(new Error("冻结库存不足，无法核销"), { status: 409, code: "hold_mismatch" });
  }
  await writeLedger(client, 0n, updated.rows[0], "consume", refId);
}

export async function credit(client: pg.PoolClient, micro: bigint, reason: string) {
  const updated = await client.query<Balance>(
    `UPDATE usdt_balance
     SET available_micro = available_micro + $1::bigint
     WHERE id = 1
     RETURNING available_micro, held_micro`,
    [micro.toString()],
  );
  await writeLedger(client, micro, updated.rows[0], reason, "00000000-0000-4000-8000-000000000000");
}
