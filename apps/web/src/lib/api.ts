import type {
  ApprovalStatus,
  CreateWorkflowRunInput,
  ResolveApprovalInput,
  StepStatus,
  StepType,
  WorkflowStatus,
} from "@relayflow/shared";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export interface WorkflowRunDTO {
  id: string;
  workspaceId: string;
  title: string;
  goal: string;
  status: WorkflowStatus;
  currentStepIndex: number;
  maxSteps: number;
  totalTokens: number;
  estimatedCostUsd: string;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RunStepDTO {
  id: string;
  runId: string;
  stepIndex: number;
  type: StepType;
  status: StepStatus;
  stateVersion: number;
  toolName: string | null;
  reasoning: string | null;
  inputPayload: Record<string, unknown> | null;
  outputPayload: Record<string, unknown> | null;
  durationMs: number | null;
  tokensUsed: number | null;
  createdAt: string;
  completedAt: string | null;
}

export interface ApprovalRequestDTO {
  id: string;
  runId: string;
  stepId: string;
  toolName: string;
  proposedPayload: Record<string, unknown>;
  editedPayload: Record<string, unknown> | null;
  status: ApprovalStatus;
  feedback: string | null;
  expiresAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface WorkflowRunDetailDTO extends WorkflowRunDTO {
  steps: RunStepDTO[];
  approvals: ApprovalRequestDTO[];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Request failed with status ${res.status}`);
  }

  return res.json() as Promise<T>;
}

export const api = {
  listRuns: () => request<{ runs: WorkflowRunDTO[] }>("/api/workflows"),
  getRun: (id: string) => request<{ run: WorkflowRunDetailDTO }>(`/api/workflows/${id}`),
  createRun: (data: CreateWorkflowRunInput) =>
    request<{ run: WorkflowRunDTO }>("/api/workflows", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  cancelRun: (id: string) =>
    request<{ run: WorkflowRunDTO }>(`/api/workflows/${id}/cancel`, {
      method: "POST",
    }),
  resolveApproval: (approvalId: string, data: ResolveApprovalInput) =>
    request<{ approval: ApprovalRequestDTO }>(`/api/approvals/${approvalId}/resolve`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
};
