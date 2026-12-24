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
] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export const APPROVAL_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/**
 * Explicit state machine transitions for a workflow run.
 * Any transition outside this map is rejected to prevent invalid state corruption.
 */
export const ALLOWED_WORKFLOW_TRANSITIONS: Record<WorkflowStatus, readonly WorkflowStatus[]> = {
  QUEUED: ["RUNNING", "CANCELLED", "FAILED"],
  RUNNING: ["WAITING_APPROVAL", "COMPLETED", "FAILED", "CANCELLED"],
  WAITING_APPROVAL: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: ["RUNNING", "FAILED", "CANCELLED"],
  REJECTED: ["RUNNING", "CANCELLED", "FAILED"],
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
