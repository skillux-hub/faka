import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import pg from "pg";

const require = createRequire(import.meta.url);
const dataDir = resolve("data/pg");
const port = 5432;
const probe = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "faka", database: "postgres", connectionTimeoutMillis: 2000 });
let postgresRunning = false;
try { await probe.connect(); postgresRunning = true; } catch {} finally { await probe.end(); }

if (!existsSync(resolve(dataDir, "PG_VERSION"))) {
  mkdirSync(dataDir, { recursive: true });
  const { default: EmbeddedPostgres } = require("embedded-postgres");
  const cluster = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "postgres",
    password: "faka",
    port,
    persistent: true,
  });
  await cluster.initialise();
}

if (!postgresRunning && process.platform === "win32") {
  const account = "faka_pg";
  const password = "FakaPg_2026x";
  spawnSync("net", ["user", account, password, "/add"], { stdio: "ignore" });
  const pgCtl = resolve("node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe");
  const logFile = resolve(dataDir, "server.log");
  const command = `
    $pass = ConvertTo-SecureString '${password}' -AsPlainText -Force
    $cred = New-Object System.Management.Automation.PSCredential('.\\${account}', $pass)
    $pgProcess = Start-Process -FilePath '${pgCtl.replaceAll("'", "''")}' -ArgumentList @('-D','${dataDir.replaceAll("'", "''")}','-l','${logFile.replaceAll("'", "''")}','start') -Credential $cred -WindowStyle Hidden -PassThru
    $pgProcess.WaitForExit()
    if ($pgProcess.ExitCode -ne 0) { exit 1 }
  `;
  const started = spawnSync("powershell", ["-NoProfile", "-Command", command], {
    stdio: "inherit",
    env: { ...process.env, PSModulePath: `${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0\\Modules` },
  });
  if (started.status !== 0) throw new Error("Postgres failed to start");
} else if (!postgresRunning) {
  const { default: EmbeddedPostgres } = require("embedded-postgres");
  const cluster = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "postgres",
    password: "faka",
    port,
    persistent: true,
  });
  await cluster.start();
}

const admin = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "faka", database: "postgres" });
await admin.connect();
const existing = await admin.query("SELECT 1 FROM pg_database WHERE datname = 'faka'");
if (!existing.rowCount) await admin.query("CREATE DATABASE faka OWNER postgres");
await admin.end();

const { RedisMemoryServer } = require("redis-memory-server");
const redis = new RedisMemoryServer({ instance: { port: 6379, ip: "127.0.0.1" } });
const host = await redis.getHost();
const redisPort = await redis.getPort();

console.log("Postgres postgres://postgres:faka@127.0.0.1:5432/faka");
console.log(`Redis redis://${host}:${redisPort}`);

async function shutdown() {
  await redis.stop();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
await new Promise(() => {});
