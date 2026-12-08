import { Worker } from "bullmq";
import { config } from "./config.js";
import { migrate } from "./migrate.js";
import { issueCard } from "./orders.js";
import { runCardPurchases } from "./card-stock.js";
import { recoverTransfers } from "./transfers.js";
import { cardQueueName, createRedis } from "./queue.js";

await migrate();

const worker = new Worker(
  cardQueueName,
  async (job) => {
    const result = await issueCard(job.data.orderId as string);
    if (result === "retry") throw new Error("卡库存正在分配，将重试");
    return result;
  },
  { connection: createRedis(), concurrency: 2 },
);

worker.on("failed", (job, error) => {
  console.error("开卡任务失败", job?.id, error.message);
});

let purchasing = false;
async function purchaseTick() {
  if (purchasing) return;
  purchasing = true;
  try { await recoverTransfers(); await runCardPurchases(); } catch (error) { console.error("采购任务失败", error instanceof Error ? error.message : "internal"); }
  finally { purchasing = false; }
}
setInterval(() => void purchaseTick(), 15000);
void purchaseTick();
console.log(`发货与采购 Worker 已连接队列 ${cardQueueName}`);
