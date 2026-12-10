# Changelog

All notable changes to this project. Format follows Keep a Changelog; versions follow semantic versioning.

## Unreleased

### Added
- `lib/import-check.ts`, the gate every imported file passes before the device is touched, with 32 tests in `lib/import-check.test.ts`. It refuses a file whole, with one sentence naming the record and the field, and writes nothing: a format number that is not a whole number this build writes (`version: "4"` used to read as version 1, importing the notes and dropping every attached file and all the version history without a word), a field of the wrong type (a note whose `content` was a number used to come in as an empty note), a record where a note should be, a space with no list of notes, attachment bytes that are not base64 or are shorter than the size the record gives, contents that contradict the declared format, and a file carrying more attachments or spaces than one import takes. A file with no format number is read by shape instead, so one that lost only that field keeps its attachments. A note with no usable id or no title, and the same note id listed twice, are still repaired and reported rather than refused: neither loses a word.
- `readLegacyWorkspace()` in `lib/migrate.ts`, which reports what the old localStorage copy held and what could not be read out of it, and `missingRefs` / `repairs` on a parsed backup, so an import can say how many notes point at an attachment the file does not carry and which records it had to repair.
- A bookmark keeps the page, not only the link. Adding one still makes the note at once, holding its link as the first line of the body; the page comes back from the same r.jina.ai request that already fetched the title and is written into that note when it arrives, so nothing waits on the network (lib/page-read.ts, lib/bookmark-note.ts, `components/App.tsx`). A page that cannot be read leaves the link and a line saying the page could not be read, never an empty note and never a failed add. The text is the reader's markdown with the pictures taken out - the reader draws no remote image and the CSP has no host for one - and numbered citation markers (`[[1]](…#cite_note-1)`, which the inline parser cannot read and printed as a raw URL mid-sentence) reduced to their number. It is capped at 60,000 characters, cut at a paragraph break with a line pointing at the link for the rest: 60,000 is a long article, is drawn in one pass, and types without a pause on a phone, where the reader starts deferring blocks at 200,000. Arabic and RTL pages are stored exactly as they came and read right to left block by block, which the reading view already does. The link stays the first line, so `firstLink`, the bookmark row, the duplicate check and favourites read a bookmark the way they always did, and a note written before this change needs no migration. The request still carries the link and nothing else; its budget is ten seconds instead of four, because a page takes longer than a title.
- One Heading control in the writing bar instead of the three heading buttons: it opens a menu of H1 to H6, and choosing a level replaces the marker the line already has, so pressing Heading 2 on a heading no longer leaves `## # Title`. The two slots that frees are the embed tool (`![[` with the caret inside) and the empty seventh cell, so the bar is still two rows of 44px targets in the same 342x160 island at 390 wide, and `e2e/writing-island.spec.ts` asserts that geometry rather than the old button count.
- A ```mermaid fence draws a diagram (ADR-0027). The fence leaves the renderer as an ordinary code block and a pass after paint turns it into a diagram, so opening a note never waits for the library: mermaid is fetched the first time a note that is being read has a diagram in it, and a note without one fetches nothing (measured in the browser: 19 chunks, 2,365 KB decoded / 682 KB gzip, once per page). The route's JavaScript grew by 1,581 B gzip and no chunk on the page contains the library. A source mermaid cannot read falls back to the code block with a visible reason, and the note around it still reads. Diagrams follow the theme, light and dark, and are redrawn when it changes. The CSP is unchanged: mermaid's stylesheet is taken out of the SVG and installed through the CSSOM, which is why the first diagram of each kind is drawn twice - the first pass is what reads the rules, and mermaid measures its labels with them applied.
- Task checkboxes and heading links, on the renderer's side. A rendered checkbox carries the offset of its own marker (`data-task`) and the words of its task as its accessible name, so a screen reader says what the box is for rather than just "checkbox"; a box that cannot be written back - an embed's, an AI answer's, a preview's - stays `disabled` and carries no offset, and `toggleTaskAt` flips the three characters or refuses when the offset is not a task marker. `[[Note#Heading]]` carries `data-wiki-heading` beside `data-wiki`, and `scrollToHeading` lands on the section. The reader's click handlers are wired in the app: a box ticked in Read mode runs `toggleTaskAt` through the command layer and writes the marker back to that one line, and a heading link scrolls to its section, opening the other note first when the section lives there. `e2e/tasks.spec.ts` covers both, and passes.
- Obsidian's block and inline syntax, read by the renderer (ADR-0026). Callouts: `> [!type] Title` with the fourteen types Obsidian documents and its aliases, a styled box per type, `-`/`+` for a foldable one, and a slash entry that inserts the marker. Frontmatter: the `---` block is no longer drawn as a rule plus a setext heading, it is parsed into key and value pairs and drawn as the note's properties, and it is kept out of the search index. Footnotes (`[^1]` with the definition moved to a list at the end), `==highlight==`, block references (`^id` and `((id))`), and `%%comments%%`, which are neither drawn nor searchable. Headings carry ids, so `[[Note#Heading]]` knows where to land.
- `lib/frontmatter.ts` exports `parseFrontmatter(content)`, the one reader of the block, returning the parsed pairs and the body with the block removed. The block stays in `Note.content`: no note-shape change and no backup version bump.
- The `/` menu carries the constructs that already rendered but could not be inserted: Heading 1 and 4 to 6, strikethrough, math and math block, embed, image, highlight, callout, footnote and block reference. It has 24 entries instead of 12, and `/head` lists all six heading levels.

### Fixed
- An import is now all or nothing. A note too large to keep used to be skipped with a count while the rest of the file imported; it now refuses the file, as does a bad attachment, a malformed note, a repeated space id and a file past the per-import caps. A refusal takes back the attachment bytes it had already written (`removeFile`), so the device is exactly as it was.
- The one-time move out of localStorage no longer deletes its own source when it could only read part of it. A blob with a record it cannot read writes what it could read, leaves the old copy where it is and says how many records it left; a blob with nothing readable refuses instead of writing an empty notebook over it and deleting the only copy of the notes.
- A restore that fails at its write takes back the space entries it listed as well as the bytes it wrote, so a failed restore cannot leave an empty space behind.
- The writing bar's Image tool inserted `![alt](url)`, which the reader never draws: only `![](attach:<id>)` resolves, and the id belongs to a file that was actually stored. The tool now opens the picker for pictures and goes through the same attach path as a drop or the menu's Attach item, so what lands in the note is `![](attach:<id>)` at the caret, and Read mode draws it. `e2e/writing-island.spec.ts` presses it, hands it a real PNG, and checks the reader's image decoded.
- A diagram was stripped to shapes: the sanitiser's hook ran over the finished SVG a diagram library sanitises through the same DOMPurify instance, and removed its classes, inline styles, ids and `aria-*` attributes. Inside an `<svg>` only, the hook now keeps a class by shape (`DIAGRAM_CLASS`), an inline style on `DIAGRAM_STYLE_PROPS` whose value passes the same check a formula's style passes, an id by shape (an arrowhead is a marker its path points at), and `role`, `aria-*` and `data-*`. Nothing a note may carry widens: a note's raw HTML is escaped as text and `svg` is forbidden, so the only SVG this instance sanitises is one a diagram library built, and the XSS corpus has a payload that says so.
- Table alignment and `<ol start="3">` were dropped by the sanitiser: `ALLOWED_URI_REGEXP` was applied to `align` and `start`, which are not URLs. The non-URL attributes are now named in `ADD_URI_SAFE_ATTR`, so alignment and a list's starting number survive, and `tabindex` on a wiki link survives with them, which is what makes a link reachable from the keyboard. URL attributes are still checked.
- Per-principal quotas on the authenticated routes: 120 requests per minute and 20 uploads per hour, counted per API token (or per user for a session JWT), so one token cannot spend another's budget. A refused call answers `429` with `error.code = "rate_limited"`, the scope (`api:request` or `api:upload`) and `Retry-After`. Both numbers are configuration (`RATE_LIMIT_TOKEN_PER_MINUTE`, `RATE_LIMIT_UPLOADS_PER_HOUR`), and the counter is in-process like the auth limits, so it resets on restart and needs a shared store before running more than one instance.
- Rate limiting on the endpoints that can be hammered: `register` 10 per address per hour, `login` 10 per address per minute and 5 per account per minute, `refresh` 30 per address per minute. A refused call answers `429` with `error.code = "rate_limited"`, the scope that tripped and a `Retry-After` header. The limiter is in-process, so it resets on restart and each instance counts separately; a shared store is needed before running more than one instance.
- An S3-compatible storage backend for attachments and backups, selected by `STORAGE_BACKEND=s3` and configured by `S3_BUCKET`, `S3_ENDPOINT_URL`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and `S3_PREFIX`. Local disk stays the default. A host without a persistent disk (a free Render instance) keeps its files across restarts once this is configured; the bucket and its policy are in `docs/DEPLOYMENT.md`.
- CORS on the API, configured by `CORS_ALLOWED_ORIGINS` (default: the production site plus localhost). The PWA on Vercel can call the API from the browser; an unlisted origin is refused at the preflight. Credentials are off because tokens travel in the `Authorization` header, not cookies.
- Browser security headers on every API response: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Permissions-Policy` and `Cache-Control: no-store` (a route that sets its own caching, such as attachment bytes, keeps it). `Strict-Transport-Security` is sent only over HTTPS and only in production.
- `vercel.json`, generated by `scripts/headers.mjs`: static build settings plus `X-Frame-Options: DENY`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Strict-Transport-Security`, `no-cache` on `/sw.js` and immutable caching for `/_next/static`. The `Content-Security-Policy` stays in the per-build meta tag injected by `scripts/csp.mjs`, because a hash list committed to `vercel.json` cannot match the build Vercel produces itself; measured on a real preview, one of the seven inline scripts hashed differently and the app failed to hydrate. Framing is blocked by `X-Frame-Options` instead of `frame-ancestors`.
- `npm run headers:write` / `npm run headers:check`, and a `vercel` CI job that builds with no base path and fails when `vercel.json` drifts from `scripts/headers.mjs`.
- `docs/DEPLOY_VERCEL.md`: the Vercel and Neon signup steps, the environment variables (none required for the PWA), build settings, how to verify the deploy, and how to roll back.

### Changed
- `engines.node` is `22.x` so Vercel and CI build on the same Node version.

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
