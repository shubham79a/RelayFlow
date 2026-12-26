import { z } from "zod";
import type { ToolDefinition } from "./tool.types.js";

const SEEDED_RUNBOOKS = [
  {
    id: "RB-PAY-01",
    title: "Duplicate Checkout / Payment Idempotency",
    tags: ["stripe", "payments", "duplicate", "double-click", "checkout", "idempotency"],
    content:
      "Always require a client-generated idempotency key per checkout session and enforce a unique DB constraint with an IN_FLIGHT status before calling Stripe PaymentIntents. Disable the submit button optimistically on the frontend.",
  },
  {
    id: "RB-AUTH-02",
    title: "OAuth Refresh Token Race Condition",
    tags: ["oauth", "auth", "401", "refresh", "token", "loop"],
    content:
      "Single-use refresh tokens break when multiple browser tabs refresh concurrently. Use a Redis distributed lock or single-flight promise queue on the auth proxy with a 10-second grace window on rotated tokens.",
  },
  {
    id: "RB-PERF-03",
    title: "Large CSV Export Memory Spikes",
    tags: ["csv", "memory", "export", "stream", "performance", "oom"],
    content:
      "Never buffer full query results in Node.js heap. Stream database cursors in batches of 1,000 rows using Node Transform streams directly to HTTP response or object storage.",
  },
  {
    id: "RB-QUEUE-04",
    title: "BullMQ Retries & Dead-Letter Queue Triage",
    tags: ["bullmq", "redis", "retry", "backoff", "dlq", "worker"],
    content:
      "Configure exponential backoff with jitter for transient 5xx/network failures. Never auto-retry non-idempotent external mutations without verifying an IN_FLIGHT idempotency record.",
  },
];

export const docsSearchRunbookTool: ToolDefinition<{
  query: z.ZodString;
  limit: z.ZodDefault<z.ZodNumber>;
}> = {
  name: "docs_search_runbook",
  description:
    "Searches internal engineering runbooks for known root causes and remediation steps. Safe read-only tool.",
  riskLevel: "READ",
  inputSchema: z.object({
    query: z.string().min(2).max(200).describe("Keywords describing the bug, error, or system"),
    limit: z.number().int().min(1).max(5).default(2).describe("Maximum runbooks to return"),
  }),
  async execute(input) {
    const terms = input.query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const scored = SEEDED_RUNBOOKS.map((doc) => {
      const haystack = `${doc.title} ${doc.tags.join(" ")} ${doc.content}`.toLowerCase();
      const score = terms.reduce((acc, term) => (haystack.includes(term) ? acc + 1 : acc), 0);
      return { doc, score };
    })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, input.limit);

    const matches =
      scored.length > 0
        ? scored.map((s) => s.doc)
        : [SEEDED_RUNBOOKS[0]];

    return {
      mode: "sandbox",
      query: input.query,
      matches,
    };
  },
};
