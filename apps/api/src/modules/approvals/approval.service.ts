import { Prisma } from "@prisma/client";
import { ResolveApprovalInput, SOCKET_EVENTS } from "@relayflow/shared";
import { prisma } from "../../db/index.js";
import { enqueueWorkflowJob } from "../../queue/workflow.queue.js";
import { emitRunEvent } from "../../realtime/socket.js";
import { toolRegistry } from "../tools/registry.js";
import { workflowService } from "../workflows/workflow.service.js";

export class ApprovalService {
  async listPendingApprovals() {
    return prisma.approvalRequest.findMany({
      where: { status: "PENDING" },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Atomically resolves a PENDING approval request inside a DB transaction.
   * Prevents double-clicks or concurrent tab requests from enqueuing duplicate resume jobs.
   */
  async resolveApproval(approvalId: string, input: ResolveApprovalInput) {
    const existing = await prisma.approvalRequest.findUnique({
      where: { id: approvalId },
    });

    if (!existing) {
      throw new Error(`Approval request ${approvalId} not found`);
    }

    if (existing.expiresAt && existing.expiresAt.getTime() < Date.now()) {
      await prisma.$transaction(async (tx) => {
        const expired = await tx.approvalRequest.updateMany({
          where: { id: approvalId, status: "PENDING" },
          data: { status: "CANCELLED", resolvedAt: new Date() },
        });
        if (expired.count > 0) {
          await workflowService.transitionStatusInTx(
            tx,
            existing.runId,
            "FAILED",
            "Approval request expired before resolution"
          );
        }
      });
      throw new Error("Approval request has expired");
    }

    const nextRunStatus = input.decision === "APPROVED" ? "APPROVED" : "REJECTED";
    const resolvedAt = new Date();

    let validatedEditedPayload: Record<string, unknown> | undefined = input.editedPayload;
    if (
      input.decision === "APPROVED" &&
      input.editedPayload &&
      toolRegistry.has(existing.toolName)
    ) {
      validatedEditedPayload = toolRegistry.validateInput(existing.toolName, input.editedPayload);
    }

    const { updatedApproval, updatedRun } = await prisma.$transaction(async (tx) => {
      // Atomic compare-and-set: only one caller can transition PENDING -> APPROVED/REJECTED
      const claimed = await tx.approvalRequest.updateMany({
        where: { id: approvalId, status: "PENDING" },
        data: {
          status: input.decision,
          editedPayload: validatedEditedPayload
            ? (validatedEditedPayload as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          feedback: input.feedback ?? null,
          resolvedAt,
        },
      });

      if (claimed.count === 0) {
        throw new Error("Approval request was already resolved");
      }

      const updatedRun = await workflowService.transitionStatusInTx(
        tx,
        existing.runId,
        nextRunStatus
      );
      const updatedApproval = await tx.approvalRequest.findUniqueOrThrow({
        where: { id: approvalId },
      });

      return { updatedApproval, updatedRun };
    });

    emitRunEvent(updatedApproval.runId, SOCKET_EVENTS.APPROVAL_RESOLVED, updatedApproval);
    emitRunEvent(updatedApproval.runId, SOCKET_EVENTS.RUN_UPDATED, updatedRun);

    await enqueueWorkflowJob({
      runId: updatedApproval.runId,
      action: input.decision === "APPROVED" ? "RESUME_AFTER_APPROVAL" : "REPLAN_AFTER_REJECTION",
      approvalId: updatedApproval.id,
    });

    return updatedApproval;
  }
}

export const approvalService = new ApprovalService();
