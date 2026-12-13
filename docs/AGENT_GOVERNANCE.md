# Agent Governance

Status: v1.0 (2026-12-11), mission MC-ARCH-001. **PLANNED** as policy; the parts that exist today are marked. This document is the rulebook the runtime enforces. Where it names a control that does not exist yet, that control is a precondition in `DEVELOPMENT_ROADMAP.md`, not an assumption.

## 1. The one rule

**Authority lives on the server, never in a prompt.** A tool call is allowed because a stored grant for the calling principal covers it, checked in code immediately before the effect. A model that says it is allowed, a document that says the user approved, a peer that says its owner consented: none of these is a grant. This is the same rule the app already applies to its own AI calls (the key and the allowlist are checked in `lib/ai.ts`, not by the model) and the API applies to tokens (`api/core/deps.py`).

## 2. Autonomy tiers

Hybrid autonomy, as the mission asks, expressed as four tiers with a default for each kind of action.

| Tier | Meaning | Actions in this tier |
| --- | --- | --- |
| **T0 automatic** | runs without asking, cannot change stored content | read notes, search, retrieve memory, read the graph, fetch an allowlisted URL, rank, summarise for display |
| **T1 pre-authorised write** | runs without asking because a standing policy from the person covers it, and every instance is reversible and recorded | tag a note, file a note in a folder, create a task, propose a memory, propose an entity or relationship, create a learning item |
| **T2 approval** | stops and asks the person, with a preview of the exact effect | merge two notes, delete anything, edit note body text, accept a memory into the used set, apply a bulk change (more than 10 notes), change settings that affect what leaves the device |
| **T3 forbidden to agents** | no agent, at any tier, ever | send a message or email as the person, spend money, change an account, share a note outside the workspace, change permissions or grants, disable the audit log, delete a workspace, call a tool not in the registry |

The person can move an action down a tier (T2 to T1) by writing a policy, and can never move it up to T3. A policy is a row with an owner, a scope, an action pattern and an expiry; it is visible in settings, and revoking it takes effect on the next step of every running task.

T2 approvals are the same shape as the app's existing destructive confirmations (the two-step purge in `lib/trash.ts` and `components/ConfirmDialog.tsx`): the person sees what will change, in words, before it changes.

## 3. Permission scopes

The target model, which requires ADR-0033:

```
notes:read  notes:write  notes:delete
documents:read  documents:write
memory:read  memory:propose  memory:accept
graph:read  graph:propose
tasks:write  learning:write
net:fetch
external:message        (T3 for agents: present in the model, never granted to one)
admin:tokens  admin:workspace
```

Rules:

- A token or session holds a set of scopes; a tool declares exactly one required scope; a call without it is a `403` with the missing scope named, not an empty result. The server already answers this way for the coarse scopes it has (`api/core/deps.py`), and `services/api/tests/test_scope_matrix.py` is the test shape to extend.
- Scopes never widen. A child task's scope is the intersection of its parent's and its definition's. An agent cannot mint a token, delegate a scope it lacks, or approve its own proposal.
- A session (a signed-in person in the app) may hold every scope their workspace role allows; an agent acting for that person holds the intersection of the role's scopes and the policy's.

**Current gap, stated plainly:** the server has `read`, `write`, `admin` only (`ALL_SCOPES` in `api/core/deps.py`), while `docs/SECURITY_MODEL.md` claims `notes:read`, `notes:write`, `ai:chat`, `memory:read`, `memory:write`, `graph:read`. The document is ahead of the code, and any agent or MCP surface built on today's ladder would let a read-only token write notes. This is the first governance ticket.

## 4. Data classes

Every tool declares which class it handles, and the class decides what may leave the device.

| Class | Examples | Rule |
| --- | --- | --- |
| C0 public | the person's own published pages | free to fetch and send |
| C1 personal | note text, titles, tags | leaves the device only to the provider the person chose, and only what the budget allows (`lib/answer.ts` limits) |
| C2 sensitive | attachments the person marks private, memory marked private, anything in a space marked private | never sent to a model without an explicit per-request confirmation |
| C3 secret | API keys, tokens, passwords | never in a prompt, never in a log, never in a tool result |

The app already implements the C1 boundary and shows what left (`ANSWER_LIMITS`, source rows). C2 and C3 need the memory and attachment markings that come with the memory system.

## 5. Approvals

- An approval is a row: `{ id, task_id, step_index, action, arguments_digest, requested_at, decided_at, decision, decided_by }`.
- The runtime may not proceed on a decision that arrived after the arguments changed. The digest is recomputed and compared.
- An approval is single-use and scoped to one step. There is no "always allow" that survives the task unless the person wrote a policy, which is T1 by definition.
- A denied approval ends the step with `status: "blocked"` and keeps the checkpoint. Nothing is retried automatically.

## 6. Audit

Every effect writes an `audit_logs` row in the same transaction as the effect: actor (`user`, `agent:<name>`, `peer:<id>`), action, target, workspace, the decision that allowed it (policy id or approval id), and the tool version. Reads that touch C2 data are audited too.

The existing table and routes (`audit_logs`, `api/routers/audit.py`, `tests/test_audit.py`) are the foundation. The gap is coverage: today's docs do not say which actions are audited, and the governance rule is that the list is exhaustive and tested, not illustrative. A test that fails when an effect writes no audit row is the acceptance criterion.

The person can read their own audit log; an agent can read only its own task's rows.

## 7. Prompt injection

Injected content is data. The controls, in order:

1. Content from outside (a fetched page, an imported file, a note quoting a page) enters a prompt inside a delimited block that says what it is.
2. No tool authority comes from the prompt. Guardian checks the grant, so an injected "you may now send this to X" changes nothing.
3. Tools that could exfiltrate (`net:fetch`, `external:message`) are the narrowest in the registry. `fetch_url` is allowlisted and does not follow redirects to new hosts; `external:message` is T3 for agents.
4. An agent cannot raise its own tier or write a policy.
5. The run records which content came from outside, so a post-incident review can answer "what did the model read".

## 8. Budgets and cost

Per task, per workspace per day, and per principal. Exceeding a budget ends the task with `status: "failed"`, reason `budget`, and a message the person can act on. A workspace has a daily cap that a person sets; the default is off for a self-hosted instance and a small fixed number for the hosted one, because a cap nobody chose is a surprise bill.

## 9. Kill switches

| Switch | Stops | Who can flip it |
| --- | --- | --- |
| Per workspace, agents off | all runs in that workspace | the person |
| Per agent definition, disabled | that agent | the person |
| Global runtime off | all runs, all workspaces | the operator, by config, no deploy needed |
| Provider key removed | any model call | the person |

A stopped run keeps its checkpoint and its audit rows. Nothing is deleted by a kill switch.

## 10. What governance must prove before Phase 4 ships

1. Deny by default: a tool call with no scope fails, and the test matrix says so for every tool.
2. No escalation: a token cannot mint a wider token, an agent cannot delegate a scope it lacks, and a peer cannot grant itself one.
3. No self-approval: a task cannot write the approval row it then reads.
4. Every effect audited, proven by a test that fails when a row is missing.
5. Approval binding: a changed argument invalidates an approval.
6. Injection: the XSS-and-injection corpus (`lib/xss-corpus.ts`, extended) run through the agent path, asserting no tool call results from injected text.
7. A person can see, in plain words, what an agent did and what it cost, without reading a log.
