import { eq } from "drizzle-orm";
import { ResolveApprovalInput, SOCKET_EVENTS } from "@relayflow/shared";
import { db } from "../../db/index.js";
import { approvalRequests } from "../../db/schema.js";
import { enqueueWorkflowJob } from "../../queue/workflow.queue.js";
import { emitRunEvent } from "../../realtime/socket.js";
import { workflowService } from "../workflows/workflow.service.js";

export class ApprovalService {
  async listPendingApprovals() {
    return db
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.status, "PENDING"));
  }

  async resolveApproval(approvalId: string, input: ResolveApprovalInput) {
    const [approval] = await db
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.id, approvalId));

    if (!approval) {
      throw new Error(`Approval request ${approvalId} not found`);
    }

    if (approval.status !== "PENDING") {
      throw new Error(`Approval request is already ${approval.status}`);
    }

    const [updatedApproval] = await db
      .update(approvalRequests)
      .set({
        status: input.decision,
        editedPayload: input.editedPayload ?? null,
        feedback: input.feedback ?? null,
        resolvedAt: new Date(),
      })
      .where(eq(approvalRequests.id, approvalId))
      .returning();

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
