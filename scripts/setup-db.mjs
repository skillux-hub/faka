import pg from "pg";

const client = new pg.Client({
  host: "127.0.0.1",
  port: 5432,
  user: "postgres",
  database: "postgres",
});
await client.connect();
await client.query("ALTER USER postgres WITH PASSWORD 'faka'");
const existing = await client.query("SELECT 1 FROM pg_database WHERE datname = 'faka'");
if (!existing.rowCount) {
  await client.query("CREATE DATABASE faka OWNER postgres");
}
console.log("database ready");
await client.end();
