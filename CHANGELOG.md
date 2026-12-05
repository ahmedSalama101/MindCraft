# Changelog

All notable changes to this project. Format follows Keep a Changelog; versions follow semantic versioning.

## 0.9.0

### Added
- Unit tests for the note logic: `lib/notes.test.ts`, `lib/search.test.ts`, `lib/retrieval.test.ts`, `lib/tags.test.ts`, `lib/backup.test.ts` and `lib/markdown.test.ts`. 117 tests with vitest against jsdom and fake-indexeddb, run by `npm test` and by their own CI job.
- The XSS corpus is now data (`lib/xss-corpus.ts`, 27 payloads) and every payload is a test that renders it and reads the result as a DOM.
- `parseBackup()` in `lib/backup.ts`, with a readable `BackupError`: version 1 and version 2 backups, untrusted notes dropped, duplicate ids removed, unusable files counted instead of half-importing. The PWA's import goes through it, so a bad file explains itself.
- ESLint (`eslint.config.mjs`, `next/core-web-vitals`) and ruff (`services/api/ruff.toml`) in CI, `npm audit --omit=dev` and `pip-audit` on every push, and dependabot for npm, pip and GitHub Actions.
- An editor header that keeps the note title readable at phone width: the title keeps a minimum width and the toolbar buttons tighten below `md`.

### Fixed
- Wiki links in Read mode had lost their `data-wiki` attribute to the sanitiser, so tapping one did nothing.
- Task-list checkboxes (`- [x] done`) disappeared from rendered notes.
- Arabic stopwords ending in `ى` or `ة` were never filtered from retrieval, because the stopword list was compared before letter normalisation.
- A component created during render (the editor toolbar button), a clock read during render, and a `setState` inside an effect in the palette, all found by the new lint.

### Changed
- `pyjwt` 2.15.0 and `python-multipart` 0.0.31 in the API. `starlette` stays pinned by FastAPI 0.115.6; the advisories that need a Starlette 1.x jump are listed explicitly in the CI audit step and are the next dependency task.

## 0.8.0

### Changed
- Notes, folders and a remembered AI key now live in IndexedDB instead of localStorage. localStorage holds about 5 MB and the app swallowed its quota error, so a large note could look saved and be gone after a reload. A write now counts only once IndexedDB has committed.
- First load after the upgrade moves an existing notebook across: the old keys are read, written to IndexedDB, read back and compared, and only then removed. If any step fails the old copy stays where it is and the app says so, so an upgrade cannot lose notes.

### Added
- A failed write is visible. The app shows "Saving…" while a write is in flight, "Saved" only after it committed, and a red banner with a Retry button when it did not. A note is never shown as saved when it was not.
- The AI key save path reports the same way: if the device refuses the key, the settings screen says the key was not saved instead of confirming.
- 20 storage tests (`npm run test`, vitest against fake-indexeddb) covering the document store, the error messages, the migration order, a failed migration keeping the old copy, and a notebook already migrated. They run in CI with the web job.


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
