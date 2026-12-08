import { RedisMemoryServer } from "redis-memory-server";

const redis = new RedisMemoryServer({
  instance: { port: 6379, ip: "127.0.0.1" },
});
const host = await redis.getHost();
const port = await redis.getPort();
console.log(`Redis redis://${host}:${port}`);

async function shutdown() {
  await redis.stop();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
await new Promise(() => {});
