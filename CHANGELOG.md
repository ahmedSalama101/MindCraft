# Changelog

All notable changes to this project. Format follows Keep a Changelog; versions follow semantic versioning.

## API 0.3.0 (services/api)

### Added
- Rate limiting and lockout on the auth endpoints. `POST /auth/login` is limited per client address, and repeated wrong passwords lock that address and account pair for a configurable window, answering `429` with `Retry-After`. `POST /auth/register` is limited per address. The lock is keyed by caller and account together and checked before the account is read, so it cannot be used to lock a real user out or to learn whether an account exists. Limits are set by environment (`LOGIN_IP_LIMIT`, `LOGIN_ACCOUNT_FAILURE_LIMIT`, `LOGIN_LOCKOUT_SECONDS`, `REGISTER_IP_LIMIT`, `AUTH_RATE_WINDOW_SECONDS`) and can be switched off with `RATE_LIMIT_ENABLED=false`.
- CORS is configured by `CORS_ORIGINS`, an explicit list of origins. No wildcard is accepted while credentials are allowed, and preflight is answered for listed origins only.
- A security headers middleware adds `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` and a `frame-ancestors 'none'` policy to every response, including errors, without changing any JSON body. `Strict-Transport-Security` is sent only over HTTPS or behind a trusted proxy (`TRUST_PROXY_HEADERS=true`).
- 30 new tests: 23 run without a database (limiter windows and lockouts, headers, CORS), 7 run against a real Postgres in CI (lockout, reset, register limit, per-address isolation, limits off).

## API 0.2.0 (services/api)

### Added
- `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `GET /auth/me`. Passwords are argon2id; access tokens are short-lived HS256 JWTs; refresh tokens are opaque, stored only as a SHA-256 hash, and rotate on every use so a replayed token fails.
- API tokens (`POST /tokens`, `GET /tokens`, `DELETE /tokens/{id}`) with `read`/`write`/`admin` scopes, shown once, stored hashed, revoked immediately on delete.
- Workspaces API (`GET /workspaces`, `POST /workspaces`, `GET|PATCH|DELETE /workspaces/{id}`) behind one `require_workspace()` dependency that enforces membership, role and token scope in one place.
- Notes API: `GET|POST /workspaces/{id}/notes` with folder, tag, text and `updated_after` filters and cursor pagination; `GET|PATCH|DELETE /notes/{id}`; `POST /notes/{id}/restore`; `GET /notes/{id}/backlinks`. PATCH requires `If-Match` with the revision (428 when missing, 409 with the current note when stale). Delete is soft unless `?purge=true`.
- Tags derived from `#tag` in the body plus explicit tags, kept in step on every save; `GET|POST /workspaces/{id}/tags` with counts, rename, and `DELETE /tags/{id}` which removes links, not notes.
- Wiki links `[[Title]]` are parsed on save, resolved against note titles (including notes created later), and followed when the target is renamed.
- Search: `GET /workspaces/{id}/search` with ranked full text, plain-text snippets, `tag:` and `path:` operators (subfolders included), plus saved searches that can be listed, run and deleted. Soft-deleted notes are excluded. `mode=hybrid` is refused with a reason until embeddings exist.
- Migrations `0002_refresh_tokens`, `0003_note_explicit_tags` and `0004_saved_searches`; 61 new tests, 47 of them running against a real Postgres in CI.
- Search latency is measured on every push on a 10k-note corpus: p50 12.1 ms, p95 13.5 ms, published as a CI annotation and recorded in `docs/TESTING.md`.
- Import and export of the PWA version 2 backup: `GET /workspaces/{id}/export` writes the app's own JSON shape (notes, folders, attachment bytes as base64), and `POST /workspaces/{id}/import` reads a version 1 or 2 backup, idempotent by note id, with attachment bytes restored and content-addressed. Migration `0005_external_ids` keeps the PWA ids.
- Attachments: upload to a note with a size cap (413), magic-byte type detection (422 on anything else, HTML refused outright), sha256 content addressing so duplicate bytes are stored once, download that is always `Content-Disposition: attachment` with `nosniff`, soft delete and purge that keeps shared bytes.

## 0.7.2

### Changed
- License changed from MIT to Apache-2.0, with a NOTICE file listing third-party attribution. The Apache-2.0 text is the canonical text from apache.org. In-app text now names Apache-2.0.

### Added
- Discovery set in `docs/`: PRD, architecture, data model with ERD, API contract, AI pipeline, retrieval design, memory system, knowledge graph, security model, MVP scope, roadmap, risk register, Phase 1 plan, testing and deployment notes, and six ADRs.
- Repository governance files: CONTRIBUTING, CODE_OF_CONDUCT, CHANGELOG.

## 0.7.1

### Fixed
- Renaming a note now updates a body heading that still matches the old title, so Read mode no longer shows the stale name.

## 0.7.0

### Added
- Backups include attachment bytes, so restoring on a new phone brings images and files back. Format version 2; version 1 backups still import.
- Size warning above 50 MB of attachments, clear refusal above 300 MB, and a per-file skip with a count instead of losing the whole restore.

## 0.6.0

### Added
- Attachments stored on the device in IndexedDB, rendered inline or as download links.
- Outline pane listing note headings with jump to heading.
- Graph filters by title, folder and tag, plus an orphans toggle.
- Templates folder and new note from template.

## 0.5.0

### Added
- Tags pane with counts, tag filtering, command palette, daily notes, quick capture, search operators, light and dark themes.

## 0.4.0

### Changed
- Renamed MDCraft to MindCraft across app, repository and deployment path.

## 0.3.0

### Security
- Strict Content Security Policy, sanitized Markdown and imports, pinned dependencies, private vulnerability reporting.

## 0.2.0

### Added
- Bring-your-own-key AI chat with Gemini and OpenAI-compatible providers, key stored on the device only.

## 0.1.0

### Added
- First working app: markdown notes, folders, wiki links, backlinks, search, graph, import and export, installable PWA.
