import { Prisma } from "@prisma/client";
import { ResolveApprovalInput, SOCKET_EVENTS } from "@relayflow/shared";
import { prisma } from "../../db/index.js";
import { enqueueWorkflowJob } from "../../queue/workflow.queue.js";
import { emitRunEvent } from "../../realtime/socket.js";
import { workflowService } from "../workflows/workflow.service.js";

export class ApprovalService {
  async listPendingApprovals() {
    return prisma.approvalRequest.findMany({
      where: { status: "PENDING" },
      orderBy: { createdAt: "desc" },
    });
  }

  async resolveApproval(approvalId: string, input: ResolveApprovalInput) {
    const approval = await prisma.approvalRequest.findUnique({
      where: { id: approvalId },
    });

    if (!approval) {
      throw new Error(`Approval request ${approvalId} not found`);
    }

    if (approval.status !== "PENDING") {
      throw new Error(`Approval request is already ${approval.status}`);
    }

    const updatedApproval = await prisma.approvalRequest.update({
      where: { id: approvalId },
      data: {
        status: input.decision,
        editedPayload: input.editedPayload
          ? (input.editedPayload as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        feedback: input.feedback ?? null,
        resolvedAt: new Date(),
      },
    });

    emitRunEvent(approval.runId, SOCKET_EVENTS.APPROVAL_RESOLVED, updatedApproval);

    if (input.decision === "APPROVED") {
      await workflowService.transitionStatus(approval.runId, "APPROVED");
      await enqueueWorkflowJob({
        runId: approval.runId,
        action: "RESUME_AFTER_APPROVAL",
        approvalId: approval.id,
      });
    } else {
      await workflowService.transitionStatus(approval.runId, "REJECTED");
      await enqueueWorkflowJob({
        runId: approval.runId,
        action: "REPLAN_AFTER_REJECTION",
        approvalId: approval.id,
      });
    }

    return updatedApproval;
  }
}

export const approvalService = new ApprovalService();
