import { z } from "zod";

export const WORKFLOW_STATUSES = [
  "QUEUED",
  "RUNNING",
  "WAITING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
  "NEEDS_RECONCILIATION",
] as const;

export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number];

export const STEP_TYPES = ["PLAN", "TOOL_READ", "TOOL_WRITE", "SYSTEM"] as const;
export type StepType = (typeof STEP_TYPES)[number];

export const STEP_STATUSES = [
  "PENDING",
  "RUNNING",
  "WAITING_APPROVAL",
  "COMPLETED",
  "FAILED",
  "SKIPPED",
  "UNKNOWN_OUTCOME",
] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export const APPROVAL_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const IDEMPOTENCY_STATUSES = [
  "IN_FLIGHT",
  "SUCCEEDED",
  "FAILED_RETRYABLE",
  "UNKNOWN_OUTCOME",
] as const;
export type IdempotencyStatus = (typeof IDEMPOTENCY_STATUSES)[number];

/**
 * Explicit state machine transitions for a workflow run.
 * Any transition outside this map is rejected to prevent invalid state corruption.
 */
export const ALLOWED_WORKFLOW_TRANSITIONS: Record<WorkflowStatus, readonly WorkflowStatus[]> = {
  QUEUED: ["RUNNING", "CANCELLED", "FAILED"],
  RUNNING: ["WAITING_APPROVAL", "COMPLETED", "FAILED", "CANCELLED", "NEEDS_RECONCILIATION"],
  WAITING_APPROVAL: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: ["RUNNING", "FAILED", "CANCELLED"],
  REJECTED: ["RUNNING", "CANCELLED", "FAILED"],
  NEEDS_RECONCILIATION: ["COMPLETED", "FAILED", "CANCELLED"],
  COMPLETED: [],
  FAILED: ["QUEUED"], // Allows manual retry
  CANCELLED: [],
};

export function canTransitionWorkflow(from: WorkflowStatus, to: WorkflowStatus): boolean {
  return ALLOWED_WORKFLOW_TRANSITIONS[from].includes(to);
}

export const CreateWorkflowRunSchema = z.object({
  title: z.string().min(3).max(120).optional(),
  goal: z.string().min(10, "Please describe the workflow goal in at least 10 characters").max(4000),
  workspaceId: z.string().min(1).max(64).optional(),
  maxSteps: z.number().int().min(1).max(25).optional(),
});

export type CreateWorkflowRunInput = z.infer<typeof CreateWorkflowRunSchema>;

export const ResolveApprovalSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  editedPayload: z.record(z.unknown()).optional(),
  feedback: z.string().max(2000).optional(),
});

export type ResolveApprovalInput = z.infer<typeof ResolveApprovalSchema>;

export const SOCKET_EVENTS = {
  JOIN_RUN: "run:join",
  LEAVE_RUN: "run:leave",
  RUN_UPDATED: "run:updated",
  STEP_CREATED: "step:created",
  STEP_UPDATED: "step:updated",
  APPROVAL_REQUESTED: "approval:requested",
  APPROVAL_RESOLVED: "approval:resolved",
} as const;
