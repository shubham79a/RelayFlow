import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../config/env.js";

export const WORKFLOW_QUEUE_NAME = "relayflow-workflow-steps";

export interface WorkflowJobData {
  runId: string;
  action: "START" | "RESUME_AFTER_APPROVAL" | "REPLAN_AFTER_REJECTION";
  approvalId?: string;
}

export const redisConnection = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

export const workflowQueue = new Queue<WorkflowJobData>(WORKFLOW_QUEUE_NAME, {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 1000,
    },
    removeOnComplete: 100,
    removeOnFail: 200,
  },
});

export async function enqueueWorkflowJob(data: WorkflowJobData): Promise<void> {
  await workflowQueue.add(`run-${data.runId}-${data.action.toLowerCase()}`, data);
}
