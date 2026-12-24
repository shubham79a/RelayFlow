# RelayFlow

> **A fault-tolerant, human-in-the-loop (HITL) AI workflow engine** — automate multi-step operations across your apps while pausing for human approval before any risky or side-effecting action.

---

## What It Does (In Plain English)

* **Normal Chatbots** only *talk*—you still have to copy-paste and click all the buttons yourself.
* **Fully Autonomous AI** clicks buttons and sends messages on its own—risky when a single hallucination can post a wrong GitHub comment, send the wrong email, or modify production data.
* **RelayFlow** sits in the sweet spot: the AI does 90% of the prep work (reading, researching, summarizing, drafting) in durable background jobs, and **pauses at a `WAITING_APPROVAL` checkpoint** so a human can **Approve, Edit, or Reject** the final 10% before execution.

---

## Architecture

```text
+-------------------+       REST / Socket.IO       +------------------------+
|   Next.js Web UI  | <--------------------------> |  Express API + Socket  |
|  (apps/web:3000)  |                              |    (apps/api:4000)     |
+-------------------+                              +-----------+------------+
                                                               |
                                     +-------------------------+-------------------------+
                                     v                                                   v
                          +--------------------+                              +--------------------+
                          |  BullMQ + Redis    |                              | PostgreSQL (5433)  |
                          | Durable Step Queue |                              | Drizzle ORM State  |
                          +---------+----------+                              +--------------------+
                                    |                                                   ^
                                    v                                                   |
                          +--------------------+     Idempotency Keys & Step Logs       |
                          |  Workflow Worker   | ---------------------------------------+
                          | (READ vs WRITE)    |
                          +--------------------+
```

---

## Modular Monorepo Structure

```text
├── apps/
│   ├── web/                 # Next.js (App Router), Tailwind CSS, TanStack Query, Socket.IO client
│   └── api/                 # Express.js, Socket.IO, BullMQ Worker, Drizzle ORM
│       └── src/
│           ├── config/      # Zod-validated environment configuration
│           ├── db/          # PostgreSQL schema & Drizzle client
│           ├── modules/
│           │   ├── workflows/   # Workflow run lifecycle & state-machine transitions
│           │   └── approvals/   # HITL approval/rejection resolution
│           ├── queue/       # BullMQ queue, worker, and Redis connection
│           ├── realtime/    # Socket.IO room-based event broadcasting
│           └── server.ts    # Express app entry + graceful shutdown
├── packages/
│   └── shared/              # Shared TypeScript types, state machine, Zod schemas, Socket events
├── docs/
│   └── project-plan.md      # Full roadmap, use cases, and architecture plan
└── docker-compose.yml       # PostgreSQL 16 (port 5433) + Redis 7 (port 6379)
```

---

## Tech Stack

* **Frontend:** Next.js 15 (App Router), TypeScript, Tailwind CSS, TanStack Query, Socket.IO Client
* **Backend:** Node.js, Express.js, TypeScript, Zod, Socket.IO
* **Queue & State:** BullMQ, Redis 7, PostgreSQL 16, Drizzle ORM
* **Infrastructure:** Docker Compose, pnpm workspaces

---

## Quick Start

### Prerequisites
* Node.js `>= 20` & `pnpm`
* Docker Desktop (running)

### 1. Install Dependencies
```bash
pnpm install
```

### 2. Configure Environment
```bash
cp .env.example .env
```

### 3. Start PostgreSQL & Redis
> Postgres is mapped to host port **`5433`** to avoid conflicts with any local PostgreSQL instance on `5432`.

```bash
docker compose up -d
```

### 4. Push Database Schema
```bash
pnpm db:push
```

### 5. Start API + Worker and Web UI
Run in two separate terminals:
```bash
pnpm dev:api
```
```bash
pnpm dev:web
```

Open **`http://localhost:3000`** to launch a workflow, watch live step updates via Socket.IO, and approve/edit/reject the gated action.

---

## Scripts

| Command | Description |
| :--- | :--- |
| `pnpm dev:api` | Start Express API + Socket.IO + BullMQ worker in watch mode |
| `pnpm dev:web` | Start Next.js frontend dev server |
| `pnpm typecheck` | Run TypeScript typechecking across all workspaces |
| `pnpm build` | Build `@relayflow/shared`, `@relayflow/api`, and `@relayflow/web` |
| `pnpm db:push` | Push Drizzle schema to PostgreSQL |
| `pnpm db:studio` | Open Drizzle Studio to inspect database tables |

---

## Roadmap

See [docs/project-plan.md](docs/project-plan.md) for the full 5-phase plan:
* **Phase 1 (Done):** Monorepo, Docker Compose, Drizzle schema, state machine, BullMQ worker, Socket.IO live dashboard.
* **Phase 2 (Next):** Pluggable LLM provider + Zod-validated Tool Registry (`READ` vs `WRITE` permission tiers for GitHub/Slack/Email).
* **Phase 3:** Enhanced HITL diff/approval UX & rejection re-planning.
* **Phase 4:** Guardrails, token/cost observability, and automated eval suite.
* **Phase 5:** Auth, demo mode, and production deployment.
