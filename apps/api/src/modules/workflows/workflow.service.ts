import { Prisma } from "@prisma/client";
import {
  canTransitionWorkflow,
  CreateWorkflowRunInput,
  SOCKET_EVENTS,
  WorkflowStatus,
} from "@relayflow/shared";
import { prisma } from "../../db/index.js";
import { enqueueWorkflowJob } from "../../queue/workflow.queue.js";
import { emitRunEvent } from "../../realtime/socket.js";

export type DbTx = Prisma.TransactionClient;

export class WorkflowService {
  async listRuns(workspaceId = "demo") {
    return prisma.workflowRun.findMany({
      where: { workspaceId },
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

    const run = await prisma.workflowRun.create({
      data: {
        workspaceId: input.workspaceId ?? "demo",
        title,
        goal: input.goal.trim(),
        status: "QUEUED",
        maxSteps: input.maxSteps ?? 10,
      },
    });

    await enqueueWorkflowJob({ runId: run.id, action: "START" });
    emitRunEvent(run.id, SOCKET_EVENTS.RUN_UPDATED, run);

    return run;
  }

  /**
   * Executes a state-machine transition atomically inside an existing Prisma transaction.
   * Uses optimistic compare-and-set on `status` to prevent concurrent transition races.
   */
  async transitionStatusInTx(
    tx: DbTx,
    runId: string,
    nextStatus: WorkflowStatus,
    errorMessage?: string
  ) {
    const existing = await tx.workflowRun.findUnique({ where: { id: runId } });
    if (!existing) {
      throw new Error(`Workflow run ${runId} not found`);
    }

    if (!canTransitionWorkflow(existing.status as WorkflowStatus, nextStatus)) {
      throw new Error(`Invalid state transition: ${existing.status} -> ${nextStatus}`);
    }

    const updatedCount = await tx.workflowRun.updateMany({
      where: { id: runId, status: existing.status },
      data: {
        status: nextStatus,
        errorMessage: errorMessage ?? existing.errorMessage,
      },
    });

    if (updatedCount.count === 0) {
      throw new Error(`Concurrent state modification detected for run ${runId}`);
    }

    return tx.workflowRun.findUniqueOrThrow({ where: { id: runId } });
  }

  async transitionStatus(runId: string, nextStatus: WorkflowStatus, errorMessage?: string) {
    const updated = await prisma.$transaction((tx) =>
      this.transitionStatusInTx(tx, runId, nextStatus, errorMessage)
    );
    emitRunEvent(runId, SOCKET_EVENTS.RUN_UPDATED, updated);
    return updated;
  }

  async cancelRun(runId: string) {
    const updated = await prisma.$transaction(async (tx) => {
      const run = await this.transitionStatusInTx(tx, runId, "CANCELLED");
      await tx.approvalRequest.updateMany({
        where: { runId, status: "PENDING" },
        data: { status: "CANCELLED", resolvedAt: new Date() },
      });
      return run;
    });
    emitRunEvent(runId, SOCKET_EVENTS.RUN_UPDATED, updated);
    return updated;
  }
}

export const workflowService = new WorkflowService();
