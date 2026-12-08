import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { seedRbac } from "./access.js";
import { pool } from "./db.js";

const migrations = ["001_init.sql", "002_admin.sql", "004_workflow.sql", "005_card_stock.sql", "006_stock_product_copy.sql", "007_management.sql", "008_customers.sql", "treasury_schema.sql", "009_issuer_queries.sql"];

export async function migrate() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(73492001)");
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const sqlDir = join(dirname(fileURLToPath(import.meta.url)), "sql");
    for (const file of migrations) {
      const id = file.replace(/\.sql$/, "");
      const existing = await client.query("SELECT id FROM schema_migrations WHERE id = $1", [id]);
      if (existing.rowCount) continue;
      const sql = await readFile(join(sqlDir, file), "utf8");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (id) VALUES ($1) ON CONFLICT DO NOTHING", [id]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await seedRbac();
}
