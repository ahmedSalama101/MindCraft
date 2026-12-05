# MCP Integration

Status: draft v0.1 (2026-12-04). **[PLANNED]**.

## Surface

Model Context Protocol server exposing resources, tools and prompts over stdio (local) and HTTP (remote, token auth).

Tools, each with a JSON schema and a scope:

| Tool | Scope | Effect |
| --- | --- | --- |
| search_knowledge | read | ranked notes with snippets |
| search_documents | read | search inside attachments and imported documents |
| retrieve_memory | read | memories with sources |
| get_entity_profile | read | entity with mentions and relationships |
| get_knowledge_graph | read | nodes and edges within a cap |
| find_related_knowledge | read | related notes by link, tag and vector |
| get_project_context | read | project summary with sources |
| create_note | write | create a note, returns id |
| update_note | write | update with revision check |
| create_task | write | create a task from text |

The scopes are the API's three, `read`, `write` and `admin` (`services/api/api/core/deps.py:26`). There is no per-domain scope such as `notes:read`: a tool that only reads needs `read`, a tool that writes needs `write`.

Resources: `mindcraft://note/{id}`, `mindcraft://entity/{id}`, `mindcraft://workspace/{id}/summary`.

## Rules

- Auth: bearer token with explicit scopes; a missing scope is a hard 403.
- Input validation on every tool with Pydantic schemas; no free-form SQL, no path input.
- Writes are audited with the calling client id and the arguments.
- A tool result never contains secrets, tokens or other workspaces' data.
- Prompt injection from note content cannot escalate scope: the tool layer checks permissions, not the model.
- Rate limits per client, and a kill switch in settings.

## What is not exposed

No arbitrary code execution, no filesystem access, no outbound network fetch except the allowlisted URL fetch tool in the research agent, and no deletion tools in the first release.
