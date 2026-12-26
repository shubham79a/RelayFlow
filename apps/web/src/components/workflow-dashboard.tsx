"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SOCKET_EVENTS, WorkflowStatus } from "@relayflow/shared";
import {
  CheckCircle2,
  Clock,
  Play,
  ShieldAlert,
  Terminal,
  XCircle,
  Loader2,
} from "lucide-react";
import { api, ApprovalRequestDTO } from "@/lib/api";
import { getSocket } from "@/lib/socket";
import { Button } from "@/components/ui/button";
import { Badge, BadgeProps } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

function statusBadgeVariant(status: WorkflowStatus): BadgeProps["variant"] {
  switch (status) {
    case "COMPLETED":
    case "APPROVED":
      return "success";
    case "WAITING_APPROVAL":
    case "NEEDS_RECONCILIATION":
      return "warning";
    case "FAILED":
    case "REJECTED":
    case "CANCELLED":
      return "danger";
    case "RUNNING":
      return "default";
    default:
      return "muted";
  }
}

export function WorkflowDashboard() {
  const queryClient = useQueryClient();
  const [goal, setGoal] = React.useState("");
  const [selectedRunId, setSelectedRunId] = React.useState<string | null>(null);
  const [editedPayloadText, setEditedPayloadText] = React.useState("");

  const runsQuery = useQuery({
    queryKey: ["workflow-runs"],
    queryFn: api.listRuns,
  });

  const activeRunId = selectedRunId ?? runsQuery.data?.runs[0]?.id ?? null;

  const runDetailQuery = useQuery({
    queryKey: ["workflow-run", activeRunId],
    queryFn: () => api.getRun(activeRunId!),
    enabled: Boolean(activeRunId),
  });

  const pendingApproval: ApprovalRequestDTO | undefined =
    runDetailQuery.data?.run.approvals.find((a) => a.status === "PENDING");

  React.useEffect(() => {
    if (pendingApproval) {
      setEditedPayloadText(JSON.stringify(pendingApproval.proposedPayload, null, 2));
    }
  }, [pendingApproval?.id]);

  React.useEffect(() => {
    const socket = getSocket();

    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: ["workflow-runs"] });
      if (activeRunId) {
        void queryClient.invalidateQueries({ queryKey: ["workflow-run", activeRunId] });
      }
    };

    const events = [
      SOCKET_EVENTS.RUN_UPDATED,
      SOCKET_EVENTS.STEP_CREATED,
      SOCKET_EVENTS.STEP_UPDATED,
      SOCKET_EVENTS.APPROVAL_REQUESTED,
      SOCKET_EVENTS.APPROVAL_RESOLVED,
    ];

    events.forEach((evt) => socket.on(evt, refresh));
    if (activeRunId) {
      socket.emit(SOCKET_EVENTS.JOIN_RUN, activeRunId);
    }

    return () => {
      events.forEach((evt) => socket.off(evt, refresh));
      if (activeRunId) {
        socket.emit(SOCKET_EVENTS.LEAVE_RUN, activeRunId);
      }
    };
  }, [activeRunId, queryClient]);

  const createMutation = useMutation({
    mutationFn: api.createRun,
    onSuccess: ({ run }) => {
      setGoal("");
      setSelectedRunId(run.id);
      void queryClient.invalidateQueries({ queryKey: ["workflow-runs"] });
    },
  });

  const resolveMutation = useMutation({
    mutationFn: ({
      approvalId,
      decision,
    }: {
      approvalId: string;
      decision: "APPROVED" | "REJECTED";
    }) => {
      let editedPayload: Record<string, unknown> | undefined;
      if (decision === "APPROVED" && editedPayloadText.trim()) {
        editedPayload = JSON.parse(editedPayloadText) as Record<string, unknown>;
      }
      return api.resolveApproval(approvalId, {
        decision,
        editedPayload,
        feedback: decision === "REJECTED" ? "Rejected by operator from dashboard" : undefined,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["workflow-runs"] });
      if (activeRunId) {
        void queryClient.invalidateQueries({ queryKey: ["workflow-run", activeRunId] });
      }
    },
  });

  const handleLaunch = (e: React.FormEvent) => {
    e.preventDefault();
    if (goal.trim().length < 10) return;
    createMutation.mutate({ goal: goal.trim() });
  };

  const activeRun = runDetailQuery.data?.run;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-col gap-2 border-b border-zinc-800 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">RelayFlow</h1>
          <p className="text-sm text-zinc-400">
            Human-in-the-Loop AI Workflow Engine — Safe automation with approval checkpoints
          </p>
        </div>
        <Badge variant="default">Phase 1: Durable State &amp; Queue Active</Badge>
      </header>

      {/* Launch Form */}
      <Card>
        <CardHeader>
          <CardTitle>Launch New Workflow</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleLaunch} className="flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder='e.g. "Triage open GitHub bug issues, draft a summary, and post to #triage after approval"'
              className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
            />
            <Button type="submit" disabled={createMutation.isPending || goal.trim().length < 10}>
              {createMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Play className="h-4 w-4" />
              )}
              Run Workflow
            </Button>
          </form>
          {createMutation.isError && (
            <p className="mt-2 text-xs text-red-400">{createMutation.error.message}</p>
          )}
        </CardContent>
      </Card>

      {/* Main Split View */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Runs List */}
        <Card className="lg:col-span-4">
          <CardHeader>
            <CardTitle>Recent Runs</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {runsQuery.isLoading && <p className="text-sm text-zinc-400">Loading runs...</p>}
            {runsQuery.data?.runs.length === 0 && (
              <p className="text-sm text-zinc-500">No workflow runs yet. Launch one above.</p>
            )}
            {runsQuery.data?.runs.map((run) => (
              <button
                key={run.id}
                onClick={() => setSelectedRunId(run.id)}
                className={`w-full rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                  activeRunId === run.id
                    ? "border-zinc-500 bg-zinc-800/70"
                    : "border-zinc-800 bg-zinc-950/50 hover:border-zinc-700"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{run.title}</span>
                  <Badge variant={statusBadgeVariant(run.status)}>{run.status}</Badge>
                </div>
                <p className="mt-1 truncate text-xs text-zinc-500">{run.goal}</p>
              </button>
            ))}
          </CardContent>
        </Card>

        {/* Right: Active Run Timeline & HITL Card */}
        <div className="space-y-6 lg:col-span-8">
          {!activeRun ? (
            <Card>
              <CardContent className="py-12 text-center text-sm text-zinc-500">
                Select or launch a workflow run to inspect live steps.
              </CardContent>
            </Card>
          ) : (
            <>
              {pendingApproval && (
                <Card className="border-amber-500/50 bg-amber-950/15">
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <CardTitle className="flex items-center gap-2 text-amber-300">
                        <ShieldAlert className="h-5 w-5" />
                        Approval Required: {pendingApproval.toolName}
                      </CardTitle>
                      <Badge variant="warning">WAITING_APPROVAL</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <p className="text-xs text-zinc-300">
                      Review or edit the proposed payload before executing this side-effecting tool:
                    </p>
                    <textarea
                      rows={5}
                      value={editedPayloadText}
                      onChange={(e) => setEditedPayloadText(e.target.value)}
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-950 p-3 font-mono text-xs text-zinc-100 focus:border-amber-400 focus:outline-none"
                    />
                    <div className="flex items-center gap-3">
                      <Button
                        onClick={() =>
                          resolveMutation.mutate({
                            approvalId: pendingApproval.id,
                            decision: "APPROVED",
                          })
                        }
                        disabled={resolveMutation.isPending}
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        Approve &amp; Execute
                      </Button>
                      <Button
                        variant="destructive"
                        onClick={() =>
                          resolveMutation.mutate({
                            approvalId: pendingApproval.id,
                            decision: "REJECTED",
                          })
                        }
                        disabled={resolveMutation.isPending}
                      >
                        <XCircle className="h-4 w-4" />
                        Reject
                      </Button>
                    </div>
                    {resolveMutation.isError && (
                      <p className="text-xs text-red-400">{resolveMutation.error.message}</p>
                    )}
                  </CardContent>
                </Card>
              )}

              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-3">
                    <CardTitle>{activeRun.title}</CardTitle>
                    <Badge variant={statusBadgeVariant(activeRun.status)}>{activeRun.status}</Badge>
                  </div>
                  <p className="text-xs text-zinc-400">{activeRun.goal}</p>
                </CardHeader>
                <CardContent className="space-y-3">
                  {activeRun.steps.length === 0 && (
                    <p className="text-sm text-zinc-500">Queued... waiting for worker pickup.</p>
                  )}
                  {activeRun.steps.map((step) => (
                    <div
                      key={step.id}
                      className="rounded-lg border border-zinc-800 bg-zinc-950 p-3.5 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <Terminal className="h-4 w-4 text-zinc-400" />
                          <span>
                            Step {step.stepIndex}: {step.toolName ?? step.type}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          {step.durationMs !== null && (
                            <span className="flex items-center gap-1 text-xs text-zinc-500">
                              <Clock className="h-3 w-3" />
                              {step.durationMs}ms
                            </span>
                          )}
                          <Badge
                            variant={
                              step.status === "COMPLETED"
                                ? "success"
                                : step.status === "WAITING_APPROVAL" ||
                                    step.status === "UNKNOWN_OUTCOME"
                                  ? "warning"
                                  : step.status === "FAILED"
                                    ? "danger"
                                    : "default"
                            }
                          >
                            {step.status}
                          </Badge>
                        </div>
                      </div>
                      {step.reasoning && (
                        <p className="text-xs text-zinc-400">{step.reasoning}</p>
                      )}
                      {step.outputPayload && (
                        <pre className="overflow-x-auto rounded bg-zinc-900 p-2 text-xs text-zinc-300">
                          {JSON.stringify(step.outputPayload, null, 2)}
                        </pre>
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
