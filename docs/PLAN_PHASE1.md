# Phase 1 Implementation Plan

Status: draft v0.1 (2026-12-04). Epics, stories, acceptance criteria and order of work. Every story names its proof: a test, a command run, or a verified live behaviour.

## Epic E1: repository and tooling

- S1.1 Create `services/api` with a package layout matching ARCHITECTURE.md.
  AC as built: `uvicorn api.main:app` starts the server, which is what the Dockerfile runs. There is no `python -m api`. `GET /health` returns 200 with database status; ruff is configured (black is not used).
- S1.2 Add `infrastructure/docker/Dockerfile` and `docker-compose.yml` (api plus postgres with pgvector).
  As built: `services/api/Dockerfile` and `services/api/docker-compose.yml`. There is no `infrastructure/` directory.
  AC: `docker compose up --build` reaches healthy; `curl localhost:8000/health` shows database ok; migrations applied automatically.
- S1.3 Add CI workflow: lint, type check, tests, build of the web app.
  AC: workflow runs green on a pull request; the web build step still produces `out/`.

## Epic E2: database and migrations

- S2.1 Alembic setup with an initial revision for users, workspaces, memberships, api_tokens, notes, tags, note_tags, links, attachments, audit_logs.
  AC: upgrade from empty creates every table; downgrade to base leaves none; test asserts table set.
- S2.2 Indexes and constraints from DATABASE_SCHEMA.md section 4.
  AC: test asserts each index exists; a duplicate tag name in one workspace raises IntegrityError.
- S2.3 Seed script.
  AC as built: there is no seed script. `POST /api/v1/auth/register` creates one user and their workspace; notes come from the PWA import or the API.

## Epic E3: authentication and workspaces

- S3.1 Register, login, refresh, logout with hashed passwords (argon2) and short-lived JWTs.
  AC: contract tests for each route; wrong password returns 401; refresh rotates and invalidates the old token.
- S3.2 API tokens with scopes, stored hashed.
  AC: token works for its scope, 403 outside it, revocation is immediate.
- S3.3 Workspace authorization dependency used by every workspace route.
  AC: a user cannot read or write another workspace; test asserts 403 for read, write and search.

## Epic E4: notes, tags, links

- S4.1 Notes CRUD with `If-Match` revision checks.
  AC: create, read, update, delete, restore; stale revision returns 409 with the current note; delete is soft and hidden from list.
- S4.2 Tags: derived on save from `#tag` in the body plus explicit tags; counts endpoint.
  AC: saving a note with `#errand` creates the tag once and links it; deleting the tag removes links, not notes.
- S4.3 Wiki links and backlinks: parse `[[Title]]` on save, resolve to note ids when present.
  AC: note A links to B; `GET /notes/{B}/backlinks` returns A; renaming B updates the resolved target.
- S4.4 Properties as JSON with type checks.
  AC: unknown property types rejected; property search filter works.

## Epic E5: search

- S5.1 Full text search over title and body with ranking and snippets.
  AC: query returns the expected note in the top 3 for a fixture corpus; `tag:` and `path:` operators filter correctly; p95 under 200 ms on 10k notes measured and recorded.
- S5.2 Saved searches.
  AC: create, list, run a saved query.

## Epic E6: attachments

- S6.1 Upload with size and type validation, sha256, storage adapter (local disk).
  AC: oversized file returns 413; wrong magic bytes returns 422; duplicate content is stored once and referenced twice.
- S6.2 Download with `Content-Disposition: attachment` and `nosniff`.
  AC: contract test asserts headers; a file with an `.html` name downloads, never renders inline.

## Epic E7: import and export

- S7.1 Import a PWA backup (version 2, with attachment bytes).
  AC: a real backup from the live app imports into Postgres with the same note count, titles, bodies and attachment hashes; re-import is idempotent by note id.
- S7.2 Export a workspace in the same JSON shape.
  AC: round trip export -> import -> export produces byte-equivalent content modulo ordering and timestamps; test asserts hashes.

## Epic E8: quality and documentation

- S8.1 Test suites: unit (domain), API contract (httpx against the app), migration, import/export.
  AC: `pytest` green locally and in CI; coverage of domain modules above 70 percent.
- S8.2 Documentation: README quick start, DEPLOYMENT.md, API_REFERENCE.md updated to the implemented reality.
  AC: a fresh clone following DEPLOYMENT.md reaches a working API without reading source.

## Order of work

E1 -> E2 -> E3 -> E4 -> E5 -> E6 -> E7 -> E8, with documentation updated inside each epic rather than at the end. The PWA is not touched in Phase 1 except for the optional server setting, which comes after E7 is green.

## Smallest useful end-to-end product

After E4 plus E5, a self-hosted user can register, get a workspace, write notes with tags and links, and search them. That is the first demo worth showing, and it comes before attachments and import.

## Explicitly deferred from Phase 1

Blocks and rich text, comments, version history beyond revisions, collections and views, real-time collaboration, sync between device and server, MCP.
