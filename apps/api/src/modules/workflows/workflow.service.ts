import {
  canTransitionWorkflow,
  CreateWorkflowRunInput,
  SOCKET_EVENTS,
  WorkflowStatus,
} from "@relayflow/shared";
import { prisma } from "../../db/index.js";
import { enqueueWorkflowJob } from "../../queue/workflow.queue.js";
import { emitRunEvent } from "../../realtime/socket.js";

export class WorkflowService {
  async listRuns() {
    return prisma.workflowRun.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
    });
  }

  async getRunById(runId: string) {
    return prisma.workflowRun.findUnique({
      where: { id: runId },
      include: {
        steps: { orderBy: { stepIndex: "asc" } },
        approvals: { orderBy: { createdAt: "desc" } },
      },
    });
  }

  async createRun(input: CreateWorkflowRunInput) {
    const title =
      input.title?.trim() ||
      input.goal.trim().slice(0, 60) + (input.goal.trim().length > 60 ? "..." : "");

    // 1. Save run in Postgres
    const run = await prisma.workflowRun.create({
      data: {
        title,
        goal: input.goal.trim(),
        status: "QUEUED",
      },
    });

    // 2. Push job into Redis (BullMQ) so it runs in the background
    await enqueueWorkflowJob({ runId: run.id, action: "START" });
    // 3. Tell connected browsers a new run exists
    emitRunEvent(run.id, SOCKET_EVENTS.RUN_UPDATED, run);

    return run;
  }

  async transitionStatus(runId: string, nextStatus: WorkflowStatus, errorMessage?: string) {
    const existing = await prisma.workflowRun.findUnique({ where: { id: runId } });
    if (!existing) {
      throw new Error(`Workflow run ${runId} not found`);
    }

    if (!canTransitionWorkflow(existing.status as WorkflowStatus, nextStatus)) {
      throw new Error(`Invalid state transition: ${existing.status} -> ${nextStatus}`);
    }

    const updated = await prisma.workflowRun.update({
      where: { id: runId },
      data: {
        status: nextStatus,
        errorMessage: errorMessage ?? existing.errorMessage,
      },
    });

    emitRunEvent(runId, SOCKET_EVENTS.RUN_UPDATED, updated);
    return updated;
  }

  async cancelRun(runId: string) {
    const updated = await this.transitionStatus(runId, "CANCELLED");
    await prisma.approvalRequest.updateMany({
      where: { runId, status: "PENDING" },
      data: { status: "CANCELLED", resolvedAt: new Date() },
    });
    return updated;
  }
}

export const workflowService = new WorkflowService();
