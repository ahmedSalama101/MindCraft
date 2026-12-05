# ADR-0011: Data-safety invariants

- Status: accepted (owner's delegate, 2026-12-05)
- Date: 2026-12-05
- Relates to: ADR-0004, ADR-0006, ADR-0009

## Context

User writing is the product. Phase 1A and 1B change the document model, local storage and the server schema, and each can lose data. The rules were so far implicit in individual PRs.

## Options considered

1. Per-PR judgment. Rejected: it is what produced the implicit state.
2. A short list of invariants every migration and storage change must satisfy, enforced in review and by tests. Chosen.

## Decision

1. No silent overwrite. A write against a stale revision fails with a conflict and keeps both copies (ADR-0004). No last-write-wins anywhere.
2. Delete is soft by default. A hard delete is a separate, explicit user action. Account deletion removes server data (ADR-0007 criterion 5) and says so first.
3. Every migration of stored data (client or server) is additive and versioned. It runs only after a verified backup of the affected data exists. It never drops or rewrites the old field in the same release it adds the new one, and it can be rolled back by releasing the previous version with data still readable, until the first write after the switch, and through export and restore after that (ADR-0012).
4. Migrations are tested on fixtures of the previous version. A test checks that every note body is byte-identical after migrating.
5. A failed or interrupted write is retried or shown to the user. It is never dropped silently. At storage quota, writes fail loudly and existing data stays readable.
6. Local data is never deleted because a server call failed or because the server says it is absent.
7. Derived data (tags, links, search index) may be rebuilt freely. Primary data (note bodies, attachments, properties) may not.
8. AI edits are proposals the user accepts, never direct writes (EDITOR_SPEC section 22).
9. The user can always export all their data in an open format, and this works offline.
10. A backup that gates anything destructive is built and written incrementally (streamed or in chunks). It must never hold the whole backup in memory. The file is confirmed written before anything destructive proceeds. A backup that cannot complete fails loudly, with a message in words, and the destructive step does not run. A backup that dies without an error does not count as a backup.

## Consequences

- Reviewers block any PR that violates an invariant. QA writes the tests for 3 to 5.
- Measured limit (persistence spike, reported 2026-12-05): `buildBackup` base64-encodes every file and concatenates the whole backup in memory before writing. At 5k notes plus 50 MB of attachments it builds a 124 MB file in 1.9 s with a 259 MB peak JS heap. At 100 MB of attachments the browser reaches about 1.7 GB and still works (twice). The tab crashed at every size tried from 110 MB up (110, 115, 125, 135, 150, 250 MB) with no JS error, so the catch block never runs and the user is told nothing. So today's export cannot serve as the gate in invariants 3 and 10 above 100 MB of attachments on a 2 GB machine, and the limit is lower on a phone. Fixing this is a precondition of any destructive migration. (Source: the spike report as relayed by the supervisor. I have not seen the raw measurements.)
- Stated limit of local-first on Safari: WebKit can delete an origin's script-writable storage as a whole. It evicts least-recently-used origins under storage pressure or when quota is exceeded, and in Safari (not for Home Screen web apps) after seven days of use without interaction with the site. Storage is best-effort unless the origin is granted persistent mode, which WebKit grants by heuristics such as being a Home Screen web app. So in a Safari tab the local copy is not durable storage. The mitigations are: encourage installing to the Home Screen, request `navigator.storage.persist()`, show the `persisted()` state, and keep an off-device copy (an export, and later the server copy). (Sources: https://webkit.org/blog/14403/updates-to-storage-policy/ and https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/, both read on 2026-12-05.) The server copy is therefore not optional for anyone who wants their notes to outlive a browser decision.
- Point 9 (export works offline) is verified by reading the code on main (`lib/backup.ts`, `components/App.tsx`, `lib/backup.test.ts`). It has not been run or tested at scale. Do not treat it as tested.
- Known issues that tests must close: (1) export builds one in-memory JSON with base64 attachments and is untested at thousands of notes or large attachment sets. (2) Import drops untrusted notes and de-duplicates ids with no per-note report to the user. (3) Import behaviour with existing notes (merge or replace) is unverified, and it must never overwrite silently. (4) There is no automatic export before a destructive migration. This one is a gate: the ADR-0008 migration cannot ship without it (step 2a there).
- Any version bump of the backup format (or any stored shape) must add a fixture for every earlier version and a test that restores each one completely. Reason: `parseBackup` read the files array only for version 2 while `buildBackup` wrote version 3, so a version 3 backup lost every attachment on import until QA found it (fixed on PR #23). A bump without per-version fixtures silently drops whatever the new version added.

## What this does not decide

- The backup mechanism or format, retention, encryption at rest.
- The conflict UI (ADR-0004 and the later sync ADR).
