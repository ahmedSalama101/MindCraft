# MindCraft

A local-first markdown notes app in the spirit of Obsidian. It runs in the browser, installs on your phone as a PWA, works offline, and keeps every note on your own device.

**Production:** https://mindcraft-topaz.vercel.app

**Preview and test:** https://ahmedsalama101.github.io/MindCraft/ (GitHub Pages). A second host for checking a build, not where real notes should live.

The two addresses are two separate apps with two separate sets of data. Notes are kept in this browser's IndexedDB, and IndexedDB belongs to the origin that wrote it, so a note written at one address does not exist at the other, and nothing syncs between them yet. To move your notes, export a backup at the old address, import it at the new one, and keep the old copy until you have checked that the import arrived.

## What works in v0.9

- Markdown editor with a phone-friendly toolbar (links, bold, italic, heading, list, task, quote, code) and a Read mode (GFM: tables, task lists, code blocks)
- Notes and nested folders (`Work/Ideas`), move a note between folders
- `[[Wiki links]]` and `[[Note|alias]]` with autocomplete while you type
- Backlinks panel for every note
- Renaming a note updates links that point to it
- **Tags:** write `#tag` anywhere in a note (code blocks are ignored); a Tags pane lists every tag with its note count and filters the list to that tag
- **Command palette** (Ctrl/⌘ K or the ⌘K button): run actions or jump to any note, with a Quick capture mode that writes straight into today's note
- **Daily notes:** "Open today's daily note" creates `YYYY-MM-DD` in a Daily folder the first time and opens it after that
- **Light and dark themes:** switch in the More tab or from the palette; the choice is saved on the device and applied before the first paint
- **Attachments:** attach an image or any file to a note; the bytes are kept on the device (IndexedDB), images render in Read mode, other files download on tap, and the markdown only ever holds a local reference
- **Outline:** a pane listing every heading in the note; tap one to jump to it
- **Graph filters:** filter the graph by title, folder or tag, or show only notes with no links
- **Backups:** export/import one JSON file holding your notes, folders, the attachment bytes themselves, each note's version history and the device's settings, so a new phone restores everything; backups written before attachments existed still import, and an older backup restores with the default settings
- **Templates:** notes in a `Templates` folder appear in the command palette as "New note from template", which creates a copy with a fresh title
- **Search operators:** `tag:work`, `path:Work/Ideas`, `"exact phrase"`, and plain words that must all match, across titles, content and folders
- Graph view of how your notes link (tap a node to open, drag to move)
- Local persistence in the browser, offline use through a service worker, installable to the home screen
- Backup export and import (`.json`), import single `.md` files, download a note as `.md`
- **AI (bring your own key):** Ask your notes in a chat with citations, summarize a note, turn a note into tasks, draft a new note from a prompt plus chosen notes. Works with Google Gemini (free key from aistudio.google.com/apikey; the default model is `gemini-3.5-flash-lite`, and the field is editable) or any OpenAI-compatible endpoint that allows browser (CORS) requests
- **Related notes** (no key needed): local TF-IDF similarity suggests unlinked notes and inserts the link for you
- Right-to-left text works (auto text direction), including Arabic

## Privacy of the AI features

There is no MindCraft server. Your API key is stored only in this browser (IndexedDB when you keep it, sessionStorage when you uncheck "Remember the key on this device") and goes only to the provider you choose. Requests to any host outside the allowlist in `lib/allowed-hosts.json` are refused before the key is sent. AI → Setup has one provider and API key. Chat sends only the notes picked by retrieval (up to 6, trimmed), the source notes you select, or the note you act on. The answer shows which notes were sent. [Semantic search](docs/SEMANTIC_SEARCH.md) is off by default and has a separate confirmation for each space's index: the preview names the provider and estimates what leaves the device. Typing in search stays local; after opt-in, a submitted query can use the embedding provider when word matches are weak.

## Security

Hardened in v0.3, renamed to MindCraft in v0.4: strict Content-Security-Policy injected at build time, all markdown sanitized through one DOMPurify path (raw HTML escaped, remote images reduced to their alt text, links restricted to `http(s)`/`mailto`/`blob`), with the XSS corpus and the unit tests running in CI, untrusted imports and stored data validated field by field, API key restricted to an allowlist of https provider hosts with an optional session-only mode, and an "Erase all data on this device" control. See [SECURITY.md](SECURITY.md) for the threat model, the exact policy, and what was tested.

## What exists, what is backend only, what is planned

The honest table. "Backend only" means the code and its tests exist in `services/api` and pass in CI, but nothing in the app calls it yet.

| Feature | Where it stands |
| --- | --- |
| Notes, folders, `[[wiki links]]`, backlinks, rename updates links | Exists in the app |
| Tags with counts and filtering | Exists in the app |
| Callouts, frontmatter properties, footnotes, `==highlight==`, block references, `%%comments%%` | Exists in the app (ADR-0026) |
| Search with `tag:`, `path:` and quoted phrases | Exists in the app |
| Graph view with filters (title, folder, tag, orphans) | Exists in the app |
| Attachments and images stored on the device | Exists in the app |
| Light and dark theme, applied before first paint | Exists in the app |
| Backup export and import, version 4: notes, folders, attachment bytes, version history and device settings | Exists in the app |
| AI chat and actions with your own key | Exists in the app |
| Unit tests, XSS corpus, lint, dependency audit | Exists, runs in CI |
| Accounts, sign-in, workspaces | Backend only |
| Notes, tags, search and saved searches API | Backend only |
| Server-side attachments, export and import | Backend only |
| Sync between devices | Planned (ADR-0007) |
| Server-side retrieval, embeddings, memory | Planned |
| Sharing and collaboration | Planned |
| Plugins, canvas | Planned, not designed |

## Not yet built

Sync between devices, accounts inside the app, server-side retrieval and embeddings, sharing, plugins and canvas. They stay out of the app until they work end to end; the server pieces that do exist are listed as backend only above.

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # static export in ./out
npm run test       # unit tests (vitest + jsdom + fake-indexeddb)
npm run lint       # eslint
```

For a sub-path deployment such as GitHub Pages: `NEXT_PUBLIC_BASE_PATH=/MindCraft npm run build`.

## Stack

Next.js (static export), React, TypeScript, Tailwind CSS, `marked` and `DOMPurify`. The app needs no backend; an optional self-hosted API lives in `services/api` (FastAPI and Postgres, Phase 1 in progress).

## Data

Notes are stored in your browser's IndexedDB. A failed write is shown on screen with a retry rather than swallowed, and the app says "Saved" only once the write has committed. Clearing site data deletes your notes, so use Export backup now and then.

## Direction

MindCraft is growing from a phone-first notes app into an open-source personal knowledge and memory platform: local-first, bring-your-own-model, with retrieval, memory and a knowledge graph that keep their sources.

The current app is the foundation and stays fully usable with no server and no account. The server, AI retrieval, memory and graph are designed and scheduled, not built. The plan of record is in `docs/`:

- `docs/PRD.md` product requirements and what exists versus what is planned
- `docs/ARCHITECTURE.md` how the static app and the optional server fit together
- `docs/DATABASE_SCHEMA.md` Postgres schema with an ERD
- `docs/API_REFERENCE.md` the v1 API contract
- `docs/RETRIEVAL_DESIGN.md`, `docs/AI_PIPELINE.md` how answers are found and cited
- `docs/MEMORY_SYSTEM.md`, `docs/KNOWLEDGE_GRAPH.md` memory and graph design
- `docs/SECURITY_MODEL.md` threat model and controls
- `docs/MVP_SCOPE.md`, `docs/ROADMAP.md`, `docs/PLAN_PHASE1.md`, `docs/RISK_REGISTER.md`
- `docs/TESTING.md`, `docs/DEPLOYMENT.md`, `docs/adr/`

## License

Copyright 2026 Ahmed Salama.

Licensed under the Apache License, Version 2.0. The full text is in [LICENSE](LICENSE), and third-party attribution is in [NOTICE](NOTICE). You may not use this project except in compliance with the License.

The license changed from MIT to Apache-2.0 on 2026-12-04 to add an explicit patent grant; see `docs/adr/0002-license.md`.
