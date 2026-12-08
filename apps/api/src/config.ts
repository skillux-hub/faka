import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";
import { z } from "zod";

loadEnv({ path: resolve(process.cwd(), ".env") });
loadEnv({ path: resolve(process.cwd(), "../../.env") });

const schema = z.object({
  PORT: z.coerce.number().default(3001),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  CARD_ENC_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/),
  ADMIN_TOKEN: z.string().min(6),
  WEB_ORIGIN: z.string().url(),
  ADMIN_ORIGIN: z.string().url().default("http://localhost:3002"),
  PUBLIC_WEB_URL: z.string().url(),
  API_PUBLIC_URL: z.string().url(),
  CARD_VIEW_DAYS: z.coerce.number().int().positive().default(30),
  CARD_QUEUE_NAME: z.string().regex(/^[a-zA-Z0-9_-]+$/).default("card-issue"),
  DEV_MOCK_PAY: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
});

export const config = schema.parse(process.env);
export const cardKey = Buffer.from(config.CARD_ENC_KEY, "hex");
