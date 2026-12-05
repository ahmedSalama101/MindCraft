# MVP Scope

Status: draft v0.1 (2026-12-04).

The MVP is not a demo. It is the smallest product that is genuinely usable and genuinely safe to keep notes in, on the owner's phone, with an optional server behind it.

## In scope

1. Notes: create, edit, rename, delete, folders, tags, wiki links, backlinks, outline. **[EXISTS in the PWA]**
2. Search: full text with operators, fast on 10k notes. **[EXISTS client-side, PLANNED server-side]**
3. Attachments: images and files stored locally, rendered in notes, carried in backups. **[EXISTS]**
4. Backup: one file with everything, restore on a new device. **[EXISTS]**
5. Offline: app opens and edits with no network. **[EXISTS]**
6. AI chat over the user's own notes with citations, using the user's own key. **[EXISTS]**: up to six notes picked by local search are sent, and the answer shows which ones.
7. Server foundation: FastAPI, Postgres, migrations, auth, workspaces, notes API, import of the PWA backup, Docker Compose. **[BACKEND ONLY]**: built and tested in CI; the PWA does not call it yet.
8. Tests: unit, API contract, migration, import/export round trip. **[EXISTS]**: 212 test functions in 34 files under `services/api/tests/`.
9. Documentation: PRD, architecture, schema, API, security model, deployment, roadmap. **[EXISTS as of this commit]**

## Out of scope for the MVP

Multi-user collaboration, real-time sync, native apps, browser extension, OCR, audio transcription, tasks and projects UI, learning features, automation engine, MCP server, agent workflows. Each is scheduled in ROADMAP.md.

## Definition of done for the MVP

- The live PWA is unchanged in behaviour and still installable.
- `docker compose up` from `services/api` starts api plus postgres, migrations apply from empty, `/health` returns ok.
- Every endpoint in API_REFERENCE.md that is listed in Phase 1 has a contract test that runs in CI.
- Importing a real PWA backup (notes, folders, attachments) into the server and exporting it back produces an equivalent file, proven by a test that compares note bodies, titles and attachment hashes.
- No secrets in the repository; `git grep` for keys is clean.
- Known limitations written down in README and in the release notes.
