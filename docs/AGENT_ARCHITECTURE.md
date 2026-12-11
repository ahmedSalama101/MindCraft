# Agent Architecture

Status: v1.0 (2026-12-11), mission MC-ARCH-001. **PLANNED** as a whole. Nothing in this document runs today: there is no agent runtime, no `agent_runs` table, and no tool registry in the codebase. What does exist and constrains this design: the command layer (`lib/commands/`), the local ranking and answer pipeline (`lib/retrieval.ts`, `lib/answer.ts`), the server's membership and scope checks (`services/api/api/core/deps.py`), and the audit log (`audit_logs`, `api/routers/audit.py`).
Supersedes the v0.1 stub of the same name, which described seven agents without contracts. Governance, approvals and budgets live in `AGENT_GOVERNANCE.md` and are referenced, not repeated, here.

## 1. Position

Deterministic code first. An agent is used where a task needs judgement over retrieval and tools, never where a function call does the job. Every capability below has a plain function underneath it that the agent calls; the agent contributes planning and language, not authority.

The runtime is a **durable step machine**: plan, step, checkpoint, repeat. The mission proposes LangGraph as the execution runtime. This document is written so that LangGraph can be the step machine, and also so that a hand-rolled machine with the same `agent_steps` and `agent_checkpoints` tables can replace it without changing a single agent contract. The choice is ADR-0032, and it should be made after the tables exist, not before.

## 2. Agents

Ten roles: one orchestrator and nine specialists. Each has an identity, a fixed tool set, a context boundary and a budget. No agent can call another agent directly; they return to Orion, which decides the next step. That keeps one place where a run can be inspected, stopped and costed.

| Agent | Job | Tools | Writes | Default autonomy |
| --- | --- | --- | --- | --- |
| **Orion** | Orchestrator. Plans a goal into steps, routes to specialists, holds the budget, decides when a human is needed | none of its own; it dispatches | no | plans and dispatches only |
| **Athena** | Research. Gathers and compares sources for a question | `search_knowledge`, `search_documents`, `fetch_url` | no | read autonomously |
| **Mnemosyne** | Memory. Proposes memories, consolidates, supersedes | `retrieve_memory`, `propose_memory`, `consolidate_memory` | proposes only; a person accepts | propose autonomously, accept never |
| **Graph Agent** | Relationships. Extracts entities and typed relationships with evidence | `get_knowledge_graph`, `propose_entity`, `propose_relationship`, `propose_merge` | proposes only | propose autonomously |
| **Librarian** | Organisation. Tags, folders, duplicates, note titles, merges | `search_knowledge`, `update_note_metadata`, `merge_notes` | reversible metadata | propose autonomously, apply under policy |
| **Recall Agent** | Bookmarks and resurfacing. What was saved, what is worth returning to | `search_bookmarks`, `get_page_text`, `propose_resurface` | no | read autonomously |
| **Project Agent** | Project state. What a project contains, what is blocked, what is next | `get_project_context`, `search_knowledge`, `create_task` | tasks | propose autonomously, create under policy |
| **Analyst** | Analysis over the corpus. Comparisons, timelines, counts with sources | `search_knowledge`, `retrieve_memory`, `get_knowledge_graph` | no | read autonomously |
| **Learning Agent** | Review items and practice from the person's own notes | `search_knowledge`, `create_learning_item` | learning items | propose autonomously |
| **Guardian** | Policy. Checks every proposed effect against the grant before it happens | `read_policy`, `inspect_proposal` | no | always on, cannot be disabled by another agent |

Guardian is not a reviewer that can be skipped. It is a pure function over `(principal, tool, arguments, grant)` called by the runtime immediately before any effect, and it answers allow, deny with a reason, or needs-approval. Its rules are data in `AGENT_GOVERNANCE.md` section 3.

## 3. Contracts

### 3.1 Agent definition (stored, versioned)

```
{ "id": "athena", "version": 3, "model_class": "reasoning" | "fast",
  "tools": ["search_knowledge", "search_documents", "fetch_url"],
  "input_schema": {...}, "output_schema": {...},
  "context": { "max_tokens": 24000, "sources": ["notes", "memory"] },
  "budget": { "steps": 12, "tool_calls": 40, "tokens": 120000, "wall_clock_s": 300 },
  "retry": { "max_attempts": 2, "backoff_s": [2, 8], "retry_on": ["timeout", "provider_5xx"] },
  "approval": "none" | "policy" | "user" }
```

A definition is a row, not a code constant, so a change to an agent's tools is a reviewed migration with a version bump rather than a deploy nobody can audit. The runtime refuses to start a run whose definition version is not the one it loaded.

### 3.2 Task envelope (the unit of work)

```
{ "task_id": uuid, "parent_task_id": uuid | null, "agent": "athena", "definition_version": 3,
  "goal": string, "inputs": {...}, "workspace_id": uuid, "principal": "user" | "peer:<id>",
  "scope": ["notes:read", "documents:read"], "budget": {...}, "approval": "none" | "policy" | "user",
  "deadline_at": iso8601, "checkpoint_id": uuid | null }
```

### 3.3 Step and result

A step is `{ step_index, kind: "plan" | "tool" | "answer" | "ask_human", tool?, arguments?, result_digest, started_at, ended_at, cost }`. The result of a task is `{ status: "done" | "blocked" | "needs_approval" | "failed" | "cancelled", output, citations[], steps_used, cost, checkpoint_id }`. Every claim in `output` that came from the corpus carries a citation of the shape in `MASTER_ARCHITECTURE.md` section 3.4; an output with a claim and no citation is a defect, not a style issue.

### 3.4 Checkpoint

`{ checkpoint_id, task_id, step_index, state_blob, created_at }` written after every step that had an effect, before the next step starts. A run that dies resumes from the last checkpoint and re-executes only steps after it. Idempotency keys on tool calls (`task_id + step_index`) make a resumed step safe to repeat.

## 4. Tool registry

Tools are the only way an agent touches data. Each entry declares its name, its JSON schema, the scope it needs, whether it is read or write, whether it is reversible, and its cost class.

| Tool | Scope | Effect | Reversible |
| --- | --- | --- | --- |
| `search_knowledge` | `notes:read` | read | n/a |
| `search_documents` | `documents:read` | read | n/a |
| `get_note` | `notes:read` | read | n/a |
| `retrieve_memory` | `memory:read` | read | n/a |
| `get_entity_profile` | `graph:read` | read | n/a |
| `get_knowledge_graph` | `graph:read` | read | n/a |
| `get_project_context` | `notes:read` | read | n/a |
| `fetch_url` | `net:fetch` | read, outbound, allowlisted hosts only | n/a |
| `propose_memory` | `memory:propose` | write to a proposal queue | yes (reject) |
| `propose_entity` / `propose_relationship` | `graph:propose` | proposal queue | yes (reject) |
| `update_note_metadata` | `notes:write` | write title, tags, folder | yes (revision) |
| `merge_notes` | `notes:write` | destructive-ish | yes (trash, restore) |
| `create_task` | `tasks:write` | write | yes (delete) |
| `create_learning_item` | `learning:write` | write | yes (delete) |
| `send_message` | `external:message` | external effect | **no** |
| `delete_note` | `notes:delete` | destructive | only within the trash window |

There is no tool for arbitrary SQL, no filesystem tool, no shell, and no unlisted host fetch. The registry is a table with a migration, and a tool that is not in it cannot be called even if a model emits its name.

The scope names above are the target model from ADR-0033. Today the server has only `read`, `write`, `admin` (`services/api/api/core/deps.py`), which is why this table is a plan and not a description.

## 5. Interaction

### 5.1 A single-agent task

```mermaid
sequenceDiagram
  participant P as Person
  participant O as Orion
  participant G as Guardian
  participant A as Athena
  participant T as Tool layer
  P->>O: goal
  O->>O: plan steps, load definition version
  O->>A: task envelope with scope and budget
  A->>T: search_knowledge(query)
  T->>G: (principal, tool, args)
  G-->>T: allow
  T-->>A: passages with heading paths
  A->>A: checkpoint
  A-->>O: result with citations
  O-->>P: answer, sources, cost
```

### 5.2 A task that needs a person

```mermaid
sequenceDiagram
  participant O as Orion
  participant L as Librarian
  participant G as Guardian
  participant P as Person
  O->>L: merge these two notes
  L->>G: (merge_notes, args)
  G-->>L: needs-approval (destructive, above policy)
  L->>O: blocked, proposal attached
  O->>P: preview of the merge, approve or reject
  P-->>O: approve
  O->>L: resume from checkpoint with approval id
  L->>L: apply, write audit row, checkpoint
```

### 5.3 A peer's task arriving over A2A

Orion is the entry point, and the peer's principal replaces the local person's. Its scope is what the peer's grant allows, never what the envelope claims. See `A2A_INTEGRATION.md`.

## 6. Context boundaries

An agent sees only what its envelope and definition allow: the goal, its inputs, the results of its own tool calls, and memory records inside its scope. It never sees another workspace, another agent's scratch state, or a full notebook. Injection is bounded by the same budget discipline the app already uses in `lib/answer.ts` (`ANSWER_LIMITS`: 6 notes, 6,000 characters). Those numbers are the app's approved limits and are the starting point for an agent's context budget, not a suggestion to be raised quietly.

## 7. Execution budgets, timeouts, retries

| Control | Default | Enforced by |
| --- | --- | --- |
| Steps per task | 12 | runtime, before each step |
| Tool calls per task | 40 | runtime, before each call |
| Tokens per task | 120,000 | runtime, metered per provider response |
| Wall clock | 300 s | runtime, `deadline_at` in the envelope |
| Provider call timeout | 60 s | provider client |
| Retries | 2, backoff 2 s then 8 s | runtime, on timeout and provider 5xx only |
| No retry | any 4xx from a provider, any policy denial, any approval denial | runtime |

A budget exhaustion is a normal terminal state (`failed` with reason `budget`), not an exception. A retry never repeats an effect: the idempotency key makes the second attempt a read of the first one's result.

## 8. Cancellation and recovery

- Cancellation is a flag on the task row. The runtime checks it before each step and between tool call and effect, so a cancel lands within one step.
- A cancelled task keeps its checkpoint. Resuming is a new task with `parent_task_id` pointing at the cancelled one.
- A crash mid-step is recovered by replaying from the last checkpoint; steps after it are re-executed, and the idempotency key prevents a double effect.
- A provider outage degrades to the local pipeline where one exists: Athena without a model still returns ranked passages, and the answer says it was not summarised.

## 9. What must be true before the first agent runs

1. `agent_definitions`, `agent_runs`, `agent_steps`, `agent_checkpoints`, `approvals` migrated, with a downgrade that leaves no tables.
2. The fine-grained scope model (ADR-0033) in place, with a deny-by-default test matrix in the shape of the existing `services/api/tests/test_scope_matrix.py`.
3. Guardian implemented as a pure function with its own test file, including the cases where a model output tries to widen its own scope.
4. An audit row written for every effect, and a test that fails when one is missing.
5. A kill switch that stops new runs without a deploy, and a per-workspace daily cost cap.

Until all five hold, agents stay a design. That is the honest reading of "no agent tool without server-side authorization" in the mission's engineering rules.
