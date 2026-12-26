import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ path: "../../.env" });
dotenv.config();

const EnvSchema = z.object({
  PORT: z.coerce.number().default(4000),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  DATABASE_URL: z
    .string()
    .default("postgresql://relayflow:relayflow_dev_password@localhost:5433/relayflow"),
  REDIS_URL: z.string().default("redis://localhost:6379"),

  // Subtask 2.2: External Tool Connectors (empty -> deterministic sandbox mode)
  GITHUB_TOKEN: z.string().optional().default(""),
  GITHUB_DEFAULT_OWNER: z.string().optional().default("relayflow"),
  GITHUB_DEFAULT_REPO: z.string().optional().default("demo-app"),
  SLACK_WEBHOOK_URL: z.string().optional().default(""),
});

export const env = EnvSchema.parse(process.env);
