import http from "node:http";
import express from "express";
import cors from "cors";
import { env } from "./config/env.js";
import { prisma } from "./db/index.js";
import { initSocketServer } from "./realtime/socket.js";
import { startWorkflowWorker } from "./queue/workflow.worker.js";
import { redisConnection, workflowQueue } from "./queue/workflow.queue.js";
import { workflowRouter } from "./modules/workflows/workflow.routes.js";
import { approvalRouter } from "./modules/approvals/approval.routes.js";
import { toolRouter } from "./modules/tools/tool.routes.js";

const app = express();

app.use(cors({ origin: env.CORS_ORIGIN }));
app.use(express.json());

app.get("/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    const redisPing = await redisConnection.ping();
    res.json({
      status: "ok",
      postgres: "connected",
      redis: redisPing === "PONG" ? "connected" : "degraded",
    });
  } catch (err) {
    res.status(500).json({
      status: "error",
      message: err instanceof Error ? err.message : "Health check failed",
    });
  }
});

app.use("/api/workflows", workflowRouter);
app.use("/api/approvals", approvalRouter);
app.use("/api/tools", toolRouter);

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[API Error]", err);
  res.status(400).json({ error: err.message || "Internal server error" });
});

const httpServer = http.createServer(app);
initSocketServer(httpServer);
const worker = startWorkflowWorker();

httpServer.listen(env.PORT, () => {
  console.log(`[API] RelayFlow server listening on http://localhost:${env.PORT}`);
});

async function shutdown(signal: string) {
  console.log(`[Shutdown] Received ${signal}, draining worker and connections...`);
  await worker.close();
  await workflowQueue.close();
  await redisConnection.quit();
  await prisma.$disconnect();
  httpServer.close(() => {
    process.exit(0);
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
