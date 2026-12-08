import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { config } from "./config.js";

export const cardQueueName = config.CARD_QUEUE_NAME;

export function createRedis() {
  return new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
}

let queue: Queue | null = null;

export function cardQueue() {
  if (!queue) {
    queue = new Queue(cardQueueName, { connection: createRedis() });
  }
  return queue;
}

export async function enqueueIssue(orderId: string) {
  try {
    const existing = await cardQueue().getJob(orderId);
    if (existing) {
      if (await existing.getState() === "failed") await existing.retry();
      return;
    }
    await cardQueue().add(
      "issue",
      { orderId },
      {
        jobId: orderId,
        attempts: 5,
        backoff: { type: "exponential", delay: 3000 },
        removeOnComplete: 1000,
        removeOnFail: 1000,
      },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (!/already exists/i.test(message)) throw error;
  }
}
