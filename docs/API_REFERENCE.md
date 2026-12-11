# MindCraft API Contract v1

Status: draft v0.3 (2026-12-11). The auth, workspace and member, note, tag, search, attachment, backup, audit, collection and sync endpoints below are **[EXISTS]**: 51 routes are declared across twelve routers, 50 of them under `/api/v1` plus the root `/health` alias (`services/api/api/main.py`), backed by nine Alembic migrations, and covered by the API tests that run in CI. `services/api/tests/test_doc_truth.py` fails when this file and the mounted routes disagree in either direction. The AI, memory, graph and jobs surface is **[PLANNED]** and has no route; those rows are kept in the [Planned surface](#planned-surface) section at the end so this file still says what was designed, and so nothing reads as shipped when it is not.

Base path `/api/v1`. JSON in, JSON out, UTF-8. Timestamps are RFC 3339 UTC. Errors follow one shape.

```json
{ "error": { "code": "note_not_found", "message": "Note does not exist in this workspace", "details": {} } }
```

Status codes: 400 validation, 401 missing or bad token, 403 wrong workspace or role, 404 missing, 409 conflict or duplicate, 413 payload too large, 422 semantic validation, 429 rate limited, 500 server error.

## Conventions

- Auth: `Authorization: Bearer <jwt>` for the app, `Authorization: Bearer mc_<token>` for API tokens. Every request resolves to one user and one workspace; the workspace comes from the path and is checked against membership.
- Pagination: `?limit=50&cursor=<opaque>`. `GET /workspaces/{wid}/notes` answers `{ "items": [...], "next_cursor": ... }` (`services/api/api/schemas/notes.py:54-56`); the two audit endpoints answer `{ "entries": [...], "next_cursor": ... }` (`services/api/api/schemas/audit.py:15-24`). Default 50, maximum 200.
- Optimistic concurrency: `PATCH /notes/{id}` accepts `If-Match: <revision>` (`services/api/api/routers/notes.py:56`, `:241`). A stale revision returns 409 with the current note. A note deleted by someone else between your read and your write is the same 409, not a 404: your edit lost a race, and the details carry the note that is now there. `DELETE /notes/{id}?purge=true` requires the header too, because purging cannot be undone; a soft delete does not, because restoring it is one call.
- **[PLANNED]** Writes will accept `Idempotency-Key: <uuid>`, with the key stored alongside the response for 24 hours and replayed on a repeat. Nothing reads that header today: a repeated `POST` creates a second row.

## Auth

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/auth/register` | create user, first workspace; body `{email, password, workspace_name}` |
| POST | `/auth/login` | returns `{access_token, refresh_token, expires_in}` |
| POST | `/auth/refresh` | rotate refresh token |
| POST | `/auth/logout` | revoke refresh token |
| POST | `/auth/change-password` | body `{current_password, new_password}`; returns a fresh token pair and revokes the old refresh token |
| GET | `/auth/me` | current user and workspace memberships |
| POST | `/tokens` | create an API token, returns the plaintext once |
| GET | `/tokens` | list tokens without secrets |
| DELETE | `/tokens/{id}` | revoke |

## Workspaces

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/workspaces` | list workspaces for the caller |
| POST | `/workspaces` | create |
| GET | `/workspaces/{wid}` | read settings and counts |
| PATCH | `/workspaces/{wid}` | rename or update settings |
| DELETE | `/workspaces/{wid}` | soft delete, owner only |
| GET | `/workspaces/{wid}/export` | the PWA backup shape (`app`, `version: 2`, `notes`, `folders`, `files`), downloaded as a file |
| POST | `/workspaces/{wid}/import` | multipart `file` with a PWA backup (versions 1 to 4) |

### Members

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/workspaces/{wid}/members` | list members with `{user_id, email, display_name, role, created_at}` |
| POST | `/workspaces/{wid}/members` | add by `{email, role}`; role is `owner`, `editor` or `viewer`, default `editor` |
| PATCH | `/workspaces/{wid}/members/{user_id}` | change a role |
| DELETE | `/workspaces/{wid}/members/{user_id}` | remove a member |

Roles map onto the scope ladder the tokens use: `viewer` reads, `editor` writes, `owner` administers (`services/api/api/core/deps.py:39`).

Export is the app's own format, so a file exported here restores on the phone and a phone backup imports here. A note carries `{id, title, folder, content, created, updated}` in epoch milliseconds; a file carries `{id, name, type, size, data}` with base64 bytes; a note body refers to a file as `attach:<id>`, and those ids survive the round trip.

Import is idempotent by note id: the PWA id is stored as the note's `external_id`, so importing the same backup twice updates nothing the second time, and an edited note in a newer backup updates in place instead of duplicating. The response reports `notes_created`, `notes_updated`, `notes_unchanged`, `attachments_created`, `attachments_skipped` and `files_without_bytes`.

The app writes version 4 today: version 3 added `revisions` (the device's local version history) and version 4 added `settings` (its preferences). This server stores neither, so an import reads them only far enough to say what it did not keep: `revisions_not_imported` (how many version entries the file carried), `settings_not_imported` (whether it carried preferences) and `not_imported` (the list, in words, of what was left behind). Storing them server-side is a product decision, not a parsing one, and until it is made the import must not drop them silently. A backup larger than 300 MB is refused with 413; a file that is not a MindCraft backup, a note without an id or title, or base64 that does not decode is refused with 422.

## Notes

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/workspaces/{wid}/notes` | list with `folder`, `tag`, `q`, `updated_after`, `cursor`, `limit` |
| POST | `/workspaces/{wid}/notes` | create `{title, body, folder, properties}` |
| GET | `/notes/{id}` | read, includes tags, links, backlinks, attachment metadata |
| PATCH | `/notes/{id}` | update title, body, folder, properties, pinned; bumps revision; needs `If-Match` |
| DELETE | `/notes/{id}` | soft delete; `?purge=true` hard deletes |
| POST | `/notes/{id}/restore` | undelete |
| GET | `/notes/{id}/backlinks` | notes linking here |

## Tags, links, search

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/workspaces/{wid}/tags` | tags with counts |
| POST | `/workspaces/{wid}/tags` | create or rename |
| DELETE | `/tags/{id}` | delete, removes note_tags |
| GET | `/workspaces/{wid}/search` | `?q=`, `?mode=fts`, `?mode=hybrid`, `?limit=`, `?offset=`; ranked notes with plain-text snippets, plus `partial` |
| GET | `/workspaces/{wid}/search/saved` | saved searches for the caller |
| POST | `/workspaces/{wid}/search/saved` | save a query `{name, query}` |
| GET | `/workspaces/{wid}/search/saved/{id}/run` | run a saved query |
| DELETE | `/workspaces/{wid}/search/saved/{id}` | delete a saved query |

Query operators, parsed from `q`: `tag:errand` (repeatable) and `path:home` or `path:"home/admin"`, which also matches subfolders. Everything else is full text, run through `websearch_to_tsquery('simple', ...)` against `to_tsvector('simple', title || ' ' || body)`, the expression the GIN index covers.

Search response: `{query, mode, filters: {text, tags, paths}, items: [{note_id, title, snippet, score, folder, updated_at, tags}], took_ms, limit, offset}`. `snippet` is plain text with no markup; the client highlights the query terms itself.

`mode=hybrid` ranks full-text and vector hits together (reciprocal rank fusion, `k=60`). When no embedding provider is configured the vector leg is skipped, the answer comes from full text alone, and the response says so: `"partial": true`. `mode=fts` is unchanged and always `"partial": false`.

## Attachments

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/notes/{id}/attachments` | multipart upload (`file` field); validates type and size; returns metadata |
| GET | `/attachments/{id}` | stream bytes; `?inline=true` only for images and PDF |
| DELETE | `/attachments/{id}` | soft delete; `?purge=true` removes the row and the bytes when nothing else uses them |

Limits: 25 MB per file by default (`MAX_UPLOAD_MB`); the size check answers 413 with `payload_too_large`. Type is decided by the bytes, not the extension: PNG, JPEG, GIF, WebP, PDF, UTF-8 text/Markdown/CSV/JSON, DOCX and ZIP are accepted; anything else, including HTML and anything that lies about its extension, is 422 `unsupported_type`. HTML is refused outright so it can never be served back as a page.

Storage: bytes live under `STORAGE_DIR` at `sha256/ab/cd/<sha256>`, so identical content is written once and referenced by every attachment row that carries it. Deleting one reference keeps the bytes until the last one is purged.

Every download carries `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`. A file is never rendered in place unless it is an image or a PDF and the caller asked for `inline=true`.

## Collections

A collection is a grouping beside `notes.folder`, never a replacement for it. Deleting one removes the grouping and its child collections and never the notes inside it (`services/api/api/routers/collections.py:173-193`).

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/workspaces/{wid}/collections` | list with `{id, name, parent_id, note_count, created_at}` |
| POST | `/workspaces/{wid}/collections` | create `{name, parent_id}`; 409 if the name is taken in that parent |
| PATCH | `/collections/{id}` | rename, move under another collection, or `move_to_root` |
| DELETE | `/collections/{id}` | delete the grouping and its children; notes are untouched |
| GET | `/collections/{id}/notes` | the notes in one collection |
| POST | `/collections/{id}/notes` | add a note by `{note_id}`; 409 if it is already there, 404 if it is deleted or in another workspace |
| DELETE | `/collections/{id}/notes/{note_id}` | remove a note from the collection, leaving the note alone |

## Sync

One call carries the deltas a device wants applied and returns the changes it has not seen (ADR-0030). The caller needs the `editor` role, because the call can write; a workspace the caller is not a member of is `403`, not an empty result.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/workspaces/{wid}/sync` | apply note deltas, then return the changes above `since` |

Request: `{client_id, since, limit, deltas: [{client_note_id, op, base_revision, title?, body?, folder?, properties?, pinned?, tags?, client_updated_at?}]}`. `op` is `upsert`, `delete` or `restore`; `base_revision` is the revision the delta was based on, and `0` means "the server has never seen this note".

Each delta answers `applied` (with the new `revision`), `conflict` (with the server's `current` note, which the client keeps beside its own copy rather than overwriting), or `rejected` (with the `field` and a reason; retrying it unchanged will keep failing). A delta whose answer was lost is answered again rather than applied twice: `(client_id, note_id, base_revision)` is the replay key.

The response carries `changes` above `since`, oldest first, each with `client_note_id`, `note_id`, `op`, `revision`, `deleted`, and the note's fields; `cursor` is the highest change id in the page, and `has_more` says whether to ask again.

A stale `base_revision` answers `conflict`, not `412 Precondition Failed`, and the single-note routes answer `409` for the same case. That deviation from RFC 9110 is deliberate and recorded in ADR-0030.

## Audit

One row per mutation that matters, written in the same transaction as the change. What is recorded and why is in [services/api/docs/AUDIT.md](../services/api/docs/AUDIT.md); nothing there stores note bodies, file bytes, passwords or token values.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/workspaces/{wid}/audit` | the workspace's audit rows, owner only; filters `action`, `actor_id`, `target_type`, `target_id`, `since`, `until`, `limit`, `cursor` |
| GET | `/audit/me` | the caller's own rows across workspaces, same filters |

Both answer `{entries: [{id, action, workspace_id, actor_id, actor_email, target_type, target_id, detail, created_at}], next_cursor}`.

## Health

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/health` | always 200: `{status, database, migration}` |
| GET | `/api/v1/ready` | 200 when the database answers and migrations are applied, else 503 |
| GET | `/health` | alias of `/api/v1/health` for simple probes |
| GET | `/openapi.json` | generated schema, served by FastAPI |

## Rate limits

Implemented today, on the endpoints an attacker can hammer:

| Endpoint | Window | Limit |
| --- | --- | --- |
| `POST /auth/register` | per client address, 1 hour | 10 |
| `POST /auth/login` | per client address, 1 minute | 10 |
| `POST /auth/login` | per account (email), 1 minute | 5 |
| `POST /auth/refresh` | per client address, 1 minute | 30 |
| any authenticated route | per principal (one API token, or one user's session), 1 minute | 120 |
| `POST /notes/{id}/attachments` | per principal, 1 hour | 20 |

A refused call answers `429` with `error.code = "rate_limited"`, `error.details.scope` (`register:ip`, `login:ip`, `login:account`, `refresh:ip`) and a `Retry-After` header in seconds. The limits are configuration (`RATE_LIMIT_*` in the API settings) and can be turned off with `RATE_LIMIT_ENABLED=false`.

Authenticated traffic is counted per principal: an API token has its own budget, and a session JWT counts against its user, so one token hammering the API cannot spend another's. The scope that tripped is `api:request` for the general quota and `api:upload` for uploads.

The limiter runs in the API process: it resets on restart and each instance counts on its own. A shared store is required before running more than one instance.

## Planned surface

Everything in this section is **[PLANNED]**: designed here, no route mounted. Kept so the contract still records the shape that was agreed, and so a reader can see at a glance what is not there yet.

### Notes: history

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/notes/{id}/history` | revisions, later phase |

The app keeps its own per-note history in the browser (`lib/revisions.ts`); the server does not store one yet.

### AI

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/ai/providers` | configured providers and capabilities, never secrets |
| POST | `/ai/chat` | `{conversation_id?, messages, note_ids?, mode}` returns answer plus citations |
| POST | `/ai/embed` | enqueue embedding for notes or chunks, returns job |
| POST | `/ai/extract` | enqueue entity and relationship extraction for a note |
| GET | `/ai/runs/{id}` | provenance record for one run |
| POST | `/ai/runs/{id}/feedback` | accept or reject an output |

Chat response: `{ message, citations: [{note_id, title, chunk_id, quote}], provenance: {provider, model, run_id} }`. Every response that includes AI output will carry `provenance` with provider, model and source ids.

An AI quota (10 requests per minute) is not implemented either, because the API serves no AI routes: the PWA calls its AI provider directly with the user's own key.

### Memory

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/workspaces/{wid}/memories` | filter by kind, subject, valid_at, reviewed |
| POST | `/workspaces/{wid}/memories` | create, `created_by=user` or `ai` with `reviewed=false` |
| PATCH | `/memories/{id}` | edit statement, confidence, importance, valid_to |
| POST | `/memories/{id}/review` | mark reviewed or rejected |
| GET | `/memories/{id}/versions` | version history |
| DELETE | `/memories/{id}` | soft delete |

### Graph

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/workspaces/{wid}/entities` | list with type filter |
| GET | `/entities/{id}` | profile, mentions, relationships with evidence |
| POST | `/entities/{id}/merge` | merge a duplicate into this entity |
| GET | `/workspaces/{wid}/graph` | nodes and edges for visualisation, `?depth=1` |
| GET | `/workspaces/{wid}/relationships` | filter by type and confidence |

### Jobs

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/jobs/{id}` | status, progress, error |

## Compatibility

`v1` is additive: new optional fields and new endpoints are allowed; removing a field or changing a type requires `v2`. The PWA pins `v1` and treats unknown fields as absent.
