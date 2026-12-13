# A2A Integration

Status: v1.0 (2026-12-11), mission MC-ARCH-001. **PLANNED**, and deliberately last. Nothing exists: no A2A package, no peer table, no trust model in code. This document exists so the earlier phases do not accidentally make it impossible.

## 1. What it is for

Agent-to-agent interoperability: another person's assistant hands a MindCraft agent a task ("summarise what Ahmed decided about the pricing page and send it back"), or a MindCraft agent asks a peer's assistant for something only that person's workspace knows.

The only honest version of this feature is narrow. Two workspaces that belong to two different people are two different trust domains, and a protocol that lets one write into the other without a person deciding is a data breach with a specification.

## 2. What a peer can and cannot do

| Tier | Allowed over A2A | Who decides |
| --- | --- | --- |
| Read a summary the person published | yes | the person, per peer |
| Answer a question using the person's corpus, returning an answer with citations | yes, if the peer's grant covers the topic | the person, per peer, with a scope |
| Return note text verbatim | only with a per-request approval | the person, each time |
| Write anything into the workspace | **no** | nobody, in this design |
| Spend money, send messages as the person, change settings | **no** | nobody |

Writes are out of scope not because they are technically hard but because a write from a peer is a write the person did not type. If it is ever added, it lands as a proposal in the same queue the person already reviews for memory and entities, never as a direct effect.

## 3. Agent card

Each MindCraft publishes a card, and the card is generated from settings, not hand-written:

```
{ "name": "Ahmed's MindCraft", "version": "1", "endpoint": "https://…/a2a",
  "capabilities": ["ask_workspace", "summarise_project"],
  "scopes": ["answer:read"],
  "limits": { "max_tasks_per_day": 20, "max_answer_chars": 4000 },
  "contact": "…", "policy_url": "…" }
```

A card says what the workspace will answer, never what it contains. No note titles, no counts, no entity names in a card.

## 4. Task envelope

```
{ "task_id": uuid, "from_peer": "<verified peer id>", "goal": string,
  "inputs": {...}, "deadline_at": iso8601, "requested_scope": ["answer:read"] }
```

`requested_scope` is a request. The effective scope is the intersection of the peer's stored grant and the workspace policy; a request for more is answered with the effective scope, not an error the peer can retry around. The reply is `{ status, answer, citations[], cost, refused_reason? }`, and citations point at note ids the peer cannot resolve, plus a title the person agreed to expose.

## 5. Trust

- A peer is added by the person, by verified phone number or a verified endpoint, in the same way the trust records for Instinct-to-Instinct connections work: a named record with scopes, limits and an expiry, visible in settings.
- Removing a peer is immediate. A task in flight from that peer is cancelled at its next step.
- A peer cannot grant another peer access, cannot widen its own scopes, and cannot ask MindCraft to contact a third party.
- Every inbound task is audited with the peer id, the goal digest and the outcome. Every outbound task is audited the same way.
- Rate limits per peer per day, and a global off switch.

## 6. What must exist first

1. The agent runtime, Guardian and the audit coverage from Phase 4. A2A is a remote caller into the same tool layer, so the tool layer must already be safe.
2. The fine-grained scopes (ADR-0033) plus the new `answer:read` scope.
3. A peer record and a settings surface that a person can read in one screen.
4. ADR-0035, which settles the trust model in writing before any code.

## 7. Why last

Every phase before this one improves the person's own workspace. This one moves data between two people, which is the highest-consequence change in the plan and the only one that can hurt someone who never used the feature. It stays last until the local product is trustworthy, and it stays narrow even then.
