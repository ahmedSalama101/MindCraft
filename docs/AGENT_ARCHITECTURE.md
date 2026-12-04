# Agent Architecture

Status: draft v0.1 (2026-12-04). **[PLANNED]**. No agents are implemented. The PWA has a single assistant chat, not agents.

## Principles

- Deterministic code before agents. An agent is used where a task needs judgement over retrieval and tools, not where a function call does the job.
- Every agent declares identity, responsibilities, input and output schemas, tool registry, permission scope, context boundaries, execution limits and logging.
- Agents never hold credentials the user has not granted, and never act outside their scope, even when a model output asks them to.

## Initial roles

| Agent | Job | Tools | Scope |
| --- | --- | --- | --- |
| Research | gather and compare sources for a question | search_knowledge, search_documents, fetch_url | read |
| Curator | propose tags, links and merges | search_knowledge, find_related_knowledge, update_note | write with approval |
| Memory | propose and consolidate memories | retrieve_memory, create_memory (approval) | write with approval |
| Retrieval | answer questions with citations | search_knowledge, retrieve_memory, get_entity_profile | read |
| Project assistant | summarise project state, extract tasks | get_project_context, create_task | write with approval |
| Learning | build review items from notes | search_knowledge, create_learning_item | write with approval |
| Automation | run rules on events | rule-defined, explicit | per rule |

## Orchestration

Sequential and parallel runs with explicit handoffs; conditional routing on structured output; human approval gates for any write; failure recovery with retries and a recorded run; execution tracing stored per run (inputs, tool calls, outputs, durations).

## Permissions

A scope string per tool call, checked in code against the agent's grant and the user's setting. A tool call outside scope returns an error to the agent, not a prompt to the model. Every call is audited.

## A2A readiness

Agent identities with capability descriptions, task handoff envelopes and status reporting are designed in, but A2A is not a dependency of the MVP. See MCP_INTEGRATION.md for the tool surface.
