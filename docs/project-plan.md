# Human-in-the-Loop (HITL) AI Workflow Agent — Project Plan

> **Working Title:** **RelayFlow** (or **Gatekeeper AI**) — A fault-tolerant, human-in-the-loop AI workflow engine for automating multi-step operations with safe approval checkpoints.

---

## 0. In Plain English: What Is This?

Think of this project as **an AI assistant that actually gets multi-step work done across your apps, but always asks for your permission before doing anything risky or public.**

* **Normal Chatbots (like ChatGPT):** Only *talk* to you—you still have to copy-paste and click all the buttons yourself.
* **Fully Autonomous AI:** Clicks buttons and sends messages on its own—which is risky because if it makes a mistake, it can send the wrong email, refund the wrong order, or mess up a GitHub repo.
* **This Project (The Sweet Spot):** **AI does 90% of the boring prep work** (reading, researching, summarizing, drafting), and **pauses to let you review and click "Approve" (or edit it) for the final 10%** (actually posting, sending, or changing data).

Because you are building the **core workflow engine**, GitHub is just *one* example—you can plug in Slack, Email, Jira, Stripe, or internal databases as simple connectors.

---

## 1. Real-World Use Cases

In production engineering and operations, teams want AI to handle repetitive multi-step workflows—**not** just chat in a sidebar. However, they cannot let an LLM autonomously send emails, post to public Slack channels, refund customers, or close production issues without oversight.

### Primary Demo Use Case: **Automated GitHub Issue & Support Triage Copilot**
1. **Trigger:** A user submits a goal in natural language (or a webhook fires on a new GitHub issue / support ticket):
   > *"Inspect open GitHub issues labeled `bug` in repo X, check our internal runbook/docs for known fixes, draft a root-cause summary + reply comment, post the summary to `#triage` on Slack, and ask for my approval before posting the public GitHub comment."*
2. **Autonomous Read Phase (Safe):**
   * The agent plans the steps and runs **read-only tools** (`fetchGitHubIssues`, `searchKnowledgeBase`, `draftReply`) automatically via background workers.
3. **Human-in-the-Loop Checkpoint (Gated):**
   * When the agent reaches a **side-effecting tool** (`postGitHubComment`, `sendSlackMessage`, `sendEmail`), execution **pauses** in `WAITING_APPROVAL`.
   * The user receives a real-time notification in the dashboard with the exact proposed payload, reasoning, and an **editable diff/form**.
4. **Resume & Idempotent Execution:**
   * The user clicks **Approve** (optionally editing the draft), **Reject** (with feedback so the agent re-plans), or **Cancel**.
   * Upon approval, the worker resumes from the exact checkpoint using an **idempotency key** so the external API call executes **at most once**.

### Other Supported Real-World Scenarios (Plain English)
* **Customer Support:**
  * *AI does:* Reads a customer complaint, checks their order/billing status (read-only), and writes a polite reply or refund request.
  * *Waits for you:* Before actually sending the email or issuing the refund via Stripe.
* **Team Updates (Slack / Email / Jira):**
  * *AI does:* Reads a long bug report or meeting notes, breaks it into action items, and drafts a summary message.
  * *Waits for you:* Before creating the Jira/Linear tickets or posting the update in a public Slack channel.
* **Sales & Follow-ups:**
  * *AI does:* Researches a lead's company/profile, updates CRM notes, and drafts a personalized follow-up email.
  * *Waits for you:* Before hitting "Send" from Gmail/Resend.
* **Internal Admin / Database Cleanup:**
  * *AI does:* Checks which user accounts are stuck or which payments failed, and prepares a fix.
  * *Waits for you:* Before modifying or deleting any real records in the database.

---

## 2. Why This Is Required (The Problem Space)

Most AI demos fail in production for 5 specific reasons that this project directly solves:

| Problem with Naive AI Agents | Why It Matters in Production | How This Project Solves It |
| :--- | :--- | :--- |
| **Unchecked Side Effects** | An LLM hallucination can send wrong emails, delete records, or spam Slack. | **Tool Permission Tiers:** Read-only tools auto-run; write/external tools force a `WAITING_APPROVAL` checkpoint. |
| **HTTP Timeouts on Multi-Step Runs** | Agent loops take 15–120+ seconds; standard REST requests time out. | **Durable Background Queue (BullMQ + Redis):** Each step is a persistent job with retries and state saved in Postgres. |
| **Duplicate Actions on Retries** | If a worker crashes after calling an external API, retrying sends the email twice. | **Idempotency Keys & Leases:** Every side-effecting tool call is guarded by a DB-backed idempotency key. |
| **No Visibility ("Black Box")** | Users don't know what step the agent is on, why it chose a tool, or what it cost. | **Live Execution Timeline:** Real-time WebSocket/SSE step logs, token usage, latency, and tool I/O inspection. |
| **Prompt Injection / Malformed Args** | Untrusted input (e.g., inside a GitHub issue) can trick the LLM into calling dangerous tools with bad arguments. | **Strict Zod Validation + Policy Guardrails:** Every tool call is schema-validated and checked against role/scope rules before execution. |

---

## 2B. How Multi-Service Tasking Works (Tool Registry & Agent Loop)

Instead of hardcoding separate workflows for GitHub, Slack, Email, or Stripe, RelayFlow uses a **plug-and-play Tool Registry** combined with a **BullMQ Agent Loop**:

### 1. Plug-and-Play Tool Registry
Every external integration is a small, independent connector registered with 4 standard properties:
* **`name`**: Unique identifier (e.g., `github_get_issues`, `stripe_get_payment`, `slack_post_message`, `email_send`).
* **`description`**: Plain-English explanation telling the LLM *when* to use the tool.
* **`schema` (Zod)**: Strict input validation (e.g., `{ to, subject, body }`).
* **`riskLevel`**:
  * **`READ`** (safe: fetching data, searching docs) → **Auto-runs** in the background.
  * **`WRITE`** (side-effecting: posting, sending email, refunding, updating DB) → **Pauses** at `WAITING_APPROVAL` for human review.

### 2. Cross-Service Agent Loop (Example)
Suppose a user submits: *"Check support ticket #104, look up their payment in Stripe, post a summary in `#support-alerts` on Slack, and email them a refund confirmation—ask me before sending the email."*

1. **Turn 1:** Worker sends the goal + all registered tools to the LLM → LLM picks `tickets_get_by_id` (`READ`) → Worker auto-runs it and saves the output.
2. **Turn 2:** Worker feeds the ticket context back to the LLM → LLM picks `stripe_get_payment` (`READ`) → Worker auto-runs it and saves the payment status.
3. **Turn 3:** LLM picks `slack_post_message` (`WRITE`) → Worker **pauses** and creates an `ApprovalRequest` → User approves → Worker posts to Slack and enqueues the next turn.
4. **Turn 4:** LLM picks `email_send` (`WRITE`) → Worker **pauses** → User reviews/edits the email draft and clicks **Approve** → Worker sends the email (guarded by an `IdempotencyKey`) and marks the run `COMPLETED`.

### 3. Why This Stays Modular
* **Zero engine changes:** The workflow service, approval service, queue, and UI never need to know which external apps exist.
* **Drop-in connectors:** Adding a new service (e.g., Jira or Notion) only requires adding one new tool file and registering it.
* **Sandbox + Live modes:** Each tool can run in safe mock/sandbox mode for portfolio demos or live mode with real API tokens.

---

## 3. Tech Stack

Designed to leverage modern full-stack TypeScript + distributed systems patterns:

### Frontend
* **Framework:** Next.js (App Router) + TypeScript
* **Styling & UI:** Tailwind CSS + shadcn/ui
* **State & Data Fetching:** TanStack Query (server state) + Socket.IO Client (real-time step streaming & approval alerts)

### Backend & Orchestration
* **API & Worker Runtime:** Node.js + TypeScript (Express/Fastify or Next.js API routes + dedicated Worker service)
* **Queue & Pub/Sub:** **BullMQ + Redis** (durable step execution, exponential backoff, dead-letter queue, real-time event pub/sub)
* **Real-Time Transport:** **Socket.IO** (or SSE) for live timeline updates and instant HITL approval cards

### Database & Auth
* **Primary DB:** **PostgreSQL** with **Prisma ORM**
  * Stores `workflow_runs`, `run_steps`, `approval_requests`, and `idempotency_keys`.
* **Auth & RBAC:** Clerk or NextAuth (Auth.js) with workspace/user isolation

### AI & Observability Layer
* **LLM Provider:** OpenAI / Anthropic / Gemini SDK with **native Tool Calling / Structured Outputs**
* **Validation:** **Zod** schemas for every tool input/output and state transition
* **Observability & Evals:** Custom trace/cost logger in Postgres (TTFT, step latency, token count, USD cost) + automated eval script (prompt/tool-selection accuracy suite)

### Infrastructure & DevOps
* **Containerization:** Docker + Docker Compose (App, Worker, Postgres, Redis)
* **Testing:** Vitest (unit/integration tests for state machine, idempotency, and tool validators)

---

## 4. Expected Outcomes

By the end of this build, you will have:
1. **A Deployed Production-Style SaaS App:** Live URL + GitHub repo with clean architecture, Docker setup, and seed data so recruiters can test a full HITL run in 30 seconds.
2. **Measurable Engineering Proofs:**
   * **Zero duplicate side effects** verified under worker crash/retry tests using DB-backed idempotency keys.
   * **100% schema-validated tool execution** with strict read vs. write permission boundaries.
   * **Per-run cost & latency observability** (tokens, step duration, failure/retry rates).
   * **Automated Eval Suite** testing tool-selection accuracy and guardrail rejection on adversarial/prompt-injection test cases.
3. **High-Impact Interview Narrative:**
   * Connects your systems background (`QueueFlow`) directly to **Production AI Engineering**—showing you understand durable execution, state machines, streaming UX, and AI safety.

---

## 5. Phased Implementation Roadmap

### Phase 1: Foundation, Database Schema & State Machine (Week 1)
* **Goal:** Set up monorepo/workspace, Docker Compose (Postgres + Redis), and the core workflow state machine.
* **Tasks:**
  * Initialize Next.js (TypeScript, Tailwind, shadcn/ui) + Node.js worker service.
  * Design PostgreSQL schema (`runs`, `steps`, `approvals`, `idempotency_keys`, `tool_logs`).
  * Implement state transitions (`QUEUED` → `RUNNING` → `WAITING_APPROVAL` → `APPROVED` / `REJECTED` → `COMPLETED` / `FAILED`).
  * Set up BullMQ queue + worker skeleton with graceful shutdown.
* **Deliverable:** A run can be created via API, queued in Redis, and tracked through mock steps in Postgres.

### Phase 2: AI Agent Loop & Typed Tool Registry (Week 2)
* **Goal:** Build the LLM planner/executor loop with Zod-validated tools and read/write permission tiers.
* **Tasks:**
  * Implement a modular **Tool Registry** where each tool defines: `name`, `description`, `zodSchema`, `riskLevel` (`READ` vs `WRITE`), and `execute()`.
  * Build initial real integrations: e.g., `fetchGitHubIssues` (`READ`), `searchDocs` (`READ`), `postGitHubComment` (`WRITE`), `sendSlackWebhook` (`WRITE`).
  * Implement the **Agent Step Loop**: call LLM with conversation history + tool definitions → validate tool call with Zod → if `READ`, execute and enqueue next step; if `WRITE`, create an `ApprovalRequest`, set run to `WAITING_APPROVAL`, and pause.
  * Add **idempotency keys** on all `WRITE` tool executions.
* **Deliverable:** End-to-end CLI/API test where an agent fetches real data, pauses on a write action, and resumes after manual DB/API approval.

### Phase 3: Real-Time Dashboard & HITL Approval UX (Week 3)
* **Goal:** Build the interactive frontend where users launch workflows, watch live steps, and approve/edit/reject actions.
* **Tasks:**
  * Wire **Socket.IO** (via Redis adapter) so worker step updates stream live to the browser.
  * Build **Workflow Launcher** (natural-language prompt + preset templates).
  * Build **Live Execution Timeline** showing each step's thought/reasoning, tool arguments, output, latency, and token cost.
  * Build **HITL Approval Card**: displays proposed action, editable JSON/text fields (e.g., edit the drafted comment before posting), **Approve**, **Reject with Feedback** (triggers agent re-plan), and **Cancel**.
* **Deliverable:** Full working UI where you can trigger a workflow and approve/edit a real action in real time.

### Phase 4: Guardrails, Observability & Evals (Week 4)
* **Goal:** Make the project stand out in AI Full-Stack interviews with safety, metrics, and automated testing.
* **Tasks:**
  * **Observability Dashboard:** Aggregate total runs, approval rate, average latency, token usage, and estimated cost per workflow.
  * **Safety & Guardrails:** Max step limit (prevent infinite loops), prompt-injection test cases, and strict allowlists for external domains/repos.
  * **Automated Eval Script:** Run 10–15 test scenarios (normal + adversarial) to verify the agent picks the right tools, respects `WRITE` gates, and handles rejections cleanly.
  * **Resilience Tests:** Integration test verifying that retrying a crashed `WRITE` job does **not** duplicate the external side effect.
* **Deliverable:** Eval report + chaos/idempotency test results documented in `README.md`.

### Phase 5: Auth, Polish & Deployment (Buffer / Final Days)
* **Goal:** Production-ready portfolio presentation.
* **Tasks:**
  * Add Auth (Clerk / NextAuth) + Demo Mode (seeded read-only/sandbox workspace for recruiters).
  * Deploy Frontend (Vercel) + Worker/API/Postgres/Redis (Railway / Render / Fly.io / GCP).
  * Record a 90-second demo GIF/video and write a crisp architecture diagram in `README.md`.
