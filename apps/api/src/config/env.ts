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
});

export const env = EnvSchema.parse(process.env);
