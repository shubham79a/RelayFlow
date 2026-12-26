import { Prisma } from "@prisma/client";
import { Worker, Job } from "bullmq";
import { SOCKET_EVENTS } from "@relayflow/shared";
import { prisma } from "../db/index.js";
import { redisConnection, WORKFLOW_QUEUE_NAME, WorkflowJobData } from "./workflow.queue.js";
import { emitRunEvent } from "../realtime/socket.js";
import { workflowService } from "../modules/workflows/workflow.service.js";

const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

async function handleStart(runId: string, goal: string): Promise<void> {
  await workflowService.transitionStatus(runId, "RUNNING");

  // Step 1: Plan
  const planStep = await prisma.runStep.create({
    data: {
      runId,
      stepIndex: 1,
      type: "PLAN",
      status: "RUNNING",
      reasoning: "Analyzing workflow goal and selecting read-only inspection tools.",
    },
  });
  emitRunEvent(runId, SOCKET_EVENTS.STEP_CREATED, planStep);

  await sleep(600);

  const completedPlan = await prisma.runStep.update({
    where: { id: planStep.id },
    data: {
      status: "COMPLETED",
      stateVersion: { increment: 1 },
      outputPayload: { plan: ["Fetch context (READ)", "Draft action & request approval (WRITE)"] },
      durationMs: 600,
      completedAt: new Date(),
    },
  });
  emitRunEvent(runId, SOCKET_EVENTS.STEP_UPDATED, completedPlan);

  // Step 2: Simulated READ tool
  const readStep = await prisma.runStep.create({
    data: {
      runId,
      stepIndex: 2,
      type: "TOOL_READ",
      status: "RUNNING",
      toolName: "fetchContext",
      reasoning: "Gathering read-only context before proposing an external action.",
      inputPayload: { goal },
    },
  });
  emitRunEvent(runId, SOCKET_EVENTS.STEP_CREATED, readStep);

  await sleep(700);

  const completedRead = await prisma.runStep.update({
    where: { id: readStep.id },
    data: {
      status: "COMPLETED",
      stateVersion: { increment: 1 },
      outputPayload: { summary: "Context gathered successfully (Phase 1 stub)." },
      durationMs: 700,
      completedAt: new Date(),
    },
  });
  emitRunEvent(runId, SOCKET_EVENTS.STEP_UPDATED, completedRead);

  // Step 3: Proposed WRITE tool -> Pause for HITL approval
  const proposedPayload = {
    channel: "#triage",
    message: `Drafted summary for goal: "${goal}"`,
  };

  const writeStep = await prisma.runStep.create({
    data: {
      runId,
      stepIndex: 3,
      type: "TOOL_WRITE",
      status: "WAITING_APPROVAL",
      toolName: "postExternalUpdate",
      reasoning: "Side-effecting action detected. Pausing for human approval.",
      inputPayload: proposedPayload,
    },
  });
  emitRunEvent(runId, SOCKET_EVENTS.STEP_CREATED, writeStep);

  const approval = await prisma.approvalRequest.create({
    data: {
      runId,
      stepId: writeStep.id,
      toolName: "postExternalUpdate",
      proposedPayload,
      status: "PENDING",
      expiresAt: new Date(Date.now() + APPROVAL_TTL_MS),
    },
  });

  await prisma.workflowRun.update({
    where: { id: runId },
    data: { currentStepIndex: 3 },
  });

  await workflowService.transitionStatus(runId, "WAITING_APPROVAL");
  emitRunEvent(runId, SOCKET_EVENTS.APPROVAL_REQUESTED, approval);
}

/**
 * Acquires a pre-flight IN_FLIGHT idempotency lock before calling an external API.
 * If a crash occurred mid-execution (key already IN_FLIGHT or UNKNOWN_OUTCOME),
 * we fail closed to NEEDS_RECONCILIATION instead of risking duplicate side effects.
 */
async function acquireExecutionLock(
  idempotencyKey: string,
  runId: string,
  toolName: string
): Promise<
  | { state: "ACQUIRED" }
  | { state: "ALREADY_SUCCEEDED"; result: unknown }
  | { state: "RECONCILIATION_REQUIRED"; reason: string }
> {
  try {
    await prisma.idempotencyKey.create({
      data: {
        key: idempotencyKey,
        runId,
        toolName,
        status: "IN_FLIGHT",
      },
    });
    return { state: "ACQUIRED" };
  } catch (err) {
    if (!isUniqueConstraintError(err)) throw err;

    const existing = await prisma.idempotencyKey.findUnique({
      where: { key: idempotencyKey },
    });
    if (!existing) throw err;

    if (existing.status === "SUCCEEDED") {
      return { state: "ALREADY_SUCCEEDED", result: existing.resultPayload };
    }

    if (existing.status === "FAILED_RETRYABLE") {
      const reclaimed = await prisma.idempotencyKey.updateMany({
        where: { key: idempotencyKey, status: "FAILED_RETRYABLE" },
        data: { status: "IN_FLIGHT" },
      });
      if (reclaimed.count === 1) {
        return { state: "ACQUIRED" };
      }
    }

    await prisma.idempotencyKey.update({
      where: { key: idempotencyKey },
      data: { status: "UNKNOWN_OUTCOME" },
    });

    return {
      state: "RECONCILIATION_REQUIRED",
      reason: `Previous attempt left key ${idempotencyKey} in ${existing.status}; failing closed to prevent duplicate side effects.`,
    };
  }
}

async function handleApprove(runId: string, approvalId: string): Promise<void> {
  await workflowService.transitionStatus(runId, "RUNNING");

  const approval = await prisma.approvalRequest.findUnique({
    where: { id: approvalId },
  });
  if (!approval) return;

  const idempotencyKey = `approval:${approval.id}:${approval.toolName}`;
  const lock = await acquireExecutionLock(idempotencyKey, runId, approval.toolName);

  if (lock.state === "ALREADY_SUCCEEDED") {
    const updatedStep = await prisma.runStep.update({
      where: { id: approval.stepId },
      data: {
        status: "COMPLETED",
        stateVersion: { increment: 1 },
        outputPayload: { deduplicated: true, cachedResult: lock.result } as Prisma.InputJsonValue,
        completedAt: new Date(),
      },
    });
    emitRunEvent(runId, SOCKET_EVENTS.STEP_UPDATED, updatedStep);
    await workflowService.transitionStatus(runId, "COMPLETED");
    return;
  }

  if (lock.state === "RECONCILIATION_REQUIRED") {
    const uncertainStep = await prisma.runStep.update({
      where: { id: approval.stepId },
      data: {
        status: "UNKNOWN_OUTCOME",
        stateVersion: { increment: 1 },
        outputPayload: { reconciliationRequired: true, reason: lock.reason },
        completedAt: new Date(),
      },
    });
    emitRunEvent(runId, SOCKET_EVENTS.STEP_UPDATED, uncertainStep);
    await workflowService.transitionStatus(runId, "NEEDS_RECONCILIATION", lock.reason);
    return;
  }

  const finalPayload = approval.editedPayload ?? approval.proposedPayload;
  await sleep(500);

  const executionResult: Record<string, unknown> = {
    executed: true,
    tool: approval.toolName,
    payload: finalPayload,
    timestamp: new Date().toISOString(),
  };

  await prisma.idempotencyKey.update({
    where: { key: idempotencyKey },
    data: {
      status: "SUCCEEDED",
      resultPayload: executionResult as Prisma.InputJsonValue,
    },
  });

  const updatedStep = await prisma.runStep.update({
    where: { id: approval.stepId },
    data: {
      status: "COMPLETED",
      stateVersion: { increment: 1 },
      outputPayload: executionResult as Prisma.InputJsonValue,
      durationMs: 500,
      completedAt: new Date(),
    },
  });

  emitRunEvent(runId, SOCKET_EVENTS.STEP_UPDATED, updatedStep);
  await workflowService.transitionStatus(runId, "COMPLETED");
}

async function handleReject(runId: string, approvalId: string): Promise<void> {
  await workflowService.transitionStatus(runId, "RUNNING");

  const approval = await prisma.approvalRequest.findUnique({
    where: { id: approvalId },
  });

  if (approval) {
    const skippedStep = await prisma.runStep.update({
      where: { id: approval.stepId },
      data: {
        status: "SKIPPED",
        stateVersion: { increment: 1 },
        outputPayload: { rejected: true, feedback: approval.feedback ?? "Rejected by user" },
        completedAt: new Date(),
      },
    });
    emitRunEvent(runId, SOCKET_EVENTS.STEP_UPDATED, skippedStep);
  }

  await workflowService.transitionStatus(runId, "COMPLETED");
}

async function processWorkflowJob(job: Job<WorkflowJobData>): Promise<void> {
  const { runId, action, approvalId } = job.data;

  const run = await prisma.workflowRun.findUnique({ where: { id: runId } });
  if (!run || run.status === "CANCELLED") return;

  if (action === "START") return handleStart(runId, run.goal);
  if (action === "RESUME_AFTER_APPROVAL" && approvalId) return handleApprove(runId, approvalId);
  if (action === "REPLAN_AFTER_REJECTION" && approvalId) return handleReject(runId, approvalId);
}

export function startWorkflowWorker(): Worker<WorkflowJobData> {
  const worker = new Worker<WorkflowJobData>(WORKFLOW_QUEUE_NAME, processWorkflowJob, {
    connection: redisConnection,
    concurrency: 5,
  });

  worker.on("failed", async (job, err) => {
    console.error(`[Worker] Job ${job?.id} failed:`, err);
    if (job?.data.runId) {
      try {
        await workflowService.transitionStatus(job.data.runId, "FAILED", err.message);
      } catch {
        // Ignore if run is already in a terminal state
      }
    }
  });

  return worker;
}
