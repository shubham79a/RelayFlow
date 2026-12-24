import { Prisma } from "@prisma/client";
import { Worker, Job } from "bullmq";
import { SOCKET_EVENTS } from "@relayflow/shared";
import { prisma } from "../db/index.js";
import { redisConnection, WORKFLOW_QUEUE_NAME, WorkflowJobData } from "./workflow.queue.js";
import { emitRunEvent } from "../realtime/socket.js";
import { workflowService } from "../modules/workflows/workflow.service.js";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
    },
  });

  await workflowService.transitionStatus(runId, "WAITING_APPROVAL");
  emitRunEvent(runId, SOCKET_EVENTS.APPROVAL_REQUESTED, approval);
}

async function handleApprove(runId: string, approvalId: string): Promise<void> {
  await workflowService.transitionStatus(runId, "RUNNING");

  const approval = await prisma.approvalRequest.findUnique({
    where: { id: approvalId },
  });
  if (!approval) return;

  const idempotencyKey = `approval:${approval.id}:${approval.toolName}`;
  const existingKey = await prisma.idempotencyKey.findUnique({
    where: { key: idempotencyKey },
  });

  let executionResult: Record<string, unknown>;

  if (existingKey) {
    executionResult = {
      deduplicated: true,
      cachedResult: existingKey.resultPayload,
    };
  } else {
    const finalPayload = approval.editedPayload ?? approval.proposedPayload;
    await sleep(500);
    executionResult = {
      executed: true,
      tool: approval.toolName,
      payload: finalPayload,
      timestamp: new Date().toISOString(),
    };

    await prisma.idempotencyKey.create({
      data: {
        key: idempotencyKey,
        runId,
        toolName: approval.toolName,
        resultPayload: executionResult as Prisma.InputJsonValue,
      },
    });
  }

  const updatedStep = await prisma.runStep.update({
    where: { id: approval.stepId },
    data: {
      status: "COMPLETED",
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
