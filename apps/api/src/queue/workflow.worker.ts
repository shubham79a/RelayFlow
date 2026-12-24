import { Worker, Job } from "bullmq";
import { eq } from "drizzle-orm";
import { SOCKET_EVENTS } from "@relayflow/shared";
import { db } from "../db/index.js";
import { approvalRequests, idempotencyKeys, runSteps, workflowRuns } from "../db/schema.js";
import { redisConnection, WORKFLOW_QUEUE_NAME, WorkflowJobData } from "./workflow.queue.js";
import { emitRunEvent } from "../realtime/socket.js";
import { workflowService } from "../modules/workflows/workflow.service.js";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Phase 1 Worker:
 * Demonstrates durable BullMQ execution, state machine transitions,
 * HITL approval pause/resume, and DB-backed idempotency keys.
 * In Phase 2, the mock steps will be replaced by the modular LLM + Tool Registry loop.
 */
async function processWorkflowJob(job: Job<WorkflowJobData>): Promise<void> {
  const { runId, action, approvalId } = job.data;

  const [run] = await db.select().from(workflowRuns).where(eq(workflowRuns.id, runId));
  if (!run || run.status === "CANCELLED") return;

  if (action === "START") {
    await workflowService.transitionStatus(runId, "RUNNING");

    // Step 1: Plan
    const [planStep] = await db
      .insert(runSteps)
      .values({
        runId,
        stepIndex: 1,
        type: "PLAN",
        status: "RUNNING",
        reasoning: "Analyzing workflow goal and selecting read-only inspection tools.",
      })
      .returning();
    emitRunEvent(runId, SOCKET_EVENTS.STEP_CREATED, planStep);

    await sleep(600);

    const [completedPlan] = await db
      .update(runSteps)
      .set({
        status: "COMPLETED",
        outputPayload: { plan: ["Fetch context (READ)", "Draft action & request approval (WRITE)"] },
        durationMs: 600,
        completedAt: new Date(),
      })
      .where(eq(runSteps.id, planStep.id))
      .returning();
    emitRunEvent(runId, SOCKET_EVENTS.STEP_UPDATED, completedPlan);

    // Step 2: Simulated READ tool
    const [readStep] = await db
      .insert(runSteps)
      .values({
        runId,
        stepIndex: 2,
        type: "TOOL_READ",
        status: "RUNNING",
        toolName: "fetchContext",
        reasoning: "Gathering read-only context before proposing an external action.",
        inputPayload: { goal: run.goal },
      })
      .returning();
    emitRunEvent(runId, SOCKET_EVENTS.STEP_CREATED, readStep);

    await sleep(700);

    const [completedRead] = await db
      .update(runSteps)
      .set({
        status: "COMPLETED",
        outputPayload: { summary: "Context gathered successfully (Phase 1 stub)." },
        durationMs: 700,
        completedAt: new Date(),
      })
      .where(eq(runSteps.id, readStep.id))
      .returning();
    emitRunEvent(runId, SOCKET_EVENTS.STEP_UPDATED, completedRead);

    // Step 3: Proposed WRITE tool -> Pause for HITL approval
    const proposedPayload = {
      channel: "#triage",
      message: `Drafted summary for goal: "${run.goal}"`,
    };

    const [writeStep] = await db
      .insert(runSteps)
      .values({
        runId,
        stepIndex: 3,
        type: "TOOL_WRITE",
        status: "WAITING_APPROVAL",
        toolName: "postExternalUpdate",
        reasoning: "Side-effecting action detected. Pausing for human approval.",
        inputPayload: proposedPayload,
      })
      .returning();
    emitRunEvent(runId, SOCKET_EVENTS.STEP_CREATED, writeStep);

    const [approval] = await db
      .insert(approvalRequests)
      .values({
        runId,
        stepId: writeStep.id,
        toolName: "postExternalUpdate",
        proposedPayload,
        status: "PENDING",
      })
      .returning();

    await workflowService.transitionStatus(runId, "WAITING_APPROVAL");
    emitRunEvent(runId, SOCKET_EVENTS.APPROVAL_REQUESTED, approval);
    return;
  }

  if (action === "RESUME_AFTER_APPROVAL" && approvalId) {
    await workflowService.transitionStatus(runId, "RUNNING");

    const [approval] = await db
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.id, approvalId));

    if (!approval) return;

    const idempotencyKey = `approval:${approval.id}:${approval.toolName}`;
    const [existingKey] = await db
      .select()
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.key, idempotencyKey));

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

      await db.insert(idempotencyKeys).values({
        key: idempotencyKey,
        runId,
        toolName: approval.toolName,
        resultPayload: executionResult,
      });
    }

    const [updatedStep] = await db
      .update(runSteps)
      .set({
        status: "COMPLETED",
        outputPayload: executionResult,
        durationMs: 500,
        completedAt: new Date(),
      })
      .where(eq(runSteps.id, approval.stepId))
      .returning();

    emitRunEvent(runId, SOCKET_EVENTS.STEP_UPDATED, updatedStep);
    await workflowService.transitionStatus(runId, "COMPLETED");
    return;
  }

  if (action === "REPLAN_AFTER_REJECTION" && approvalId) {
    await workflowService.transitionStatus(runId, "RUNNING");

    const [approval] = await db
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.id, approvalId));

    if (approval) {
      const [skippedStep] = await db
        .update(runSteps)
        .set({
          status: "SKIPPED",
          outputPayload: { rejected: true, feedback: approval.feedback ?? "Rejected by user" },
          completedAt: new Date(),
        })
        .where(eq(runSteps.id, approval.stepId))
        .returning();
      emitRunEvent(runId, SOCKET_EVENTS.STEP_UPDATED, skippedStep);
    }

    await workflowService.transitionStatus(runId, "COMPLETED");
  }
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
