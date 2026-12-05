# MindCraft API Contract v1

Status: draft v0.2 (2026-12-05). Implemented in `services/api` and covered by its test suite; **[EXISTS]** marks the rows that are served today, and an unmarked row is not built yet. The PWA does not call any of it.

Base path `/api/v1`. JSON in, JSON out, UTF-8. Timestamps are RFC 3339 UTC. Errors follow one shape.

```json
{ "error": { "code": "note_not_found", "message": "Note does not exist in this workspace", "details": {} } }
```

Status codes: 400 validation, 401 missing or bad token, 403 wrong workspace or role, 404 missing, 409 conflict or duplicate, 413 payload too large, 422 semantic validation, 429 rate limited, 500 server error.

## Conventions

- Auth: `Authorization: Bearer <jwt>` for the app, `Authorization: Bearer mc_<token>` for API tokens. Every request resolves to one user and one workspace; the workspace comes from the path and is checked against membership.
- There is no `Idempotency-Key` support: nothing in `services/api/api` reads the header, so a retried write is applied a second time. A client that retries has to reconcile by reading the resource back.
- Pagination: `?limit=50&cursor=<opaque>`, response `{ "items": [...], "next_cursor": "..." }`.
- Optimistic concurrency: `PATCH /notes/{id}` accepts `If-Match: <revision>`. A stale revision returns 409 with the current note. A note deleted by someone else between your read and your write is the same 409, not a 404: your edit lost a race, and the details carry the note that is now there. `DELETE /notes/{id}?purge=true` requires the header too, because purging cannot be undone; a soft delete does not, because restoring it is one call.
- Every response that includes AI output carries `provenance` with provider, model and source ids. **[PLANNED]**: there is no AI endpoint yet.

## Auth

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/auth/register` | create user, first workspace; body `{email, password, workspace_name}` |
| POST | `/auth/login` | returns `{access_token, refresh_token, expires_in}` |
| POST | `/auth/refresh` | rotate refresh token |
| POST | `/auth/logout` | revoke refresh token |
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
| POST | `/workspaces/{wid}/import` | multipart `file` with a PWA backup (version 1 or 2) |

Export is the app's own format, so a file exported here restores on the phone and a phone backup imports here. A note carries `{id, title, folder, content, created, updated}` in epoch milliseconds; a file carries `{id, name, type, size, data}` with base64 bytes; a note body refers to a file as `attach:<id>`, and those ids survive the round trip.

Import is idempotent by note id: the PWA id is stored as the note's `external_id`, so importing the same backup twice updates nothing the second time, and an edited note in a newer backup updates in place instead of duplicating. The response reports `notes_created`, `notes_updated`, `notes_unchanged`, `attachments_created`, `attachments_skipped` and `files_without_bytes`. A backup larger than 300 MB is refused with 413; a file that is not a MindCraft backup, a note without an id or title, or base64 that does not decode is refused with 422.

## Notes

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/workspaces/{wid}/notes` | list with `folder`, `tag`, `q`, `updated_after`, cursor |
| POST | `/workspaces/{wid}/notes` | create `{title, body, folder, properties}` |
| GET | `/notes/{id}` | read, includes tags, links, backlinks, attachment metadata |
| PATCH | `/notes/{id}` | update title, body, folder, properties, pinned; bumps revision |
| DELETE | `/notes/{id}` | soft delete; `?purge=true` hard deletes |
| POST | `/notes/{id}/restore` | undelete |
| GET | `/notes/{id}/history` | revisions, later phase |
| GET | `/notes/{id}/backlinks` | notes linking here |

## Tags, links, search

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/workspaces/{wid}/tags` | tags with counts |
| POST | `/workspaces/{wid}/tags` | create or rename |
| DELETE | `/tags/{id}` | delete, removes note_tags |
| GET | `/workspaces/{wid}/search` | `?q=`, `?mode=fts`, `?limit=`, `?offset=`; ranked notes with plain-text snippets |
| GET | `/workspaces/{wid}/search/saved` | saved searches for the caller |
| POST | `/workspaces/{wid}/search/saved` | save a query `{name, query}` |
| GET | `/workspaces/{wid}/search/saved/{id}/run` | run a saved query |
| DELETE | `/workspaces/{wid}/search/saved/{id}` | delete a saved query |

Query operators, parsed from `q`: `tag:errand` (repeatable) and `path:home` or `path:"home/admin"`, which also matches subfolders. Everything else is full text, run through `websearch_to_tsquery('simple', ...)` against `to_tsvector('simple', title || ' ' || body)`, the expression the GIN index covers.

Search response: `{query, mode, filters: {text, tags, paths}, items: [{note_id, title, snippet, score, folder, updated_at, tags}], took_ms, limit, offset}`. `snippet` is plain text with no markup; the client highlights the query terms itself.

`mode=hybrid` is refused with 422 and a message naming Phase 2, because hybrid ranking needs embeddings that do not exist yet. It is not silently downgraded to `fts`.

## Collections

A collection is a named grouping beside `notes.folder`, never in place of it: a note can sit in one folder and in any number of collections.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/workspaces/{wid}/collections` | every collection in the workspace, with `note_count` |
| POST | `/workspaces/{wid}/collections` | create `{name, parent_id}`; 201 with the collection |
| PATCH | `/collections/{id}` | rename, re-parent, or `move_to_root`; returns the collection |
| DELETE | `/collections/{id}` | 204; deletes the grouping and its child collections, never the notes |
| POST | `/collections/{id}/notes` | add `{note_id}`; 201 with the collection |
| DELETE | `/collections/{id}/notes/{note_id}` | 204; removes the membership only |
| GET | `/collections/{id}/notes` | the note ids in the collection |

Response body: `{id, name, parent_id, note_count, created_at}`.

Creating and changing need the `editor` role; reading needs membership. Errors: `not_found` (404) for a collection or note that is not there, `forbidden` (403) for a non-member or a token without the scope, `conflict` (409) for a name already used under the same parent and for adding a note that is already in the collection, and `invalid_input` (422) for an empty name, a parent in another workspace, a collection made its own parent, a move under one of its own children, and nesting deeper than 20 levels.

There is no `If-Match` on collections: within a workspace the last write wins, and the unique name under a parent is the only concurrency guard. `notes` is the one resource with a revision check.

## Audit

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/workspaces/{wid}/audit` | the workspace history; owner only |
| GET | `/audit/me` | the caller's own account events |

Both answer `{entries: [{id, action, workspace_id, actor_id, actor_email, target_type, target_id, detail, created_at}], next_cursor}`.

The workspace route filters on `action`, `actor_id`, `target_type`, `target_id`, `since`, `until`, `limit` (default 50, maximum 200) and `cursor`. The personal route filters on `action`, `since`, `until`, `limit` and `cursor`.

The workspace route answers `forbidden` (403) for a member who is not the owner and for a token without the `admin` scope; the personal route needs only authentication. A cursor that does not decode is `invalid_input` (422). `detail` carries identifiers and field names, never note bodies, file bytes, passwords or token values.

Rows are written by the API inside the same transaction as the change they describe. No endpoint creates, edits or deletes one.

## Attachments

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/notes/{id}/attachments` | multipart upload (`file` field); validates type and size; returns metadata |
| GET | `/attachments/{id}` | stream bytes; `?inline=true` only for images and PDF |
| DELETE | `/attachments/{id}` | soft delete; `?purge=true` removes the row and the bytes when nothing else uses them |

Limits: 25 MB per file by default (`MAX_UPLOAD_MB`); the size check answers 413 with `payload_too_large`. Type is decided by the bytes, not the extension: PNG, JPEG, GIF, WebP, PDF, UTF-8 text/Markdown/CSV/JSON, DOCX and ZIP are accepted; anything else, including HTML and anything that lies about its extension, is 422 `unsupported_type`. HTML is refused outright so it can never be served back as a page.

Storage: bytes live under `STORAGE_DIR` at `sha256/ab/cd/<sha256>`, so identical content is written once and referenced by every attachment row that carries it. Deleting one reference keeps the bytes until the last one is purged.

Every download carries `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`. A file is never rendered in place unless it is an image or a PDF and the caller asked for `inline=true`.

## AI

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/ai/providers` | configured providers and capabilities, never secrets |
| POST | `/ai/chat` | `{conversation_id?, messages, note_ids?, mode}` returns answer plus citations |
| POST | `/ai/embed` | enqueue embedding for notes or chunks, returns job |
| POST | `/ai/extract` | enqueue entity and relationship extraction for a note |
| GET | `/ai/runs/{id}` | provenance record for one run |
| POST | `/ai/runs/{id}/feedback` | accept or reject an output |

Chat response: `{ message, citations: [{note_id, title, chunk_id, quote}], provenance: {provider, model, run_id} }`.

## Memory

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/workspaces/{wid}/memories` | filter by kind, subject, valid_at, reviewed |
| POST | `/workspaces/{wid}/memories` | create, `created_by=user` or `ai` with `reviewed=false` |
| PATCH | `/memories/{id}` | edit statement, confidence, importance, valid_to |
| POST | `/memories/{id}/review` | mark reviewed or rejected |
| GET | `/memories/{id}/versions` | version history |
| DELETE | `/memories/{id}` | soft delete |

## Graph

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/workspaces/{wid}/entities` | list with type filter |
| GET | `/entities/{id}` | profile, mentions, relationships with evidence |
| POST | `/entities/{id}/merge` | merge a duplicate into this entity |
| GET | `/workspaces/{wid}/graph` | nodes and edges for visualisation, `?depth=1` |
| GET | `/workspaces/{wid}/relationships` | filter by type and confidence |

## Jobs and health

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/jobs/{id}` | status, progress, error |
| GET | `/api/v1/health` | always 200: `{status, database, migration}` | [EXISTS] |
| GET | `/api/v1/ready` | 200 when the database answers and migrations are applied, else 503 | [EXISTS] |
| GET | `/health` | alias of `/api/v1/health` for simple probes | [EXISTS] |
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

[PLANNED] An AI quota (10 requests per minute) is not implemented, because the API serves no AI routes yet: the PWA calls its AI provider directly.

## Compatibility

`v1` is additive: new optional fields and new endpoints are allowed; removing a field or changing a type requires `v2`. The PWA pins `v1` and treats unknown fields as absent.
