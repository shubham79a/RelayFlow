import { desc, eq, asc } from "drizzle-orm";
import {
  canTransitionWorkflow,
  CreateWorkflowRunInput,
  SOCKET_EVENTS,
  WorkflowStatus,
} from "@relayflow/shared";
import { db } from "../../db/index.js";
import { approvalRequests, runSteps, workflowRuns } from "../../db/schema.js";
import { enqueueWorkflowJob } from "../../queue/workflow.queue.js";
import { emitRunEvent } from "../../realtime/socket.js";

export class WorkflowService {
  async listRuns() {
    return db.select().from(workflowRuns).orderBy(desc(workflowRuns.createdAt)).limit(50);
  }

  async getRunById(runId: string) {
    const [run] = await db.select().from(workflowRuns).where(eq(workflowRuns.id, runId));
    if (!run) return null;

    const steps = await db
      .select()
      .from(runSteps)
      .where(eq(runSteps.runId, runId))
      .orderBy(asc(runSteps.stepIndex));

    const approvals = await db
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.runId, runId))
      .orderBy(desc(approvalRequests.createdAt));

    return { ...run, steps, approvals };
  }

  async createRun(input: CreateWorkflowRunInput) {
    const title =
      input.title?.trim() ||
      input.goal.trim().slice(0, 60) + (input.goal.trim().length > 60 ? "..." : "");

    const [run] = await db
      .insert(workflowRuns)
      .values({
        title,
        goal: input.goal.trim(),
        status: "QUEUED",
      })
      .returning();

    await enqueueWorkflowJob({ runId: run.id, action: "START" });
    emitRunEvent(run.id, SOCKET_EVENTS.RUN_UPDATED, run);

    return run;
  }

  async transitionStatus(runId: string, nextStatus: WorkflowStatus, errorMessage?: string) {
    const [existing] = await db.select().from(workflowRuns).where(eq(workflowRuns.id, runId));
    if (!existing) {
      throw new Error(`Workflow run ${runId} not found`);
    }

    if (!canTransitionWorkflow(existing.status as WorkflowStatus, nextStatus)) {
      throw new Error(`Invalid state transition: ${existing.status} -> ${nextStatus}`);
    }

    const [updated] = await db
      .update(workflowRuns)
      .set({
        status: nextStatus,
        errorMessage: errorMessage ?? existing.errorMessage,
        updatedAt: new Date(),
      })
      .where(eq(workflowRuns.id, runId))
      .returning();

    emitRunEvent(runId, SOCKET_EVENTS.RUN_UPDATED, updated);
    return updated;
  }

  async cancelRun(runId: string) {
    const updated = await this.transitionStatus(runId, "CANCELLED");
    await db
      .update(approvalRequests)
      .set({ status: "CANCELLED", resolvedAt: new Date() })
      .where(eq(approvalRequests.runId, runId));
    return updated;
  }
}

export const workflowService = new WorkflowService();
