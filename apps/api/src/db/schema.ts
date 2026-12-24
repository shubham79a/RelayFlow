import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  jsonb,
  pgEnum,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const workflowStatusEnum = pgEnum("workflow_status", [
  "QUEUED",
  "RUNNING",
  "WAITING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
]);

export const stepTypeEnum = pgEnum("step_type", [
  "PLAN",
  "TOOL_READ",
  "TOOL_WRITE",
  "SYSTEM",
]);

export const stepStatusEnum = pgEnum("step_status", [
  "PENDING",
  "RUNNING",
  "WAITING_APPROVAL",
  "COMPLETED",
  "FAILED",
  "SKIPPED",
]);

export const approvalStatusEnum = pgEnum("approval_status", [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "CANCELLED",
]);

export const workflowRuns = pgTable("workflow_runs", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull(),
  goal: text("goal").notNull(),
  status: workflowStatusEnum("status").notNull().default("QUEUED"),
  currentStepIndex: integer("current_step_index").notNull().default(0),
  totalTokens: integer("total_tokens").notNull().default(0),
  estimatedCostUsd: text("estimated_cost_usd").notNull().default("0.0000"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const runSteps = pgTable("run_steps", {
  id: uuid("id").defaultRandom().primaryKey(),
  runId: uuid("run_id")
    .notNull()
    .references(() => workflowRuns.id, { onDelete: "cascade" }),
  stepIndex: integer("step_index").notNull(),
  type: stepTypeEnum("type").notNull(),
  status: stepStatusEnum("status").notNull().default("PENDING"),
  toolName: text("tool_name"),
  reasoning: text("reasoning"),
  inputPayload: jsonb("input_payload").$type<Record<string, unknown>>(),
  outputPayload: jsonb("output_payload").$type<Record<string, unknown>>(),
  durationMs: integer("duration_ms"),
  tokensUsed: integer("tokens_used").default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
});

export const approvalRequests = pgTable("approval_requests", {
  id: uuid("id").defaultRandom().primaryKey(),
  runId: uuid("run_id")
    .notNull()
    .references(() => workflowRuns.id, { onDelete: "cascade" }),
  stepId: uuid("step_id")
    .notNull()
    .references(() => runSteps.id, { onDelete: "cascade" }),
  toolName: text("tool_name").notNull(),
  proposedPayload: jsonb("proposed_payload").$type<Record<string, unknown>>().notNull(),
  editedPayload: jsonb("edited_payload").$type<Record<string, unknown>>(),
  status: approvalStatusEnum("status").notNull().default("PENDING"),
  feedback: text("feedback"),
  resolvedAt: timestamp("resolved_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    key: text("key").notNull(),
    runId: uuid("run_id")
      .notNull()
      .references(() => workflowRuns.id, { onDelete: "cascade" }),
    toolName: text("tool_name").notNull(),
    resultPayload: jsonb("result_payload").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [uniqueIndex("idempotency_key_unique_idx").on(table.key)]
);
