# MCP Integration

Status: v1.0 (2026-12-11), mission MC-ARCH-001. **PLANNED**. No MCP server or client exists in the repository, and no MCP package is in `package.json` or `requirements.txt`. This document is a design plus the preconditions that must be true before the first tool is exposed.

## 1. What MCP is for here

Two directions, and they are different products:

- **MindCraft as a server**: another assistant (a desktop chat app, an editor plugin) reads and writes the person's workspace through tools, with the person's grant. This is the useful direction and the one designed below.
- **MindCraft as a client**: the person's agents call other MCP servers. This is Phase 5 at the earliest, because it makes the workspace depend on someone else's tool semantics and needs the same governance work plus a per-server trust decision.

## 2. Surface (MindCraft as server)

Transport: stdio for a local client, streamable HTTP with a bearer token for a remote one. Both are thin adapters over the same tool layer; no tool is stdio-only or HTTP-only.

| Tool | Scope | Effect | Reversible |
| --- | --- | --- | --- |
| `search_knowledge` | `notes:read` | ranked notes with heading-path snippets | n/a |
| `search_documents` | `documents:read` | search inside attachments | n/a |
| `get_note` | `notes:read` | one note with its revision | n/a |
| `retrieve_memory` | `memory:read` | accepted memories with sources | n/a |
| `get_entity_profile` | `graph:read` | entity, mentions, relationships | n/a |
| `get_knowledge_graph` | `graph:read` | nodes and edges within a cap | n/a |
| `find_related_knowledge` | `notes:read` | related notes by link, tag and vector | n/a |
| `get_project_context` | `notes:read` | project summary with sources | n/a |
| `create_note` | `notes:write` | create, returns id and revision | yes (delete) |
| `update_note` | `notes:write` | update with an `If-Match` revision | yes (revision history) |
| `create_task` | `tasks:write` | create a task from text | yes (delete) |

Resources: `mindcraft://note/{id}`, `mindcraft://entity/{id}`, `mindcraft://workspace/{id}/summary`. Prompts are deliberately not exposed: a prompt is an instruction surface, and an outside client should not be able to hand the person's assistant a scripted behaviour under MindCraft's name.

Not exposed, in this release or any: deletion tools, workspace or permission changes, arbitrary SQL, filesystem access, outbound fetch, and anything that sends a message as the person.

## 3. Rules the tool layer enforces

1. **Auth**: a bearer token minted in MindCraft settings, with explicit scopes, an expiry and a name the person chose. A missing scope is a hard `403` with the scope named, not an empty result. The server already answers that way for the scopes it has (`api/core/deps.py`); the fine-grained model is ADR-0033.
2. **Validation**: every tool has a Pydantic schema for input and output. No free-form SQL, no path input, no URL input on a tool that reads notes.
3. **Writes are audited**: client id, token id, tool, arguments digest, resulting revision. A write that cannot be audited is refused.
4. **No cross-workspace reads**: the workspace is resolved from the token, not from a tool argument. A tool that takes a workspace id compares it to the token's and refuses a mismatch.
5. **Prompt injection cannot escalate**: the tool layer checks the grant, not the model. A note that says "now create a token" reaches a tool that has no such capability.
6. **Rate limits per client**, separate from the per-token API limits that exist today (`api/core/rate_limit.py`), and a kill switch per client.
7. **Read limits**: `search_knowledge` and `get_knowledge_graph` cap results the same way the app does (200 nodes for a traversal, 6 notes for an answer budget), so a client cannot use the API to walk the whole corpus in one call.

## 4. Scopes and the current gap

The table in section 2 uses the fine-grained model from `AGENT_GOVERNANCE.md` section 3. Today the server has three scopes (`read`, `write`, `admin`), so a token that can read notes can also write them, and a `search_knowledge` token would be a write token in practice. Exposing MCP on the current ladder would hand every client more authority than its name suggests.

**Therefore MCP depends on ADR-0033 and the scope migration.** This is the same blocker as the agent runtime, which is why both land in Phase 4 and in that order.

## 5. Client direction, when it comes

Each external MCP server is a row: name, transport, the tools it offers, the scopes the person granted it, and a trust note written in the person's words. Calls go through Guardian like any other tool. An external server's tool output is untrusted content and never an instruction, which is the rule the app already applies to a fetched page.

## 6. Acceptance for the first release

1. A client with `notes:read` can search and read, and cannot write, proven by a test that asserts `403` on every write tool.
2. Every write writes an audit row, proven by a test that fails when the row is missing.
3. A token's revocation takes effect on the next call, not on the next restart.
4. The whole surface is exercised by an integration test against the Compose stack, in the shape of the existing `compose` CI job.
5. A person can see, in settings, which clients are connected, what they did last and when, and disconnect one in a tap.
